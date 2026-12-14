import {groundTiles,GROUND_TILE} from '../shared/ground-regions';
import type {SavedGround} from '../shared/terrain-stroke';
import {isSeat,usableSurface} from '../shared/rest';
import type {MultiplayerClient} from './multiplayer';
import type {PlayerCamera} from './camera';
import type {IslandRenderer} from './renderer';
import type {WorldGenerator} from '../shared/world';
import {BuildScene} from '../shared/build-scene';
import {solvePlacement,type Placement} from '../shared/build-placement';
import {canToggle,BUILD_CELL,buildCell,buildProp,objectRegistry,objectDefinition,inventoryItem,validBuildObject,type BuildObject,type BuildRequest,type BuildResult,type DoorRequest} from '../shared/object-registry';
import {qualities} from './quality';
import {DestructionController} from './destruction';
import type {WorldPatch} from '../shared/destruction';
import {doorChange} from '../shared/door-interaction';
import {describeHud,itemDisplayName} from './interaction-context';
interface Snapshot {edits?:WorldPatch;worldKey:string;revision:number;unchanged:boolean;cells:{key:string;objects:BuildObject[]}[]}
interface Cell {revision:number;objects:BuildObject[]}
export interface BuildTransport {
  snapshot(cells:string[],since:number|undefined,signal:AbortSignal,fields?:string[]):Promise<Snapshot>;
  place(request:BuildRequest,signal:AbortSignal):Promise<BuildResult>;
  door?(request:DoorRequest,signal:AbortSignal):Promise<BuildResult>;
}
/** Owns optimistic overlays and bounded region snapshots, independently of rendering. */
export class BuildingController {
  network?:MultiplayerClient;private lastCellSignature='';
  private region?:{x:number;z:number;range:number;keys:string[];fields?:string[];signature:string};
  private loadedFields=new Set<string>();
  private interest=new Set<string>();
  readonly scene:BuildScene;readonly destruction:DestructionController;selected=8;variant=0;rotation=0;tilt=0;preview:Placement|null=null;
  readonly pending=new Map<string,BuildObject>();private confirmed=new Map<string,{object:BuildObject;revision:number}>();
  private cells=new Map<string,Cell>();private worldKey='';private connection='Connecting';private worldChanged=false;
  private polling=false;private lastPoll=-Infinity;private abort=new AbortController();
  menuOpen=false;private previewSignature='';private previousLook='';private lastMotion=0;
  private doorBusy=new Set<string>();private interaction:BuildObject|null=null;private interactionSignature='';
  get definitionId(){const stack=this.network?.inventory?.slots[this.selected];return stack&&objectRegistry.has(stack.item)?stack.item:undefined;}
  get selectedStack(){return this.network?.inventory?.slots[this.selected]??null;}
  private restBusy=false;
  get stationTarget(){
    if(this.camera.rest)return;
    const hit=this.scene.raycast([...this.camera.position]as [number,number,number],this.camera.forward,3);
    const o=hit?.solid?.object;
    return o&&(o.definitionId==='crafting-desk'&&usableSurface(this.scene,o)||o.definitionId==='sea-chest')?o:undefined;
  }
  get deskTarget(){const o=this.stationTarget;return o?.definitionId==='crafting-desk'?o:undefined;}
  private notice='';private noticeUntil=0;private hudSignature='';private disposed=false;
  constructor(readonly camera:PlayerCamera,world:WorldGenerator,readonly renderer:IslandRenderer,readonly transport:BuildTransport) {
    this.scene=new BuildScene(world);renderer.buildScene=this.scene;this.destruction=new DestructionController(this,camera,renderer,message=>this.notify(message));
    const options={signal:this.abort.signal};
    window.addEventListener('keydown',e=>{if(this.menuOpen||document.pointerLockElement!==camera.canvas||e.repeat)return;if(/^Digit[1-9]$/.test(e.code)){e.preventDefault();this.select(Number(e.code.slice(-1))-1);}else if(e.code==='KeyT'&&this.definitionId){e.preventDefault();if(tiltable(this.definitionId))this.adjustTilt(Math.PI/36);else this.rotate(Math.PI/2);}else if(e.code==='KeyF'){e.preventDefault();void this.useFitting();}},options);
    camera.canvas.addEventListener('wheel',e=>{if(this.menuOpen||document.pointerLockElement!==camera.canvas||!this.definitionId)return;e.preventDefault();const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?100:1);if(tiltable(this.definitionId))this.adjustTilt(Math.max(-5,Math.min(5,delta/100))*Math.PI/180);else this.rotate(Math.max(-5,Math.min(5,delta/100))*Math.PI/180);},{...options,passive:false});
    camera.canvas.addEventListener('click',e=>{if(e.button===0&&document.pointerLockElement===camera.canvas)this.place();},options);
  }
  select(slot:number) {
    if(!Number.isInteger(slot)||slot<0||slot>=9)return;this.selected=slot;this.rotation=0;this.tilt=0;this.noticeUntil=0;
    this.network?.selectSlot(slot);
    this.variant=0;
    this.previewSignature='';this.update(0);
  }
  private rotate(angle:number){if(this.preview?.object.support.kind==='wall'&&this.preview.object.support.socket==='top'&&this.definitionId&&objectDefinition(this.definitionId).family==='wall')return;this.rotation=(this.rotation+angle)%(Math.PI*2);this.previewSignature='';this.update(0);}
  private adjustTilt(angle:number){this.tilt=Math.max(-Math.PI/6,Math.min(Math.PI/6,this.tilt+angle));this.previewSignature='';this.update(0);}
  private request(id='preview-00000000'):BuildRequest {
    return {requestId:id,worldKey:this.worldKey,definitionId:this.definitionId!,variant:this.variant,rotation:this.rotation,tilt:this.definitionId&&tiltable(this.definitionId)?this.tilt:undefined,
      eye:[...this.camera.position]as [number,number,number],direction:this.camera.forward,feet:[...this.camera.character.feet]as [number,number,number],standing:this.camera.character.grounded&&!this.camera.character.swimming&&!this.camera.character.crawling};
  }
  get worldIdentity(){return this.worldKey;}
  get connectionState(){return this.connection;}
  visibleCells(){return [...this.regionWindow().keys];}
  disconnected(){
    if(this.connection==='Disconnected')return;
    this.connection='Disconnected';
    this.lastPoll=-Infinity;
    // A compacted server save can reopen with a lower build revision.
    // These counters only order packets within a continuous subscription.
    for(const cell of this.cells.values())cell.revision=-1;
    this.confirmed.clear();
  }
  update(_dt:number) {
    this.destruction.update();
    const now=performance.now(),look=`${this.camera.position.join(',')}/${this.camera.yaw}/${this.camera.pitch}`;
    if(look!==this.previousLook){this.previousLook=look;this.lastMotion=now;}
    const id=this.definitionId,signature=`${look}/${this.camera.rest?.kind}/${id}/${this.variant}/${this.rotation}/${this.tilt}/${this.scene.revision}/${this.camera.character.grounded}/${this.camera.character.crawling}/${this.camera.character.effects.canBuild}/${this.connection}/${this.destruction.active}/${this.menuOpen}`;
    if(signature!==this.previewSignature) {
      this.previewSignature=signature;this.preview=id&&!this.camera.rest&&!this.menuOpen&&!this.destruction.active&&this.camera.character.ready?solvePlacement(this.scene,this.request()):null;
      if(this.preview&&!this.camera.character.effects.canBuild){this.preview.valid=false;this.preview.reason='Your injuries prevent building';}
      if(this.preview&&this.connection!=='Connected'){this.preview.valid=false;this.preview.reason=this.connection==='Connecting'?'Connecting building service':this.worldChanged?'World changed · refresh to build':'Building unavailable · retrying';}
    }
    const interactionSignature=`${look}/${this.scene.revision}`;if(interactionSignature!==this.interactionSignature){this.interactionSignature=interactionSignature;this.interaction=null;
      const interactive=(o:BuildObject)=>isSeat(o.definitionId)||o.definitionId==='crafting-desk'||o.definitionId==='sea-chest'||canToggle(objectDefinition(o.definitionId));
      if(this.scene.placed.query(this.camera.position[0],this.camera.position[2],4).some(s=>s.object&&interactive(s.object))){const hit=this.scene.raycast([...this.camera.position]as [number,number,number],this.camera.forward,3);this.interaction=hit?.solid?.object&&interactive(hit.solid.object)?hit.solid.object:null;}
    }
    this.renderer.buildPreview=this.preview?{prop:buildProp(this.preview.object),valid:this.preview.valid,motion:Math.max(0,1-(now-this.lastMotion)/450)}:null;
    if(this.renderer.buildPreview&&this.preview?.object.support.kind==='wall'&&this.preview.object.support.socket==='opening'){
      const parent=this.scene.placed.get(this.preview.object.support.id),prop=this.renderer.buildPreview.prop;if(parent){const c=Math.cos(parent.prop.rotation),s=Math.sin(parent.prop.rotation),side=(this.camera.position[0]-parent.prop.x)*s+(this.camera.position[2]-parent.prop.z)*c>=0?1:-1,depth=objectDefinition(parent.object!.definitionId).wall!.depth/2+.07;prop.x+=s*depth*side;prop.z+=c*depth*side;}
    }
    this.updateHud(now);
    const region=this.regionWindow();
    if(this.network&&!this.network.connected)this.disconnected();
    else if(!this.polling&&!this.worldChanged){
      if(this.connection==='Connected'){
        if(region.signature!==this.lastCellSignature)void this.sync(true);
      }else if(now-this.lastPoll>2000)void this.sync();
    }
  }
  private updateHud(now:number) {
    if(this.camera.rest){
      const kind=this.camera.rest.kind,signature='rest/'+kind+'/'+this.menuOpen;
      if(this.hudSignature===signature)return;
      this.hudSignature=signature;
      const hint=document.getElementById('build-hint')!,controls=document.getElementById('build-controls')!;
      hint.classList.remove('invalid');
      hint.textContent=kind==='sit'?'Seated · Catching your breath':'Resting · Recovering health and stamina';
      controls.textContent='F or move to stand · E inventory';controls.hidden=this.menuOpen;
      return;
    }
    const id=this.definitionId,notice=now<this.noticeUntil?this.notice:'',desk=this.interaction?.definitionId==='sea-chest'?'E open chest':this.interaction?.definitionId==='crafting-desk'?'E use crafting desk':'',door=this.interaction?.definitionId==='lantern'?`F ${this.interaction.state?.open?'extinguish':'light'} lantern`:this.interaction&&!desk?`F ${this.interaction.state?.open?'close':'open'} ${objectDefinition(this.interaction.definitionId).label.toLowerCase()}`:'',interaction=this.interaction&&isSeat(this.interaction.definitionId)?this.interaction.definitionId==='bed'?'F rest':'F sit':desk||door,reason=notice||this.preview?.reason||(!this.worldKey?'Connecting building service':'');
    const target=this.destruction.targetContext,signature=`${this.selected}/${this.selectedStack?.item}/${id}/${reason}/${interaction}/${target}/${this.preview?.valid}/${this.pending.size}/${this.menuOpen}`;if(signature===this.hudSignature)return;this.hudSignature=signature;
    const controls=document.getElementById('build-controls')!;
    let buildControls:string|undefined;
    if(id){buildControls=tiltable(id)?'Click place · T tilt 5° · Wheel tilt 1°':'Click place · Wheel fine rotate · T turn 90°';
      if(id==='ladder')buildControls='Click attach · aim at an upper floor or hatch';
      if(id==='porch-steps'||id==='stairs')buildControls='Click attach · aim at the top landing';
      if(objectDefinition(id).attachment)buildControls='Click attach · alignment follows the wall';
      if(this.preview?.object.support.kind==='wall'&&this.preview.object.support.socket==='top')buildControls=id==='roof-cedar'?'Click place · T side · T twice turn ridge':objectDefinition(id).family==='roof'?'Click place · T switch roof side':tiltable(id)?'Click connect · T / Wheel tilt':'Click stack · follows wall below';}
    const stack=this.selectedStack,itemName=itemDisplayName(stack?.item,id?objectDefinition(id).label:undefined,stack?inventoryItem(stack.item)?.label:undefined),hud=describeHud({itemName,placementReason:this.preview?.reason||(!this.worldKey?'Connecting building service':''),notice,pending:!!id&&this.pending.size>0,buildControls,target,interaction:target?'':interaction});
    const hint=document.getElementById('build-hint')!;hint.textContent=hud.hint;hint.classList.toggle('invalid',!!notice||!!this.preview&&!this.preview.valid);
    controls.textContent=hud.controls;controls.hidden=this.menuOpen;
  }
  private notify(message:string){this.notice=message;this.noticeUntil=performance.now()+4500;this.hudSignature='';}
  place() {
    this.update(0);if(this.menuOpen||this.destruction.active||!this.preview)return;if(!this.preview.valid){this.notify(this.preview.reason);return;}
    this.noticeUntil=0;
    const request=this.request(crypto.randomUUID()),object={...this.preview.object,id:request.requestId};
    request.expected={position:[...object.position],rotation:object.rotation,support:{...object.support},normal:[...object.normal]};
    this.pending.set(object.id,object);this.scene.add(object);this.previewSignature='';
    // Keep optimistic placement visible while its ordered server command is checked.
    void (async()=>{
      if(!this.pending.has(object.id)||this.disposed)return;
      try {
        const result=await this.transport.place(request,AbortSignal.any([this.abort.signal,AbortSignal.timeout(8000)]));if(this.disposed)return;if(!this.pending.has(object.id)){this.lastPoll=-Infinity;return;}
        if(!result.ok){this.undo(object.id);this.notify(result.error);this.lastPoll=-Infinity;return;}
        this.renderer.work?.onAction?.('pack');
        if(!validBuildObject(result.object)||result.object.id!==object.id)throw new Error('Invalid placed object');
        this.pending.delete(object.id);this.confirmBuild(result.object,result.revision);this.previewSignature='';
      }catch{if(this.disposed)return;this.undo(object.id);this.notify('Confirmation lost; refreshing world state');this.connection='Disconnected';}
      this.lastPoll=-Infinity;
    })();
  }
  private undo(id:string) {
    const dependent=[...this.pending.values()].filter(o=>o.support.kind!=='terrain'&&o.support.id===id);
    this.pending.delete(id);this.scene.remove(id);for(const o of dependent)this.undo(o.id);this.previewSignature='';
  }
  private async useFitting(){
    this.update(0);
    const o=this.interaction;
    if(!this.camera.rest&&(!o||!isSeat(o.definitionId))){this.toggleDoor();return;}
    if(!this.network||this.restBusy)return;
    this.restBusy=true;
    try{
      const result=await this.network.command('rest',{requestId:crypto.randomUUID(),leave:!!this.camera.rest,
        direction:this.camera.forward,objectId:o?.id});
      if(!result.ok)this.notify(result.error);
    }catch(error){this.notify(error instanceof Error?error.message:'Cannot rest here');}
    finally{this.restBusy=false;}
  }
  toggleDoor(){this.update(0);const original=this.interaction;if(!original||!canToggle(objectDefinition(original.definitionId))||this.pending.has(original.id)||this.doorBusy.has(original.id)||this.connection!=='Connected'||!this.transport.door)return;
    const object={...original,state:{open:!original.state?.open}},request:DoorRequest={action:'door',requestId:crypto.randomUUID(),worldKey:this.worldKey,objectId:object.id,open:object.state.open,eye:[...this.camera.position]as [number,number,number],direction:this.camera.forward};
    const validation=doorChange(this.scene,request);if(!validation.ok){this.notify(validation.error);return;}
    this.doorBusy.add(object.id);this.pending.set(object.id,object);this.scene.add(object);this.previewSignature='';
    void (async()=>{try{const result=await this.transport.door!(request,AbortSignal.any([this.abort.signal,AbortSignal.timeout(8000)]));if(this.disposed)return;if(!result.ok){this.scene.add(original);this.notify(result.error);}else{this.renderer.work?.onAction?.('creak');if(!validBuildObject(result.object))throw new Error('Invalid door state');this.pending.delete(object.id);this.confirmBuild(result.object,result.revision);}}catch{if(!this.disposed){this.scene.add(original);this.notify('Door change could not be confirmed');}}finally{this.pending.delete(object.id);this.doorBusy.delete(object.id);this.previewSignature='';this.lastPoll=-Infinity;}})();
  }
  /** Streaming already has a 512 m margin. Reconsider the region after
   * travelling a short distance, not on every camera or mouse update. */
  private regionWindow(){
    const [x,,z]=this.camera.position,range=qualities[this.renderer.quality].trees,old=this.region;
    const separate=!!this.network?.streamFields;
    if(old&&!!old.fields===separate&&old.range===range&&(old.x-x)**2+(old.z-z)**2<24**2)return old;
    const radius=range+BUILD_CELL,keys:string[]=[];
    for(let cz=Math.floor((z-radius)/BUILD_CELL);cz<=Math.floor((z+radius)/BUILD_CELL);cz++){
      for(let cx=Math.floor((x-radius)/BUILD_CELL);cx<=Math.floor((x+radius)/BUILD_CELL);cx++){
        const dx=Math.max(cx*BUILD_CELL-x,0,x-(cx+1)*BUILD_CELL);
        const dz=Math.max(cz*BUILD_CELL-z,0,z-(cz+1)*BUILD_CELL);
        if(dx*dx+dz*dz<=radius*radius)keys.push(`${cx}:${cz}`);
      }
    }
    const fields=separate?groundTiles(x,z):undefined;
    return this.region={x,z,range,keys,fields,signature:keys.join(',')+'/'+(fields?.join(',')??'')};
  }
  async initialize(){await this.destruction.initialize();await this.sync();}
  private confirmBuild(object:BuildObject,revision:number){
    const cell=this.cells.get(buildCell(object.position[0],object.position[2]));
    if(cell){
      if(revision<cell.revision)return;
      cell.revision=revision;
      cell.objects=cell.objects.filter(o=>o.id!==object.id);
      cell.objects.push(object);
    }else{
      const previous=this.confirmed.get(object.id);
      if(previous&&previous.revision>revision)return;
      this.confirmed.set(object.id,{object,revision});
    }
    if(!this.pending.has(object.id)&&!this.scene.edits.get(object.id)?.removed)this.scene.add(object);
  }
  /** The worker forwards the baseline before draining later socket events.
   * Adopt those cells in the same order, including recovery-only fetches. */
  private acceptCells(snapshot:Snapshot){
    if(this.worldKey&&snapshot.worldKey!==this.worldKey){this.worldChanged=true;throw new Error('Server world changed');}
    this.worldKey=snapshot.worldKey;
    if(snapshot.unchanged)return;
    for(const cell of snapshot.cells){
      if(!this.interest.has(cell.key))continue;
      if(cell.objects.some(o=>!validBuildObject(o)||buildCell(o.position[0],o.position[2])!==cell.key))throw new Error('Invalid saved build region');
      const old=this.cells.get(cell.key);
      if(old&&old.revision>snapshot.revision)continue;
      const incoming=new Set(cell.objects.map(o=>o.id));
      for(const o of old?.objects??[]){
        if(!incoming.has(o.id)&&!this.pending.has(o.id)&&(this.confirmed.get(o.id)?.revision??-1)<=snapshot.revision){
          this.scene.remove(o.id);
        }
      }
      this.cells.set(cell.key,{revision:snapshot.revision,objects:cell.objects});
      for(const o of cell.objects){
        if(this.pending.has(o.id)||this.scene.edits.get(o.id)?.removed||(this.confirmed.get(o.id)?.revision??-1)>snapshot.revision)continue;
        if(JSON.stringify(this.scene.placed.get(o.id)?.object)!==JSON.stringify(o))this.scene.add(o);
      }
    }
  }
  /** While subscribed, retained cells receive ordered events. A reconnect
   * or explicit resync still refreshes the entire view, including deletions. */
  async sync(travelling=false) {
    if(this.polling||this.disposed||this.worldChanged)return;
    this.polling=true;this.lastPoll=performance.now();
    const {x,z,keys,signature,fields}=this.regionWindow(),wanted=new Set(keys);
    this.interest=wanted;
    const incremental=travelling&&this.network&&this.connection==='Connected';
    const missing=incremental?keys.filter(k=>!this.cells.has(k)):[...keys];
    const tiles=fields?.filter(k=>!incremental||!this.loadedFields.has(k))??[];
    const distance=(key:string,size=BUILD_CELL)=>{
      const [cx,cz]=key.split(':').map(Number);
      return ((cx+.5)*size-x)**2+((cz+.5)*size-z)**2;
    };
    const priority=new Map(missing.map(k=>[k,distance(k)]));
    missing.sort((a,b)=>priority.get(a)!-priority.get(b)!);
    const proximity=new Map(tiles.map(k=>[k,distance(k,GROUND_TILE)]));
    tiles.sort((a,b)=>proximity.get(a)!-proximity.get(b)!);
    this.network?.setInterest(keys,fields);
    try {
      const groups:string[][]=tiles.length?[[]]:[];
      for(let i=0;i<missing.length;i+=64)groups.push(missing.slice(i,i+64));
      const snapshots=await Promise.all(groups.map(group=>{
        const since=group.length&&group.every(key=>this.cells.has(key))?Math.min(...group.map(key=>this.cells.get(key)!.revision)):undefined;
        return this.transport.snapshot(group,since,AbortSignal.any([this.abort.signal,AbortSignal.timeout(60000)]),group.length?undefined:tiles);
      }));
      if(this.disposed)return;
      for(const snapshot of snapshots){
        this.acceptCells(snapshot);
        if(!snapshot.unchanged&&snapshot.edits)this.destruction.accept(snapshot.edits);
      }
      for(const [key,cell] of this.cells)if(!wanted.has(key)){
        for(const o of cell.objects)if(!this.pending.has(o.id))this.scene.remove(o.id);
        this.cells.delete(key);
      }
      for(const [id,confirmed]of this.confirmed){
        const cell=this.cells.get(buildCell(confirmed.object.position[0],confirmed.object.position[2]));
        if(!cell||cell.revision>=confirmed.revision){
          this.confirmed.delete(id);
          if(!this.pending.has(id)&&!cell?.objects.some(o=>o.id===id))this.scene.remove(id);
        }
      }
      this.loadedFields=new Set(fields);
      this.destruction.evict(wanted,fields?this.loadedFields:undefined);
      this.connection=this.network&&!this.network.connected?'Disconnected':'Connected';
      this.lastCellSignature=signature;
    }catch{if(!this.disposed)this.connection='Disconnected';}
    finally{this.polling=false;this.previewSignature='';}
  }
  acceptWorld(message:any){
    if(message.cells)this.acceptCells(message);
    if(message.fields){
      const solids=(message.fields as SavedGround[]).map(cell=>this.scene.savedGround(cell));
      this.destruction.accept({revision:0,solids,removedBuilds:[],leveling:[],openings:[]});
      this.previewSignature='';
      return;
    }
    for(const object of message.objects??[])if(validBuildObject(object))this.confirmBuild(object,message.buildRevision??0);
    const patch=message.patch??message.edits;
    if(patch){
      for(const id of patch.removedBuilds??[]){
        this.confirmed.delete(id);
        const object=this.scene.placed.get(id)?.object;
        const cell=object&&this.cells.get(buildCell(object.position[0],object.position[2]));
        if(cell){
          cell.revision=Math.max(cell.revision,message.buildRevision??0);
          cell.objects=cell.objects.filter(o=>o.id!==id);
        }
      }
      this.destruction.accept(patch);
    }
    this.destruction.acceptCollisions(message.collisions??[]);this.previewSignature='';
  }
  dispose(){this.disposed=true;this.destruction.dispose();this.abort.abort();this.pending.clear();this.confirmed.clear();this.cells.clear();this.scene.placed.clear();this.renderer.buildPreview=null;this.renderer.buildScene=undefined;}
}

function tiltable(id:string){const d=objectDefinition(id);return d.family==='floor'&&!d.frame;}
