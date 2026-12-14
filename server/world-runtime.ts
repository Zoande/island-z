import {chipDelta} from '../shared/chips';
import {GroundIndex,type GroundBatch,type GroundCursor} from './ground-stream';
import {REFRESH_STEP} from './terrain-window';
import {groundTile,parentCell,MAX_GROUND_TILES} from '../shared/ground-regions';
import {CrewEncoder} from '../shared/crew-pack';
import {unpackSteps,unpackMotion,packOwner} from '../shared/movement-pack';
import {reserveSeat,stillSupported,usableSurface,type Seat} from '../shared/rest';
import {packFragment} from '../shared/fragment-pack';
import {solidStroke} from '../shared/solid-stroke';
import {workTool} from '../shared/tools';
import {groundDelta,compactGround} from '../shared/terrain-stroke';
import {SpatialIndex} from '../shared/spatial-index';
import {randomUUID,createHash} from 'node:crypto';
import {BuildStore} from './build-store';
import {DestructionStore} from './destruction-store';
import {FallingSimulation} from './falling';
import {WorldJournal} from './journal';
import {Character,CHARACTER,idleInput} from '../shared/character';
import {SimulationEnvironment} from '../shared/simulation';
import {initializePhysics} from '../shared/solid-physics';
import {worldSpawn,safeSpawn} from '../shared/spawn';
import {separatePlayers,separateSortedPlayers} from '../shared/player-contact';
import {PROTOCOL_VERSION,WORLD_HZ,SNAPSHOT_HZ,packPose,validLook,INTEREST_CELL,validInput,validCharacterState,validCell,type InputStep} from '../shared/network';
import {buildCell,validBuildObject,type BuildObject} from '../shared/object-registry';
import {INVENTORY_SLOTS,emptyInventory,validateInventory,normalizeInventory,collectResource,consumeItem,consumeFromSlot,craftRecipe,moveInventory,recipesList,resourceYield,backfillMaterial,type InventoryState} from '../shared/inventory';
import type {WorldConfig} from '../shared/config';
import type {Point3} from '../shared/rocks';
import type {WorldPatch} from '../shared/destruction';
import {solidCells} from '../shared/destruction';
import {groundRecipients} from './ground-events';
import {applyBandage,deriveHealthEffects,BODY_PARTS,type BodyPart} from '../shared/health';
type PlayerRecord={id:string;nickname:string;state:ReturnType<Character['capture']>;selectedSlot?:number};
type Session={chips?:boolean;fields?:Set<string>;centre?:[number,number];refresh?:Promise<void>;crew?:CrewEncoder;compact:boolean;movement:boolean;seat?:Seat;look?:number;swing?:number;id:string;nickname:string;character:Character;environment:SimulationEnvironment;inventory:InventoryState;selectedSlot:number;lastMovementInput:InputStep['input'];inputs:InputStep[];ack:number;received:number;cells:Set<string>;generation:number;pending:number;inputClockMs:number;lastInputReceivedAt:number;commands:Promise<void>;leaving:boolean;resumeToken?:string};
type Recovery={token:string;id:string;worldKey:string;epoch:string;created:number;receivedAt:number;state:ReturnType<Character['capture']>;selectedSlot:number;ack:number;received:number;pending:InputStep[]};
function sameInputStep(a:InputStep,b:InputStep){const x=a.input,y=b.input;return a.seq===b.seq&&x.x===y.x&&x.z===y.z&&x.sprint===y.sprint&&x.jump===y.jump&&x.slot===y.slot&&x.stance===y.stance&&(x.swimVector===undefined?y.swimVector===undefined:Array.isArray(y.swimVector)&&x.swimVector.every((v,i)=>v===y.swimVector![i]));}
export class WorldRuntime {
 readonly builds:BuildStore;readonly edits:DestructionStore;readonly journal:WorldJournal;readonly epoch=randomUUID();tick=0;
 readonly sessions=new Map<string,Session>();private playerIndex=new SpatialIndex<Session>(INTEREST_CELL);private remembered=new Map<string,PlayerRecord>();
 private inventories=new Map<string,InventoryState>();
 private recoveries=new Map<string,Recovery>();
 private pendingFingerprints=new Map<string,string>();private receipts=new Map<string,{fingerprint:string;result:any}>();
 private islandAgeAtStart=0;
 private falling?:FallingSimulation;private timer?:ReturnType<typeof setInterval>;private last=performance.now();private accumulator=0;private snapshot=0;private checkpoint=0;private saving=false;private closing=false;private durations:number[]=[];private saves=0;private simulationTime=0;
 constructor(config:WorldConfig,directory: string|undefined,readonly emit:(connection:string,message:any)=>void,readonly antiCheatEnabled=true,
  private readonly multicast?:(connections:string[],message:unknown)=>void){
  this.builds=new BuildStore(config);this.journal=new WorldJournal(directory,this.builds.worldKey);
  // advance() is synchronous. Durable worker replies run strictly between
  // simulation steps. Apply immediately so independent edits share one tick
  // instead of making the world commit queue wait 33 ms per player.
  this.edits=new DestructionStore(this.builds,{append:async c=>{if(c.kind==='edit'&&c.result&&(c.result as any).ok)c={...c,result:{ok:true,requestId:c.requestId,patch:{revision:c.patch!.revision,actionId:c.requestId,solids:[],removedBuilds:[],leveling:[],openings:[]}}};const receiptFingerprint=c.requestId?this.pendingFingerprints.get(c.requestId):undefined;await this.journal.append({...c,receiptFingerprint});if(c.requestId&&c.fingerprint&&c.result)this.rememberReceipt(c.requestId,receiptFingerprint??c.fingerprint,c.result);},loadCells:directory?(keys,revision,objectsOnly)=>this.journal.cells(keys,revision,objectsOnly?'objects':'all'):undefined,
    loadTerrain:directory?async(keys,revision)=>{
      const fields=await this.journal.fields(keys,revision,true);
      return fields.map(field=>this.builds.scene.savedGround(field));
    }:undefined,
    protected:()=>[...this.sessions.values()].map(s=>[...s.character.feet]as Point3)},this.antiCheatEnabled);
 }
 async initialize(){await Promise.all([initializePhysics(),this.edits.jobs.warm()]);const commits=await this.journal.loadWorld();
  // Persist one clock anchor per world, including through empty checkpoints.
  // Time keeps advancing while a host is offline. The simulation tick stays
  // small and monotonic, even if the operating system clock changes later.
  const born=commits.find(c=>Number.isFinite(c.islandEpoch))?.islandEpoch;
  if(born===undefined)await this.journal.append({kind:'players',players:[],islandEpoch:Date.now()/1000});
  else this.islandAgeAtStart=Math.max(0,Date.now()/1000-born);
  for(const saved of commits){this.edits.restore(saved);for(const p of saved.players??[])this.remembered.set(p.id,p);if(saved.inventory&&validateInventory(saved.inventory.state))this.inventories.set(saved.inventory.id,normalizeInventory(saved.inventory.state));for(const m of saved.motion??[]){const old=this.builds.scene.edits.get(m.id);if(old&&m.revision===old.revision)this.builds.scene.edits.set(m.id,{...old,pose:m.pose,fall:m.fall});}if(saved.requestId&&saved.fingerprint&&saved.result)this.rememberReceipt(saved.requestId,saved.receiptFingerprint??saved.fingerprint,saved.result);}
  this.falling=new FallingSimulation(this.edits,false);this.edits.listeners.add(p=>this.publish(p));this.falling.listeners.add(states=>{for(const s of this.sessions.values())for(const m of states){const r=this.builds.scene.edits.get(m.id);if(r)s.environment.pose(r);}for(const [connection,s]of this.sessions){const relevant=states.filter(m=>{const r=this.builds.scene.edits.get(m.id);return r&&this.relevant(s,r);});if(relevant.length)this.emit(connection,{type:'motion',tick:this.tick,time:this.time(),states:relevant.map(m=>({...m,revision:this.builds.scene.edits.get(m.id)?.revision}))});}});
  this.last=performance.now();this.timer=setInterval(()=>this.advance(),1000/WORLD_HZ);this.timer.unref();this.edits.resumeSupport();
 }
 time(){return this.tick/WORLD_HZ;}
 private equipHands(s:Session){const item=s.inventory.slots[s.selectedSlot]?.item;s.character.setHands(item,s.inventory.offhand?.item);}
 private rememberReceipt(id:string,fingerprint:string,result:any){this.receipts.set(id,{fingerprint,result});while(this.receipts.size>512)this.receipts.delete(this.receipts.keys().next().value!);}
 private relevant(s:Session,r:any){
   if(s.fields&&r.volume?.soil)return s.fields.has(groundTile(r.prop.x,r.prop.z));
   return solidCells(r).some(k=>s.cells.has(k));
 }
 private publish(patch:WorldPatch){
   for(const record of patch.solids){
     if(record.removed){
       for(const s of this.sessions.values())s.environment.remove(record.id);
       continue;
     }
     const collision=this.edits.collision(record.id);
     if(collision)for(const s of this.sessions.values())s.environment.install(record,collision.boxes);
   }
   if(patch.ground&&!patch.objects?.length&&!patch.removedBuilds.length&&!patch.leveling.length&&
      !patch.removedLeveling?.length&&!patch.openings.length){
     // A shared stroke is the common case when friends dig together. Compute
     // digests once per view, cross the worker boundary once and encode once.
     const header={...patch,solids:[],ground:undefined,stroke:undefined,objects:undefined,removedLeveling:[]};
     for(const {connections,solids} of groundRecipients(patch.solids,this.sessions)){
       const message={type:'world',tick:this.tick,buildRevision:this.builds.revision,
         patch:header,excavation:groundDelta(patch.ground,solids)};
       if(this.multicast)this.multicast(connections,message);
       else for(const id of connections)this.emit(id,message);
     }
     return;
   }
   const chips=patch.solids.length===1&&!patch.objects?.length&&!patch.stroke?chipDelta(patch.solids[0]):undefined;
   const cut=patch.stroke&&patch.solids.length===1?solidStroke(patch.solids[0],patch.stroke):undefined;
   for(const [connection,s]of this.sessions){const solids=patch.solids.filter(r=>this.relevant(s,r)),ids=new Set(solids.map(r=>r.id)),removedLeveling=(patch.removedLeveling??[]).filter(id=>{const r=patch.solids.find(v=>v.id===id),o=r?.object??this.builds.scene.placed.get(id)?.prop;return !!o&&s.cells.has(buildCell('position'in o?o.position[0]:o.x,'position'in o?o.position[2]:o.z));});const filtered={...patch,objects:undefined,stroke:undefined,solids,removedBuilds:patch.removedBuilds.filter(id=>ids.has(id)),leveling:patch.leveling.filter(o=>s.cells.has(buildCell(o.position[0],o.position[2]))),removedLeveling,openings:patch.openings.filter(o=>ids.has(o.id)||this.builds.scene.placed.get(o.id)&&s.cells.has(buildCell(this.builds.scene.placed.get(o.id)!.prop.x,this.builds.scene.placed.get(o.id)!.prop.z)))};
   if(s.chips&&chips&&solids.length){
     this.emit(connection,{type:'world',tick:this.tick,buildRevision:this.builds.revision,chips,patch:{...filtered,solids:[]}});
     continue;
   }
   if(s.compact&&cut&&solids.length){
     this.emit(connection,{type:'world',tick:this.tick,buildRevision:this.builds.revision,cut,
       patch:{...filtered,solids:[]}});
     continue;
   }
   if(patch.ground&&solids.length){
     // The binary event contains only the brush and per-cell revision/digest.
     // Peers derive the visible and collision geometry on their own workers.
     this.emit(connection,{type:'world',tick:this.tick,buildRevision:this.builds.revision,
       patch:{...filtered,ground:undefined,solids:[]},excavation:groundDelta(patch.ground,solids)});
     continue;
   }
   const objects=(patch.objects??[]).filter(o=>s.cells.has(buildCell(o.position[0],o.position[2])));
   if(solids.length||objects.length||filtered.leveling.length||filtered.removedLeveling.length||filtered.openings.length)this.emit(connection,{type:'world',tick:this.tick,buildRevision:this.builds.revision,patch:s.compact?{...filtered,solids:solids.map(packFragment)}:filtered,objects,collisions:solids.filter(r=>!r.removed).map(r=>({id:r.id,revision:r.revision,boxes:this.edits.collision(r.id)?.boxes??[]}))});}
 }
 async join(connection:string,m:any){
  if(this.closing)throw new Error('Server shutting down');if(m.version!==PROTOCOL_VERSION)throw new Error('Update required: protocol mismatch');if(typeof m.identity!=='string'||!/^[-a-zA-Z0-9]{16,100}$/.test(m.identity)||typeof m.nickname!=='string'||!m.nickname.trim()||m.nickname.length>24)throw new Error('Choose a nickname of 1–24 characters');
  let active=[...this.sessions.entries()].find(([,s])=>s.id===m.identity);if(active){if(!this.antiCheatEnabled||!m.resumeToken||active[1].resumeToken!==m.resumeToken)throw new Error('This browser identity is already connected');await this.leave(active[0]);}
  const now=performance.now(),candidate=typeof m.resumeToken==='string'?this.recoveries.get(m.resumeToken):undefined,resume=candidate&&this.antiCheatEnabled&&candidate.id===m.identity&&candidate.worldKey===this.builds.worldKey&&candidate.epoch===this.epoch&&now-candidate.created<=5000?candidate:undefined;
  const submitted:InputStep[]=Array.isArray(m.resumeSteps)?m.resumeSteps:[];let replaySteps:InputStep[]=[],resumeReason=resume?'invalid-input':'unavailable',acceptedResume=!!resume&&submitted.length<=360&&submitted.every(validInput);
  if(acceptedResume){const r=resume!,unacked=submitted.filter(v=>v.seq>r.ack);if(submitted.some((v,i)=>i>0&&v.seq!==submitted[i-1].seq+1)||unacked.some((v,i)=>i>=r.pending.length&&v.seq!==r.received+i-r.pending.length+1)){acceptedResume=false;resumeReason='sequence';}else if(unacked.length<r.pending.length||r.pending.some((v,i)=>!sameInputStep(v,unacked[i]))){acceptedResume=false;resumeReason='checkpoint-input-mismatch';}else{
    // The worker normally sends every 33 ms. Include one such batch plus step rounding in the server-measured window.
    const elapsed=Math.max(0,Math.min(2000+4*(1000/120),now-r.receivedAt)),offlineCount=Math.max(0,(unacked.at(-1)?.seq??r.received)-r.received);if(offlineCount>Math.floor(elapsed*120/1000)+3){acceptedResume=false;resumeReason='elapsed-budget';}else{replaySteps=unacked;resumeReason='accepted';}}}else if(resume&&submitted.length>360)resumeReason='input-limit';
  const environment:SimulationEnvironment=new SimulationEnvironment(this.builds.scene,m.identity,()=>this.playerIndex.query(character.feet[0],character.feet[2],16).map(s=>({id:s.id,feet:s.character.feet})),()=>this.simulationTime),character:Character=new Character(environment),saved=this.remembered.get(m.identity),spawn=acceptedResume?resume!.state.feet:saved?.state.feet??worldSpawn(this.builds.scene);await this.edits.prepareNearby(spawn[0],spawn[2]);if(this.closing||[...this.sessions.values()].some(s=>s.id===m.identity)){environment.dispose();throw new Error(this.closing?'Server shutting down':'This browser identity is already connected');}character.spawn(...safeSpawn(this.builds.scene,spawn,[...this.sessions.values()].map(s=>[...s.character.feet]as Point3),!!saved));
  if(acceptedResume)character.restore(resume!.state);else if(saved){const feet=[...character.feet]as Point3;character.restore({...saved.state,feet,velocity:[0,0,0],accumulator:0,jumpHeld:false,jumpBuffer:0,coyote:0,ready:false});}
  const resumeToken=this.antiCheatEnabled?randomUUID():undefined,s:Session={chips:m.compact===true&&m.chips===1,centre:[character.feet[0],character.feet[2]],crew:m.compact===true&&m.movement===1&&m.crew===1?new CrewEncoder():undefined,compact:m.compact===true,movement:m.compact===true&&m.movement===1,id:m.identity,nickname:m.nickname.trim(),character,environment,inventory:normalizeInventory(this.inventories.get(m.identity)??emptyInventory()),selectedSlot:acceptedResume?resume!.selectedSlot??saved?.selectedSlot??0:saved?.selectedSlot??0,lastMovementInput:replaySteps.at(-1)?.input??idleInput,inputs:[],ack:acceptedResume?replaySteps.at(-1)?.seq??resume!.ack:0,received:acceptedResume?replaySteps.at(-1)?.seq??resume!.received:0,cells:new Set(),generation:0,pending:0,inputClockMs:now,lastInputReceivedAt:now,commands:Promise.resolve(),leaving:false,resumeToken};this.inventories.set(s.id,s.inventory);this.equipHands(s);if(resume) this.recoveries.delete(resume.token);for(const [token,r]of this.recoveries)if(r.id===m.identity)this.recoveries.delete(token);this.sessions.set(connection,s);this.playerIndex.insert(s.id,s,character.feet[0],character.feet[2],CHARACTER.radius);await this.edits.prepareNearby(character.feet[0],character.feet[2]);for(const r of this.builds.scene.edits.objects.values()){const c=this.edits.collision(r.id);if(c&&!r.removed)environment.install(r,c.boxes);}
  if(acceptedResume){const replaySessions=[...this.sessions.values()],byId=new Map(replaySessions.map(p=>[p.id,p]));for(const step of replaySteps){if(step.input.slot!==undefined)s.selectedSlot=step.input.slot;if(step.input.stance!==undefined)character.setStanceIntent(step.input.stance);s.lastMovementInput=step.input;this.equipHands(s);character.update(CHARACTER.timestep,step.input);separatePlayers(replaySessions.map(p=>({id:p.id,feet:p.character.feet,velocity:p.character.velocity})),(id,delta)=>byId.get(id)!.character.contact(delta));this.playerIndex.insert(s.id,s,character.feet[0],character.feet[2],CHARACTER.radius);this.edits.updateActor(s.id,[...character.feet]as Point3);}}
  this.emit(connection,{type:'welcome',...(s.compact?{fields:1}:{}),...(s.crew?{crew:1}:{}),...(s.movement?{movement:1}:{}),islandAgeAtStart:this.islandAgeAtStart,epoch:this.epoch,version:PROTOCOL_VERSION,worldKey:this.builds.worldKey,tick:this.tick,time:this.time(),id:s.id,state:character.capture(),inventory:s.inventory,selectedSlot:s.selectedSlot,ack:s.ack,resumeToken,resumeAccepted:acceptedResume,resumeInputCount:replaySteps.length,resumeReason,antiCheatEnabled:this.antiCheatEnabled});
 }
 inputs(connection:string,payload:unknown){
  const s=this.sessions.get(connection);
  const raw=Array.isArray(payload)?{steps:payload}:payload as {steps?:unknown;state?:unknown;stateSeq?:number;look?:number};
  const message=s?.movement&&raw?{...raw,steps:unpackSteps(raw.steps),
    state:raw.state===undefined?undefined:unpackMotion(raw.state)}:raw;
  if(!s||!message||message.look!==undefined&&!validLook(message.look)||!Array.isArray(message.steps)||message.steps.length>24||message.steps.some(i=>!validInput(i)))throw new Error('Invalid player inputs');
  const steps=message.steps as InputStep[],fresh:InputStep[]=[];let received=s.received;
  for(const input of steps){if(input.seq<=received)continue;if(input.seq!==received+1)throw new Error('Input queue exceeded');received=input.seq;fresh.push(input);}
  if(this.antiCheatEnabled&&(message.state!==undefined||message.stateSeq!==undefined))throw new Error('Player state is server-authoritative');
  if(!this.antiCheatEnabled&&message.state!==undefined){const stateSeq=message.stateSeq;if(!validCharacterState(message.state)||typeof stateSeq!=='number'||!Number.isSafeInteger(stateSeq)||stateSeq<s.ack||stateSeq!==received)throw new Error('Invalid player state');}
  if(!this.antiCheatEnabled&&message.state===undefined&&message.stateSeq!==undefined)throw new Error('Invalid player state');
  if(this.antiCheatEnabled){if(s.inputs.length+fresh.length>120)throw new Error('Input queue exceeded');s.inputs.push(...fresh);}
  if(message.look!==undefined)s.look=message.look;
  s.received=received;
  if(!this.antiCheatEnabled){for(const step of fresh){if(step.input.slot!==undefined)s.selectedSlot=step.input.slot;if(step.input.stance!==undefined)s.character.setStanceIntent(step.input.stance);s.lastMovementInput=step.input;}this.equipHands(s);}
  if(!this.antiCheatEnabled&&message.state!==undefined){const stateSeq=message.stateSeq!,incoming=message.state as ReturnType<Character['capture']>,previous=[...s.character.feet],owned=s.character.capture();
   if(incoming.respawns===owned.respawns){
    s.character.restore({...incoming,home:owned.home,health:owned.health,oxygen:owned.oxygen,oxygenDrainRate:owned.oxygenDrainRate,stamina:owned.stamina,respawns:owned.respawns,drowningTime:owned.drowningTime,lastDeathCause:owned.lastDeathCause,fallStartY:owned.fallStartY,fallStartX:owned.fallStartX,fallStartZ:owned.fallStartZ,trustedFallStartY:owned.trustedFallStartY,stanceIntent:owned.stanceIntent,posture:owned.posture,crawling:owned.crawling});
    const water=s.environment.water?.(s.character.feet[0],s.character.feet[2]),surface=s.environment.surface(s.character.feet[0],s.character.feet[2],s.character.feet[1]),waterLanding=!!water&&water.level-(surface?.height??s.character.feet[1])>=1;s.character.applyTrustedLanding(previous,s.character.feet,waterLanding,s.character.isSupportedAtCurrentFeet());
   }
   s.ack=stateSeq;this.playerIndex.insert(s.id,s,s.character.feet[0],s.character.feet[2],CHARACTER.radius);this.edits.updateActor(s.id,[...s.character.feet]as Point3);
   if(incoming.respawns!==owned.respawns)this.emit(connection,{type:'health',state:s.character.capture(),health:s.character.health,ack:s.ack,time:this.time(),tick:this.tick,reason:'respawn'});
  }
  s.lastInputReceivedAt=performance.now();
 }
 subscribe(connection:string,cells:unknown,generation:number,fields?:unknown){
   const s=this.sessions.get(connection);
   if(!s||!Array.isArray(cells)||cells.length>512||cells.some(c=>!validCell(c))||
     !Number.isSafeInteger(generation)||generation<=s.generation)throw new Error('Invalid subscription');
   const [x,,z]=s.character.feet;
   const wanted=new Set<string>(cells);
   for(const cell of wanted){
     const [cx,cz]=cell.split(':').map(Number);
     if(Math.hypot((cx+.5)*512-x,(cz+.5)*512-z)>5500)throw new Error('Subscription is too distant');
   }
   if(fields!==undefined){
     if(!s.compact||!Array.isArray(fields)||fields.length>MAX_GROUND_TILES||
       fields.some(k=>!validCell(k)||!wanted.has(parentCell(k))))throw new Error('Invalid terrain subscription');
     s.fields=new Set(fields);
   }else s.fields=undefined;
   s.cells=wanted;s.generation=generation;
   return {generation,tick:this.tick};
 }
 async fieldPages(connection:string,keys:string[],generation:number,cursor?:GroundCursor):Promise<GroundBatch>{
   const s=this.sessions.get(connection);
   const current=()=>s&&this.sessions.get(connection)===s&&generation===s.generation&&s.fields&&keys.every(k=>s.fields!.has(k));
   if(!current())throw new Error('Obsolete terrain request');
   if(!this.journal.directory){
     const selected=new Set(keys),index=new GroundIndex();
     const scene=this.builds.scene;
     for(const r of scene.edits.values())if(r.volume.soil){
       const tile=groundTile(r.prop.x,r.prop.z);
       if(selected.has(tile))index.add(tile,r.id);
     }
     return index.read(keys,id=>{
       const r=scene.edits.get(id)!;
       if(!r.removed)return [r.prop.x,r.prop.y,r.prop.z,r.revision,r.volume.soil!];
     },cursor);
   }
   // The journal encodes a bounded slice and transfers ownership. The
   // simulation never clones every cell in a view or builds its geometry.
   const ground=await this.journal.pages(keys,this.edits.revision,cursor);
   if(!current())throw new Error('Obsolete terrain request');
   return ground;
 }
 async baseline(connection:string,cells:string[],generation:number){
  const s=this.sessions.get(connection);
  const current=()=>s&&this.sessions.get(connection)===s&&generation===s.generation&&!cells.some(c=>!s.cells.has(c));
  if(!current())throw new Error('Obsolete region request');
  await this.edits.prepareNearby(s!.character.feet[0],s!.character.feet[2]);
  const patch=await this.edits.regionSnapshot(cells,!!s!.fields);
  if(!current())throw new Error('Obsolete region request');
  const collisions=patch.solids.filter(r=>!r.removed).flatMap(r=>{
    const c=this.edits.collision(r.id);
    if(!c)return [];
    s!.environment.install(r,c.boxes);
    if(s!.compact&&r.volume.soil)return [];
    return [{id:r.id,revision:r.revision,boxes:c.boxes}];
  });
  const compact=s!.compact?compactGround(patch.solids):undefined;
  const edits=compact?{...patch,ground:compact.ground,solids:compact.solids.map(packFragment)}:patch;
  return {...this.builds.snapshot(cells),generation,tick:this.tick,edits,collisions};
 }
 command(connection:string,m:any){const receivedAt=performance.now();const s=this.sessions.get(connection);if(!s||s.leaving||s.pending>=32||!Number.isSafeInteger(m.inputSeq)||m.inputSeq<0||m.inputSeq>s.received||!['action','build','craft','move','bandage','transfer','rest'].includes(m.kind)||!m.request||typeof m.request.requestId!=='string'||!/^[a-zA-Z0-9-]{8,100}$/.test(m.request.requestId))throw new Error('Invalid command');s.pending++;
  s.commands=s.commands.then(async()=>{const id=m.request.requestId;try{const fingerprint=createHash('sha256').update(JSON.stringify([s.id,m.kind,m.request])).digest('hex'),old=this.receipts.get(id);if(old){if(old.fingerprint!==fingerprint)throw new Error('Request ID was reused');this.emit(connection,{type:'inventory',requestId:id,inventory:s.inventory});if(m.kind==='bandage'&&old.result?.health)this.emit(connection,{type:'health',requestId:id,health:s.character.health,state:s.character.capture(),ack:s.ack,time:this.time(),tick:this.tick});this.emit(connection,{type:'receipt',id,result:old.result&&typeof old.result==='object'&&old.result.ok?{...old.result,inventory:s.inventory,health:m.kind==='bandage'?s.character.health:old.result.health}:old.result});return;}
   while(!this.closing&&!s.leaving&&this.sessions.get(connection)===s&&s.ack<m.inputSeq)await new Promise(r=>setTimeout(r,5));if(this.closing||this.sessions.get(connection)!==s||s.leaving)throw new Error('Connection closed');
   const feet=[...s.character.feet]as Point3,request={...m.request,sessionId:s.id,feet,eye:[feet[0],feet[1]+s.character.eyeHeight,feet[2]],standing:s.character.grounded&&!s.character.swimming&&!s.character.crawling,actionTime:receivedAt};
   if(m.kind==='rest'){
     if(request.leave===true)this.setSeat(connection,s,undefined);
     else{
       if(!request.standing||s.character.posture!=='stand'||Math.hypot(...s.character.velocity)>.6)throw Error('Stand still beside the seat');
       const seat=reserveSeat(this.builds.scene,feet,request.eye,request.direction,request.objectId,spot=>
         [...this.sessions.values()].some(other=>other!==s&&other.seat?.objectId===request.objectId&&other.seat?.spot===spot));
       this.setSeat(connection,s,seat);
     }
     this.emit(connection,{type:'receipt',id,result:{ok:true}});
     return;
   }
   if(s.seat&&(['action','build','transfer'].includes(m.kind)||m.kind==='craft'&&request.stationId))
     throw Error('Stand up to work');
   this.pendingFingerprints.set(id,fingerprint);let result:any,nextInventory:InventoryState|undefined;
   if(m.kind==='action'){
    const effects=deriveHealthEffects(s.character.health,{right:s.inventory.slots[s.selectedSlot]?.item,left:s.inventory.offhand?.item});if(!effects.rightArmUsable)throw new Error('Your right arm is too injured to work');
    // A hotbar selection can arrive before the next 120 Hz input sample.
    // Accept that slot immediately, always looking up the actual owned stack.
    const slot=Number.isInteger(request.slot)&&request.slot>=0&&request.slot<9?request.slot:s.selectedSlot;
    const held=s.inventory.slots[slot]?.item;
    request.tool=workTool(held);
    if(request.action==='fill'){
      const material=backfillMaterial(s.inventory,held);
      if(!material)throw new Error('You need dirt or sand to fill a hole');
      nextInventory=consumeItem(s.inventory,material,1)??undefined;
      if(!nextInventory)throw new Error('No fill material available');
    }
    result=await this.edits.action(request,(record,point)=>{
      if(request.action==='repair')return undefined;
      if(request.action==='fill')return {id:s.id,state:nextInventory!};
      const yieldItem=resourceYield(record.prop,record.source,point);
      if(!yieldItem)return undefined;
      const bonus=request.tool==='shovel'&&(yieldItem.item==='sand'||yieldItem.item==='dirt')||
        request.tool==='pickaxe'&&yieldItem.item==='stone'||request.tool==='axe'&&yieldItem.item==='wood';
      nextInventory=collectResource(s.inventory,yieldItem.item,yieldItem.count+(bonus?1:0))??undefined;
      return nextInventory?{id:s.id,state:nextInventory}:undefined;
    });
    if(result.ok)s.swing=((s.swing??0)+1)&3;
   }else if(m.kind==='build'){
    if(!deriveHealthEffects(s.character.health,{right:s.inventory.slots[s.selectedSlot]?.item,left:s.inventory.offhand?.item}).canBuild)throw new Error('Your injuries prevent building');
    const isDoor=request.action==='door',definitionId=request.definitionId as string|undefined;
    if(!isDoor){if(typeof definitionId!=='string'||request.variant!==0)throw new Error('Choose a crafted building item');nextInventory=consumeItem(s.inventory,definitionId,1)??undefined;if(!nextInventory)throw new Error(`You need a ${definitionId} in your inventory`);}
    result=await this.edits.place(request,isDoor?undefined:nextInventory?{id:s.id,state:nextInventory}:undefined);
   }else if(m.kind==='transfer'){
    result=await this.edits.transfer(request,s.id,request.eye,s.inventory,fingerprint);
    nextInventory=result.inventory;
   }else if(m.kind==='craft'){
    if(typeof request.recipeId!=='string')throw new Error('Choose a recipe');const recipe=recipesList.find(r=>r.id===request.recipeId);if(!recipe)throw new Error('Unknown recipe');
    if(recipe.station==='desk'&&!this.nearCraftingDesk(s,typeof request.stationId==='string'?request.stationId:undefined))throw new Error('A crafting desk must be within 3 meters');
    nextInventory=craftRecipe(s.inventory,recipe.id)??undefined;if(!nextInventory)throw new Error('Missing ingredients or no room in inventory');result={ok:true,inventory:nextInventory};
   }else if(m.kind==='move'){
    nextInventory=moveInventory(s.inventory,request.from,request.to,request.count)??undefined;if(!nextInventory)throw new Error('Inventory move is not valid');result={ok:true,inventory:nextInventory};
   }else{
    if(typeof request.part!=='string'||!BODY_PARTS.includes(request.part as BodyPart)||!Number.isInteger(request.from)||request.from<0||request.from>INVENTORY_SLOTS)throw new Error('Choose a valid body part and bandage slot');
    nextInventory=consumeFromSlot(s.inventory,request.from,'bandage',1)??undefined;if(!nextInventory)throw new Error('A bandage must be in the chosen slot');
    const part=request.part as BodyPart,respawnsAtTreatment=s.character.respawns,treatedHealth=applyBandage(s.character.health,part),treatedState={...s.character.capture(),health:treatedHealth},treatedRecord={id:s.id,nickname:s.nickname,state:treatedState,selectedSlot:s.selectedSlot};
    result={ok:true,inventory:nextInventory,health:treatedHealth};
    await this.journal.append({kind:'players',players:[treatedRecord],inventory:{id:s.id,state:nextInventory},requestId:id,fingerprint,result:{ok:true,inventory:nextInventory,health:treatedHealth}});
    // Health simulation can continue while the journal fsyncs. Apply treatment
    // to the current body, preserving intervening injuries and respawns.
    s.inventory=nextInventory;this.inventories.set(s.id,nextInventory);this.equipHands(s);
    if(s.character.respawns===respawnsAtTreatment){s.character.health=applyBandage(s.character.health,part);this.equipHands(s);}
    let currentState=s.character.capture(),currentRecord={id:s.id,nickname:s.nickname,state:currentState,selectedSlot:s.selectedSlot};
    result={ok:true,inventory:nextInventory,health:currentState.health};this.remembered.set(s.id,currentRecord);
    // Follow the historical treatment commit with the current body snapshot and
    // receipt so another part's damage or a respawn during fsync cannot be lost.
    try{await this.journal.append({kind:'players',players:[currentRecord],inventory:{id:s.id,state:nextInventory},requestId:id,fingerprint,result});}
    catch(error){console.error('Bandage follow-up save:',error);}
    currentState=s.character.capture();currentRecord={id:s.id,nickname:s.nickname,state:currentState,selectedSlot:s.selectedSlot};result={ok:true,inventory:nextInventory,health:currentState.health};this.remembered.set(s.id,currentRecord);
    this.emit(connection,{type:'inventory',requestId:id,inventory:nextInventory});this.emit(connection,{type:'health',requestId:id,health:currentState.health,state:currentState,ack:s.ack,time:this.time(),tick:this.tick});
   }
   if(result.ok&&nextInventory&&m.kind!=='bandage'){if(m.kind==='craft'||m.kind==='move')await this.journal.append({kind:'inventory',inventory:{id:s.id,state:nextInventory},requestId:id,fingerprint,result:{ok:true}});s.inventory=nextInventory;this.inventories.set(s.id,nextInventory);this.equipHands(s);this.emit(connection,{type:'inventory',requestId:id,inventory:nextInventory});}
   const publicResult=result.ok&&m.kind==='action'?{ok:true,requestId:id,patch:{revision:(result as any).patch.revision,actionId:id,solids:[],removedBuilds:[],leveling:[],openings:[]},...(nextInventory?{inventory:nextInventory}:{})}:result.ok&&m.kind==='build'&&nextInventory?{...result,inventory:nextInventory}:result;
   if(result.ok)this.rememberReceipt(id,fingerprint,publicResult);this.emit(connection,{type:'receipt',id,result:publicResult});
  }catch(error){this.emit(connection,{type:'receipt',id,result:{ok:false,code:'request',error:error instanceof Error?error.message:String(error)}});}finally{this.pendingFingerprints.delete(id);s.pending--;}});
 }
 private setSeat(connection:string,s:Session,seat?:Seat){
   s.seat=seat;
   s.character.resting=seat?.pose.kind;
   this.emit(connection,{type:'rest',pose:seat?.pose??null});
 }
 private keepSeat(connection:string,s:Session,input:InputStep['input']){
   const seat=s.seat,c=s.character;
   if(seat&&(input.jump||input.x||input.z||c.posture!=='stand'||!c.grounded||c.swimming||
      seat.feet.some((n,i)=>Math.abs(n-c.feet[i])>.23)||!stillSupported(this.builds.scene,seat)))this.setSeat(connection,s);
 }
 private nearCraftingDesk(s:Session,stationId?:string):boolean{
  const eye=[s.character.feet[0],s.character.feet[1]+s.character.eyeHeight,s.character.feet[2]]as Point3;
  for(const solid of this.builds.scene.placed.query(eye[0],eye[2],3)){
    const o=solid.object;
    if(!o||o.definitionId!=='crafting-desk'||stationId&&stationId!==o.id||!usableSurface(this.builds.scene,o))continue;
    for(const offset of [0,.5,-.5]){
      const target=[o.position[0]+Math.cos(o.rotation??0)*offset,o.position[1]+.922,o.position[2]-Math.sin(o.rotation??0)*offset];
      const delta=target.map((v,i)=>v-eye[i])as Point3,distance=Math.hypot(...delta);
      if(!(distance<=3.32&&distance>=.001))continue;
      if(this.builds.scene.raycast(eye,delta.map(v=>v/distance)as Point3,3)?.solid?.id===o.id)return true;
    }
  }
  return false;
 }
 /** A player can cross the collision margin before a distant visual
  * subscription changes. Keep the simulation hot independently of rendering. */
 private prepareMovement(s:Session){
   if(this.closing||s.leaving||s.refresh||!this.journal.directory)return;
   const [x,,z]=s.character.feet;
   if(s.centre&&(x-s.centre[0])**2+(z-s.centre[1])**2<REFRESH_STEP**2)return;
   s.refresh=this.edits.prepareNearby(x,z).then(()=>{
     if(s.leaving)return;
     s.centre=[x,z];
     for(const r of this.builds.scene.edits.objects.values()){
       if(r.removed)continue;
       const p=r.pose?.position;
       if(Math.hypot((p?.[0]??r.prop.x)-x,(p?.[2]??r.prop.z)-z)>96)continue;
       const c=this.edits.collision(r.id);
       if(c)s.environment.install(r,c.boxes);
     }
   }).catch(error=>console.error('Cannot prepare nearby world',error)).finally(()=>{s.refresh=undefined;});
 }
 private advance(){const now=performance.now(),dt=Math.min(.1,(now-this.last)/1000);this.last=now;this.accumulator+=dt;let catchup=0;while(this.accumulator>=1/WORLD_HZ&&catchup++<3){this.accumulator-=1/WORLD_HZ;const start=performance.now();this.tick++;
   const sessions=[...this.sessions].sort((a,b)=>a[1].id.localeCompare(b[1].id));
   const bodies=sessions.map(([,s])=>({id:s.id,feet:s.character.feet,velocity:s.character.velocity}));
   const byId=new Map(sessions.map(([,s])=>[s.id,s.character]));
   // The client and server both run at 120 Hz, so an input burst otherwise
   // sits in the queue forever. Spend only elapsed, unconsumed wall time.
   // Cap credit at 250 ms and at two extra movement steps per 30 Hz tick.
   const inputMs=CHARACTER.timestep*1000;
   const dueBy=now-this.accumulator*1000;
   const steps=this.antiCheatEnabled?6:4;
   for(let step=0;step<steps;step++){
     const late=step>=4;
     let moved=false;
     this.simulationTime=(this.tick-1)/WORLD_HZ+Math.min(3,step)*CHARACTER.timestep;
     for(const [connection,s]of sessions){
       let control=s.lastMovementInput;
       if(this.antiCheatEnabled){
         if(late&&(s.inputs.length<=1||s.inputClockMs+inputMs>dueBy))continue;
         const input=s.inputs.shift();
         if(input){
           s.inputClockMs=Math.max(dueBy-250,s.inputClockMs)+inputMs;
           s.ack=input.seq;
           if(input.input.slot!==undefined)s.selectedSlot=input.input.slot;
           this.equipHands(s);
         }
         control=input?.input??idleInput;
       }
       moved=true;
       if(s.seat)this.keepSeat(connection,s,control);
       if(this.antiCheatEnabled)s.character.update(CHARACTER.timestep,control,late?'late':'normal');
       else s.character.advanceVitals(CHARACTER.timestep,control);
       this.playerIndex.insert(s.id,s,s.character.feet[0],s.character.feet[2],CHARACTER.radius);
       this.edits.updateActor(s.id,[...s.character.feet]as Point3);
     }
     if(!moved)break;
     if(this.antiCheatEnabled&&bodies.length>1)separateSortedPlayers(bodies,(id,delta)=>byId.get(id)!.contact(delta));
   }
   if(this.tick%6===0)for(const s of this.sessions.values())this.prepareMovement(s);
   this.falling?.advance(1/WORLD_HZ);this.snapshot+=1/WORLD_HZ;if(this.snapshot>=1/SNAPSHOT_HZ){
    this.snapshot-=1/SNAPSHOT_HZ;
    const frame={type:'players',epoch:this.epoch,tick:this.tick,time:this.time()};
    const captured=new Map([...this.sessions.values()].map(s=>{
      const player={id:s.id,nickname:s.nickname,state:s.character.capture(),ack:s.ack,...(s.seat?{rest:s.seat.pose}:{})};
      const tool=workTool(s.inventory.slots[s.selectedSlot]?.item);
      return [s,{player,pose:packPose({...player,look:s.look,swimming:s.character.swimming,
        tool:tool==='hands'?undefined:tool,swing:s.swing})}];
    }));
    for(const [connection,s]of this.sessions){
      const [x,,z]=s.character.feet;
      const nearby=this.playerIndex.query(x,z,256).filter(p=>p===s||Math.hypot(p.character.feet[0]-x,p.character.feet[2]-z)<256);
      if(s.compact){
        const owner=captured.get(s)!.player,poses=nearby.filter(p=>p!==s).map(p=>captured.get(p)!.pose);
        if(s.movement){
          const update=s.crew?.pack(poses);
          if(update?.roster)this.emit(connection,update.roster);
          this.emit(connection,{...frame,owner:packOwner(owner.state),ack:owner.ack,rest:owner.rest,
            ...(update?.motion??{poses})});
        }else this.emit(connection,{...frame,players:[owner],poses});
      }
      else this.emit(connection,{...frame,players:nearby.map(p=>captured.get(p)!.player)});
    }
   }
   this.checkpoint+=1/WORLD_HZ;if(this.checkpoint>=1&&!this.saving){this.checkpoint=0;this.saving=true;void this.savePlayers().catch(e=>console.error('Player save:',e)).finally(()=>this.saving=false);}this.durations.push(performance.now()-start);if(this.durations.length>300)this.durations.shift();
  }
 }
 private async savePlayers(){const active=[...this.sessions.values()].map(s=>({id:s.id,nickname:s.nickname,state:s.character.capture(),selectedSlot:s.selectedSlot}));for(const p of active)this.remembered.set(p.id,p);if(active.length)await this.journal.append({kind:'players',players:active});if(!this.closing&&active.length&&++this.saves%120===0)await this.journal.checkpoint([]);if(!active.length)this.edits.evictIdle();for(const s of this.sessions.values())s.environment.retain(r=>this.builds.scene.edits.has(r.id)&&this.relevant(s,r));}
 async leave(connection:string){const s=this.sessions.get(connection);if(!s)return;s.leaving=true;await s.commands;if(this.sessions.get(connection)!==s)return;const state=s.character.capture(),now=performance.now();this.remembered.set(s.id,{id:s.id,nickname:s.nickname,state,selectedSlot:s.selectedSlot});for(const [token,r]of this.recoveries)if(now-r.created>5000)this.recoveries.delete(token);if(this.antiCheatEnabled&&s.resumeToken){while(this.recoveries.size>=4096)this.recoveries.delete(this.recoveries.keys().next().value!);const recovery:Recovery={token:s.resumeToken,id:s.id,worldKey:this.builds.worldKey,epoch:this.epoch,created:now,receivedAt:s.lastInputReceivedAt,state,selectedSlot:s.selectedSlot,ack:s.ack,received:s.received,pending:s.inputs.map(i=>({...i,input:{...i.input,swimVector:i.input.swimVector&&[...i.input.swimVector]as Point3}}))};this.recoveries.set(recovery.token,recovery);}this.sessions.delete(connection);this.playerIndex.remove(s.id);this.edits.actors.delete(s.id);s.environment.dispose();await this.journal.append({kind:'players',players:[this.remembered.get(s.id)!]});}
 performance(){return {...this.edits.performanceReport(),players:this.sessions.size,tick:this.tick,p95TickMs:[...this.durations].sort((a,b)=>a-b)[Math.floor(this.durations.length*.95)]??0};}
 async close(){
   this.closing=true;
   this.falling?.dispose();
   await Promise.all([...this.sessions.values()].map(s=>s.commands));
   await Promise.all([...this.sessions.values()].map(s=>s.refresh));
   await this.edits.idle();
   if(this.timer)clearInterval(this.timer);
   await this.savePlayers();
   // Only the journal owns a complete projection. Resident world cells can
   // be a small subset and need not be cloned on the shutdown path.
   await this.journal.checkpoint([]);
   await this.journal.close();
   for(const s of this.sessions.values())s.environment.dispose();
   this.edits.dispose();
 }
}
