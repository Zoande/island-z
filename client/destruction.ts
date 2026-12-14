import {groundTile} from '../shared/ground-regions';
import type {GroundMeshJob} from './volume.worker';
import {groundView} from './ground-batches';
import {isForestSpecies,treeSpecies} from '../shared/species';
import {windfalls} from '../shared/windfall';
import {isSeat,usableSurface} from '../shared/rest';
import {hasCargo} from '../shared/storage';
import {workTool,toolSpecs,swingInterval,terracePlane} from '../shared/tools';
import {groundLayer} from '../shared/geology';
import {backfillMaterial,resourceYield} from '../shared/inventory';
import {groundInputs,terrainStroke,type TerrainStroke} from '../shared/terrain-stroke';
import {terrainId} from '../shared/terrain-volume';
import type {PreviewCell} from './ground-preview';
import type {BuildingController} from './building';
import type {PlayerCamera} from './camera';
import type {IslandRenderer} from './renderer';
import {toolMode,carvedSurface,solidCells,recordFor,volumeRay,brushSeed,treeSolidAssets,destructionRule,actionBrush,openingBrush,localPoint,sameSolidVolume,sameSolidSnapshot,needsSolidGeometry,DESTRUCTION,isTree,type SolidRecord,type WorldAction,type WorldPatch,type ActionResult} from '../shared/destruction';
import {SparseVolume,brushRegion,volumeBrickRegions,mergeVolumeRegions,type VolumeMesh} from '../shared/volume';
import type {Point3} from '../shared/rocks';
import {canToggle,objectDefinition,objectRegistry} from '../shared/object-registry';
import type {CollisionBox} from '../shared/volume-collision';
import {describeTargetAction,shouldSampleTarget,targetSampleKey} from './interaction-context';
export class DestructionController {
  private terrace?:number;
  private get tool(){return workTool(this.building.selectedStack?.item);}
  private get fillMaterial(){
    const inventory=this.building.network?.inventory;
    return inventory&&backfillMaterial(inventory,this.building.selectedStack?.item);
  }
  right=false;repair=false;active=false;private dismantleAllowed=false;private lastStroke=-Infinity;
  /** Short, screen-locked target prompt refreshed at most ten times per second. */
  targetContext='';private lastTargetSample=-Infinity;private targetSignature='';
  readonly authoritative=new Map<string,SolidRecord>();readonly pending=new Map<string,{request:WorldAction;brush?:ReturnType<typeof actionBrush>;ground?:TerrainStroke}>();
  readonly metrics:{stage:string;milliseconds:number}[]=[];
  private groundWorker?:Worker;
  private groundSignature='';
  private readonly groundResident=new Set<string>();
  private groundAnchor?:[number,number];
  private groundSources=new Map<string,SolidRecord>();
  private groundPreview=new Map<string,PreviewCell>();
  private recentCuts=new Set<string>();
  private predictor?:Worker;private predictions=new Map<string,string>();
  private stopped=false;private abort=new AbortController();private sessionId=crypto.randomUUID();
  private worker?:Worker;private workerBusy=false;private jobId=0;private tasks=new Map<string,SolidRecord>();private current?:{record:SolidRecord;task:'mesh'|'boxes';ground?:SolidRecord[]};private generated=new Map<string,number>();
  private meshes=new Map<string,VolumeMesh[]>();private meshLods=new Map<string,VolumeMesh[][]>();private boxes=new Map<string,CollisionBox[]>();private poses=new Map<string,{from:SolidRecord;to:SolidRecord;time:number}>();
  private worldRevision=-1;private predictionEpoch=new Map<string,number>();private predictionStartedAt=new Map<string,number>();readonly stages=new Map<string,number[]>();
  private workerCache?:{templates:number;bytes:number};
  private generatedVolumes=new Map<string,import('../shared/volume').VolumeState>();
  private terrainBatches=new Map<string,Map<string,SolidRecord>>();
  private terrainBatchReady=new Map<string,{record:SolidRecord;meshes:VolumeMesh[];lods:VolumeMesh[][]}>();
  private deferredGeometry=new Map<string,{record:SolidRecord;meshes:VolumeMesh[];lods:VolumeMesh[][]}>();
  readonly trace:{time:number;stage:string;details:unknown}[]=[];
  private log(stage:string,details:unknown={}){const entry={time:Math.round(performance.now()),stage,details};this.trace.push(entry);if(this.trace.length>160)this.trace.shift();console.info('[destruction] '+stage+' '+JSON.stringify(details));}
  debugReport(){return {right:this.right,repair:this.repair,pointerLocked:document.pointerLockElement===this.camera.canvas,worldConnected:!!this.building.worldIdentity,workerBusy:this.workerBusy,workerJob:this.current&&{id:this.current.record.id,revision:this.current.record.revision,task:this.current.task},queuedGeometry:this.tasks.size,pendingActions:[...this.pending.values()].map(p=>p.request),performance:this.performanceReport(),trace:[...this.trace]};}
  private beginStroke(){this.lastStroke=performance.now();void this.stroke().catch(error=>{this.log('stroke-error',{error:String(error),stack:error?.stack});this.notify('Destruction failed: '+String(error));});}
  constructor(readonly building:BuildingController,readonly camera:PlayerCamera,readonly renderer:IslandRenderer,readonly notify:(message:string)=>void){
    const options={signal:this.abort.signal},stop=()=>{this.terrace=undefined;this.right=false;this.repair=false;this.active=false;};
    camera.canvas.addEventListener('contextmenu',e=>e.preventDefault(),options);
    window.addEventListener('mousedown',e=>{if(e.button!==2)return;this.log('right-down',{pointerLocked:document.pointerLockElement===camera.canvas,target:(e.target as HTMLElement)?.tagName,ready:camera.character.ready,worldConnected:!!building.worldIdentity});if(document.pointerLockElement!==camera.canvas){this.notify('Click the landscape first to capture the mouse');return;}e.preventDefault();this.right=true;this.active=true;this.dismantleAllowed=true;if(performance.now()-this.lastStroke>=swingInterval(this.tool))this.beginStroke();},options);
    window.addEventListener('mouseup',e=>{if(e.button===2){this.terrace=undefined;this.right=false;this.log('right-up');}},options);
    window.addEventListener('keydown',e=>{if(e.code==='KeyR'&&document.pointerLockElement===camera.canvas){e.preventDefault();if(!this.repair)this.lastStroke=-Infinity;this.repair=true;}},options);
    window.addEventListener('keyup',e=>{if(e.code==='KeyR')this.repair=false;},options);
    window.addEventListener('blur',stop,options);document.addEventListener('pointerlockchange',()=>{if(document.pointerLockElement!==camera.canvas)stop();},options);
  }
  private measureWorker(kind:string,v:{queuedAt?:number;startedAt?:number;finishedAt?:number}){
    if(!v.queuedAt||!v.startedAt||!v.finishedAt)return;
    // timeOrigin differs per worker. Record queueing, CPU work and delivery
    // separately, including superseded jobs on very fast connections.
    this.metric(kind+'-queue',Math.max(0,v.startedAt-v.queuedAt));
    this.metric(kind+'-compute',v.finishedAt-v.startedAt);
    this.metric(kind+'-delivery',Math.max(0,performance.timeOrigin+performance.now()-v.finishedAt));
  }
  async initialize(){
    this.groundWorker=new Worker(new URL('./ground.worker.ts',import.meta.url),{type:'module'});
    this.groundWorker.onmessage=e=>{this.measureWorker('ground',e.data);if(!e.data.ready)this.showGroundPreview(e.data);};
    await Promise.all(['oak','birch','palm'].flatMap(kind=>Array.from({length:kind==='palm'?3:6},async(_,i)=>{const key=`${kind}-${i}`;if(treeSolidAssets.has(key))return;const response=await fetch(`/models/${key}-solid.json`);if(!response.ok)throw new Error('Cannot load destructible tree solids');treeSolidAssets.set(key,await response.json());})));
    this.building.network?.seedTimber?.(treeSolidAssets);
    this.predictor=new Worker(new URL('./prediction.worker.ts',import.meta.url),{type:'module'});this.predictor.onmessage=e=>{
      const v=e.data,id=v.record?.id??v.id;
      this.measureWorker('solid',v);
      if(!id||this.predictions.get(id)!==v.signature)return;
      if(v.error){this.predictions.delete(id);this.log('prediction-error',{target:id,error:v.error});return;}
      const start=performance.now();
      if(v.record.prop.kind!=='terrain')this.building.scene.applyRecord(v.record);
      this.renderer.predictSolid(v.record,v.regions,v.meshes);
      this.metric('solid-preview-upload',performance.now()-start);
      this.previewReady(id,[v.record]);
    };
    this.worker=new Worker(new URL('./volume.worker.ts',import.meta.url),{type:'module'});this.worker.onmessage=e=>this.complete(e.data);this.worker.onerror=e=>{this.notify('Solid geometry failed: '+e.message);this.workerBusy=false;this.current=undefined;this.dispatch();};}
  accept(patch:WorldPatch,replace=false){
    if(patch.actionId){
      const stroke=this.pending.get(patch.actionId);
      if(stroke?.ground)this.predictionStartedAt.delete(stroke.request.targetId);
      this.pending.delete(patch.actionId);
    }
    this.worldRevision=Math.max(this.worldRevision,patch.revision);const scene=this.building.scene;
    for(const floor of patch.leveling??[])scene.keepLeveling(floor);for(const id of patch.removedLeveling??[])scene.forgetLeveling(id);for(const o of patch.openings??[])scene.setOpening(o.id,o.kind);for(const id of patch.removedBuilds??[])scene.remove(id,true);
    const changed=new Set<string>(),terrainIds:string[]=[];
    for(const record of patch.solids??[]){
      const old=this.authoritative.get(record.id);
      const sameVolume=!!old&&sameSolidVolume(record,old);
      if(old&&sameSolidSnapshot(record,old))continue;
      if(old&&record.revision<old.revision)continue;
      const next=old&&record.revision===old.revision
        ?{...record,source:old.source,volume:sameVolume?old.volume:record.volume}
        :record;
      const correctedAtSameRevision=!!old&&record.revision===old.revision&&
        (!sameVolume||record.opening!==old.opening||record.removed!==old.removed);
      if(old&&(old.revision!==next.revision||old.volume!==next.volume)){this.terrainBatchReady.delete(record.id);this.deferredGeometry.delete(record.id);}
      if(correctedAtSameRevision){
        this.predictionEpoch.set(record.id,(this.predictionEpoch.get(record.id)??0)+1);
        this.predictions.delete(record.id);
        this.generated.delete(record.id);
        this.generatedVolumes.delete(record.id);
        this.renderer.reconcileDamagedPrediction(record);
      }
      this.authoritative.set(record.id,next);
      changed.add(record.id);
      if(record.prop.kind==='terrain'&&this.resident(next))terrainIds.push(record.id);
      if(old?.pose&&record.pose)this.poses.set(record.id,{from:old,to:record,time:performance.now()});
    }
    if(terrainIds.length&&(!!patch.actionId||terrainIds.some(id=>[...this.terrainBatches.values()].some(batch=>batch.has(id)))))this.queueTerrainBatch(terrainIds);
    this.rebase(changed);
  }
  private queueTerrainBatch(ids:string[]){
    const touched=new Set(ids),merged=new Map<string,SolidRecord>();
    for(const [key,batch]of this.terrainBatches)if([...batch.keys()].some(id=>touched.has(id))){for(const [id,record]of batch)merged.set(id,record);this.terrainBatches.delete(key);}
    for(const id of ids){const record=this.authoritative.get(id);if(record)merged.set(id,record);}
    if(merged.size<2)return;
    const key=ids.slice().sort().join('|')+'@'+this.worldRevision;this.terrainBatches.set(key,merged);this.tryCommitTerrainBatches();
  }
  private hasPending(id:string){return this.groundPreview.has(id)||[...this.pending.values()].some(p=>p.request.targetId===id);}
  private installGeometry(record:SolidRecord,meshes:VolumeMesh[],lods:VolumeMesh[][]){
    this.recentCuts.delete(record.id);
    this.meshes.set(record.id,meshes);this.meshLods.set(record.id,lods);
    this.generated.set(record.id,record.revision);this.generatedVolumes.set(record.id,record.volume);
    if(this.hasPending(record.id)){this.deferredGeometry.set(record.id,{record,meshes,lods});return;}
    this.deferredGeometry.delete(record.id);this.renderer.setDamagedMesh(record,meshes,lods);
  }
  private flushDeferredGeometry(){
    for(const [id,geometry]of this.deferredGeometry){
      const current=this.authoritative.get(id);
      if(this.hasPending(id)||!current||current.revision!==geometry.record.revision||current.volume!==geometry.record.volume)continue;
      this.deferredGeometry.delete(id);this.renderer.setDamagedMesh(current,geometry.meshes,geometry.lods);
    }
  }
  private tryCommitTerrainBatches(){
    for(const [key,batch]of this.terrainBatches){let ready=true;
      for(const [id,target]of batch){const current=this.authoritative.get(id);if(this.hasPending(id)||!current||current.revision!==target.revision||current.volume!==target.volume){ready=false;break;}if(this.generated.get(id)!==target.revision||this.generatedVolumes.get(id)!==target.volume){const staged=this.terrainBatchReady.get(id);if(!staged||staged.record.revision!==target.revision||staged.record.volume!==target.volume){ready=false;break;}}}
      if(!ready)continue;
      for(const [id,target]of batch){const staged=this.terrainBatchReady.get(id);if(staged&&staged.record.revision===target.revision&&staged.record.volume===target.volume){this.installGeometry(target,staged.meshes,staged.lods);this.terrainBatchReady.delete(id);this.predictions.delete(id);}}
      this.terrainBatches.delete(key);
    }
  }
  private pruneTerrainBatchesForEvicted(id:string){
    for(const [key,batch]of this.terrainBatches){
      batch.delete(id);
      if(batch.size>1)continue;
      this.terrainBatches.delete(key);
      for(const [remaining,target]of batch){
        const ready=this.terrainBatchReady.get(remaining);
        if(!ready||ready.record.revision!==target.revision||ready.record.volume!==target.volume)continue;
        this.installGeometry(target,ready.meshes,ready.lods);
        this.terrainBatchReady.delete(remaining);
      }
    }
  }
  /** Reconstruct pending strokes from the most recent authoritative cells.
   * Only the local raycast scene and GPU draws are speculative. The movement
   * worker remains on confirmed collisions until the matching commit. */
  private rebaseGround(){
    const scene=this.building.scene;
    const pending=[...this.pending.values()].filter(p=>p.ground);
    if(!pending.length){
      this.groundSignature='';
      this.clearGroundPreview();
      return;
    }
    const cells=new Map<string,SolidRecord>();
    const strokes=pending.map(p=>p.ground!);
    for(const stroke of strokes)for(const r of groundInputs(stroke,p=>{
      const id=terrainId(p);
      return this.authoritative.get(id)??this.groundSources.get(id)??cells.get(id)??scene.terrainRecord(p);
    }))cells.set(r.id,r);
    const signature=pending.map(p=>p.request.requestId).join(',')+'@'+
      [...cells.values()].map(r=>r.id+'/'+r.revision+'/'+(this.predictionEpoch.get(r.id)??0)).join(',');
    if(signature===this.groundSignature)return;
    this.groundSignature=signature;
    this.groundSources=cells;
    this.groundWorker?.postMessage({queuedAt:performance.timeOrigin+performance.now(),signature,cells:[...cells.values()],strokes});
  }
  private clearGroundPreview(){
    const scene=this.building.scene;
    for(const [id,preview]of this.groundPreview){
      const base=this.authoritative.get(id);
      if(!base){
        if(scene.edits.get(id)===preview.record){
          scene.edits.delete(id);
          scene.revision++;scene.miningRevision++;scene.terrainRevision++;
        }
        this.renderer.removeDamagedMesh(id);
        continue;
      }
      if(scene.edits.get(id)!==base)scene.applyRecord(base);
      if(base.revision===preview.record.revision&&sameSolidVolume(base,preview.record)){
        // Matching authority can keep the worker's exact mesh and GPU buffers.
        this.generated.set(id,base.revision);this.generatedVolumes.set(id,base.volume);
        this.meshes.set(id,preview.meshes);this.meshLods.set(id,[]);
        this.tasks.delete(id);this.terrainBatchReady.delete(id);this.deferredGeometry.delete(id);
        this.keepRecentCut(id);
      }else if(this.meshes.has(id)){
        this.renderer.setDamagedMesh(base,this.meshes.get(id)!);
      }else this.renderer.removeDamagedMesh(id);
    }
    this.groundPreview.clear();
    if(!this.groundSignature)this.groundSources.clear();
  }
  // A local preview is already visible. Keep recently used cells detailed
  // while the player works. Age older meshes into the normal background
  // queue without removing the current buffers until their replacements land.
  private keepRecentCut(id:string){
    this.recentCuts.delete(id);this.recentCuts.add(id);
    while(this.recentCuts.size>32){
      const key=this.recentCuts.values().next().value!;
      this.recentCuts.delete(key);
      const old=this.authoritative.get(key);
      if(!old||old.removed||!this.groundResident.has(key)||this.generatedVolumes.get(key)!==old.volume)continue;
      this.generated.delete(key);
      this.generatedVolumes.delete(key);
      this.tasks.set(key,old);
    }
  }
  private showGroundPreview(result:{signature:string;cells:PreviewCell[];error?:string}){
    if(this.stopped||result.signature!==this.groundSignature)return;
    if(result.error){this.log('ground-preview-error',{error:result.error});return;}
    const start=performance.now();
    this.clearGroundPreview();
    for(const cell of result.cells){
      const r=cell.record;
      this.groundPreview.set(r.id,cell);
      this.building.scene.applyRecord(r);
      this.renderer.setDamagedMesh(r,cell.meshes);
    }
    this.metric('ground-preview-stage',performance.now()-start);
    const records=result.cells.map(c=>c.record);
    if(records.length)for(const p of this.pending.values())if(p.ground)this.previewReady(p.request.targetId,records);
  }
  private previewReady(id:string,records:SolidRecord[]){
    const at=this.predictionStartedAt.get(id);
    if(at===undefined)return;
    this.predictionStartedAt.delete(id);
    this.metric('input-to-preview-ready',performance.now()-at);
    // Staging meshes and submitting the first frame with that exact change
    // are distinct. A correction can supersede a preview before any draw.
    this.renderer.observeEditSubmission(records,(submitted,now)=>{
      if(!this.stopped)this.metric(submitted?'input-to-preview-submit':'preview-superseded',now-at);
    });
  }
  /** Prefetch meshes ahead of the renderer's 144 m band. Far cells retain
   * their compact authoritative samples for rebasing and ray queries. */
  private resident(record:SolidRecord){
    if(!record.volume.soil)return true;
    const p=this.camera.position,{x,z}=record.prop;
    const distance=(x+.5-p[0])**2+(z+.5-p[2])**2;
    const had=this.groundResident.has(record.id);
    if(!record.removed&&distance<=(groundView+(had?64:36))**2){
      this.groundResident.add(record.id);
      return true;
    }
    if(had){
      this.groundResident.delete(record.id);
      this.releaseGeometry(record.id);
      this.pruneTerrainBatchesForEvicted(record.id);
    }
    return false;
  }
  private releaseGeometry(id:string){
    this.recentCuts.delete(id);
    this.tasks.delete(id);this.terrainBatchReady.delete(id);this.deferredGeometry.delete(id);
    this.generated.delete(id);this.generatedVolumes.delete(id);
    this.meshes.delete(id);this.meshLods.delete(id);
    this.renderer.removeDamagedMesh(id);
  }
  private refreshGroundWindow(){
    const [x,,z]=this.camera.position,anchor=this.groundAnchor;
    if(anchor&&(x-anchor[0])**2+(z-anchor[1])**2<12**2)return;
    this.groundAnchor=[x,z];
    const arriving=new Set<string>();
    for(const [id,r]of this.authoritative)if(r.volume.soil){
      const visible=this.groundResident.has(id);
      if(this.resident(r)&&!visible)arriving.add(id);
    }
    if(arriving.size)this.rebase(arriving);
  }
  private rebase(changed=new Set<string>()){
    const scene=this.building.scene;
    // A response for one player must not revisit every historical cut in the
    // region or overwrite interpolation on unrelated moving objects.
    for(const id of this.predictions.keys())changed.add(id);
    for(const p of this.pending.values())changed.add(p.request.targetId);
    this.rebaseGround();
    for(const id of changed){
      const record=this.authoritative.get(id);
      if(record&&!this.groundPreview.has(id)&&scene.edits.get(id)!==record)scene.applyRecord(record);
    }
    const grouped=new Map<string,typeof this.pending extends Map<any,infer V>?V[]:never>();for(const p of this.pending.values()){if(p.ground)continue;const a=grouped.get(p.request.targetId)??[];a.push(p);grouped.set(p.request.targetId,a);}
    for(const [id,strokes]of grouped){const r=this.authoritative.get(id);if(!r||r.volume.soil)continue;
      const signature=r.revision+'/'+(this.predictionEpoch.get(id)??0)+'/'+strokes.map(p=>p.request.requestId).join(',');if(this.predictions.get(id)===signature)continue;this.predictions.set(id,signature);const regions=mergeVolumeRegions([...volumeBrickRegions(r.volume),...strokes.filter(p=>p.brush).map(p=>brushRegion(p.brush!))]);
      this.renderer.predictSolid(r,regions,[],true);
      this.predictor?.postMessage({queuedAt:performance.timeOrigin+performance.now(),record:r,strokes:strokes.map(p=>({action:p.request.action,brush:p.brush})),regions,signature});
    }
    for(const id of this.predictions.keys())if(!grouped.has(id)){this.predictions.delete(id);this.predictionStartedAt.delete(id);}
    this.flushDeferredGeometry();this.tryCommitTerrainBatches();
    for(const id of changed){
      const r=this.authoritative.get(id);
      if(!r)continue;
      if(!grouped.has(id))this.renderer.reconcileDamagedPrediction(r);
      if(r.removed){this.releaseGeometry(id);continue;}
      if(r.volume.soil&&!this.groundResident.has(id))continue;
      const staged=this.terrainBatchReady.get(id);
      if(staged?.record.revision===r.revision&&staged.record.volume===r.volume)continue;
      const active=this.current;
      if(active){
        const running=active.ground?.find(cell=>cell.id===id)??active.record;
        if(running.id===id&&running.volume===r.volume&&running.revision===r.revision)continue;
      }
      if(needsSolidGeometry(r,this.generated.get(id),this.generatedVolumes.get(id)))this.tasks.set(id,r);
    }
    this.dispatch();
  }
  private dispatch(){
    if(this.workerBusy||!this.worker||!this.tasks.size||this.stopped)return;
    const p=this.camera.position,priority=new Set([...this.pending.values()].map(a=>a.request.targetId));
    let first:SolidRecord|undefined,best=Infinity;
    // Keep a small, distance-ordered prefix. Re-assess priority after each
    // batch so rebuilding a large village never starves a fresh local hit.
    const nearest:{record:SolidRecord;score:number}[]=[];
    for(const record of this.tasks.values()){
      const loc=record.pose?.position;
      const score=priority.has(record.id)?-1:((loc?.[0]??record.prop.x)-p[0])**2+((loc?.[2]??record.prop.z)-p[2])**2;
      if(score<best){first=record;best=score;}
      if(!record.volume.soil||(nearest.length===6&&score>=nearest[5].score))continue;
      let i=nearest.length;
      while(i>0&&nearest[i-1].score>score)i--;
      nearest.splice(i,0,{record,score});
      if(nearest.length>6)nearest.pop();
    }
    if(!first)return;
    const record=first,target=record.id;
    if(record.volume.soil){
      const ground=nearest.map(n=>n.record);
      for(const r of ground)this.tasks.delete(r.id);
      this.current={record,task:'mesh',ground};this.workerBusy=true;
      const job:GroundMeshJob={id:++this.jobId,task:'ground',cells:ground.map(r=>({source:r.source,state:r.volume}))};
      this.worker.postMessage(job);
      return;
    }
    this.tasks.delete(target);
    const task=toolMode(record.prop,'hatchet')==='whole'?'boxes':'mesh';
    this.current={record,task};this.workerBusy=true;
    this.log('geometry-queued',{target,revision:record.revision,task,bricks:Object.keys(record.volume.bricks).length});
    const localized=carvedSurface(record);
    this.worker.postMessage({id:++this.jobId,task,source:record.source,state:record.volume,localized,
      lods:!localized&&Math.hypot(record.prop.x-p[0],record.prop.z-p[2])>64});
  }
  private complete(value:any){
    if(value.cache)this.workerCache=value.cache;
    const job=this.current;
    if(!job||this.stopped||value.id!==undefined&&value.id!==this.jobId)return;
    try{
      this.log('geometry-complete',{target:job.record.id,revision:job.record.revision,task:job.task,
        count:job.ground?.length,milliseconds:value.milliseconds,error:value.error});
      this.metric(job.ground?'ground-batch':job.task,value.milliseconds??0);
      if(value.error){
        console.error(value.stack??value.error);
        this.notify('Solid geometry: '+value.error);
        return;
      }
      if(job.ground){
        for(const [index,record] of job.ground.entries())this.finishGeometry(record,'mesh',value.results[index],[]);
      }else this.finishGeometry(job.record,job.task,value.result,value.lods??[]);
      this.tryCommitTerrainBatches();
    }finally{
      this.workerBusy=false;this.current=undefined;this.dispatch();
    }
  }
  private finishGeometry(record:SolidRecord,task:'mesh'|'boxes',result:VolumeMesh[]|CollisionBox[],lods:VolumeMesh[][]){
    const id=record.id,current=this.authoritative.get(id)??this.building.scene.edits.get(id);
    if(!current||current.removed||current.revision<record.revision||current.volume.soil&&!this.groundResident.has(id))return;
    if(!needsSolidGeometry(current,this.generated.get(id),this.generatedVolumes.get(id)))return;
    if(current.revision!==record.revision||current.volume!==record.volume){
      this.tasks.set(id,current);
      return;
    }
    if(task==='mesh'){
      const meshes=result as VolumeMesh[];
      if(current.prop.kind==='terrain'&&[...this.terrainBatches.values()].some(group=>group.has(id))){
        this.terrainBatchReady.set(id,{record:current,meshes,lods});
      }else this.installGeometry(current,meshes,lods);
      return;
    }
    const boxes=result as CollisionBox[];
    this.boxes.set(id,boxes);this.building.scene.setDamageCollision(current,boxes);
    this.generated.set(id,current.revision);this.generatedVolumes.set(id,current.volume);
  }
  private metric(stage:string,milliseconds:number){const values=this.stages.get(stage)??[];values.push(milliseconds);if(values.length>300)values.shift();this.stages.set(stage,values);this.metrics.push({stage,milliseconds});if(this.metrics.length>300)this.metrics.shift();}
  private updateTargetContext(now:number){
    const pointerLocked=document.pointerLockElement===this.camera.canvas;
    if(!this.camera.character.ready||this.building.menuOpen||!pointerLocked){this.targetContext='';this.targetSignature='';return;}
    if(now-this.lastTargetSample<100)return;
    const eye=this.camera.position,effects=this.camera.character.effects,signature=this.tool+'/'+this.fillMaterial+'/'+targetSampleKey({position:eye,yaw:this.camera.yaw,pitch:this.camera.pitch,sceneRevision:this.building.scene.revision,repair:this.repair,rightArmUsable:effects.rightArmUsable,canBuild:effects.canBuild,ready:this.camera.character.ready,menuOpen:this.building.menuOpen,pointerLocked,worldIdentity:this.building.worldIdentity,connectionState:this.building.connectionState});
    if(!shouldSampleTarget(now,this.lastTargetSample,signature,this.targetSignature))return;
    this.targetSignature=signature;this.lastTargetSample=now;
    const hit=this.building.scene.raycast([...eye]as Point3,this.camera.forward,DESTRUCTION.reach,this.repair,true),solid=hit?.solid;
    if(!solid){this.targetContext=this.building.connectionState!=='Connected'?this.building.connectionState==='Connecting'?'Waiting for the world':'Reconnecting':this.repair?'No repair target within 4 m':'';return;}
    const rule=destructionRule(solid.prop),name=solid.object?objectDefinition(solid.object.definitionId).label:objectRegistry.get(solid.prop.kind)?.label??(solid.prop.kind==='terrain'?'Ground':solid.prop.kind==='rock'?'Rock':solid.prop.kind==='windfall'?windfalls[solid.prop.variant].label:isForestSpecies(solid.prop.kind)?treeSpecies[solid.prop.kind].label:solid.prop.kind==='palm'?'Coconut palm':solid.prop.kind==='birch'?'Birch':solid.prop.kind==='oak'?'Oak':'Solid');
    const toggle=solid.object&&canToggle(objectDefinition(solid.object.definitionId));
    if(solid.object&&!this.repair&&isSeat(solid.object.definitionId)){
      const mode=solid.object.definitionId==='bed'?'F rest':solid.object.definitionId==='bench'?'F sit on this side':'F sit';
      this.targetContext=name+' · '+(hit!.distance>3?'Move within 3 m':mode)+' · Right-click '+(this.tool==='hands'?'dismantle':'cut');
      return;
    }
    if(solid.object?.definitionId==='crafting-desk'&&!this.repair&&!usableSurface(this.building.scene,solid.object)){
      this.targetContext='Damaged worktop · Hold R to repair';return;
    }
    if(solid.prop.kind==='sea-chest'&&!this.repair){
      const count=solid.object?.storage?.slots.filter(Boolean).length??0;
      this.targetContext='Chest · '+count+'/12 stacks · '+(hit!.distance>3?'Move within 3 m':'E open')+
        (count?' · Empty before cutting':' · Right-click '+(this.tool==='hands'?'dismantle':'cut'));
      return;
    }
    if(solid.prop.kind==='ladder'&&!solid.record&&!this.repair){
      this.targetContext='Ladder · Hold Space up · Shift + Space down';
      return;
    }
    if(solid.prop.kind==='terrain'&&effects.rightArmUsable&&this.building.connectionState==='Connected'){
      const field=solid.record?.source.primitives[0],p=solid.prop;
      const layer=field?.type==='heightfield'?groundLayer(field,hit!.point[0]-p.x,hit!.point[1]-p.y,hit!.point[2]-p.z).name:'Ground';
      const verb=this.tool==='hands'?'Scrape':toolSpecs[this.tool].verb;
      const fill=this.fillMaterial;
      this.targetContext=this.repair?(fill?'Backfill · 1 '+fill:'Gather dirt or sand to backfill'):
        layer+' · Right-click '+verb.toLowerCase()+(fill?' · R backfill':'');
      return;
    }
    this.targetContext=describeTargetAction({name,kind:solid.prop.kind==='terrain'?'terrain':solid.prop.kind==='rock'?'rock':isTree(solid.prop)?'tree':'solid',mode:toolMode(solid.prop,this.tool),repairable:!!solid.object&&!!rule?.repairable,desk:solid.prop.kind==='crafting-desk'||solid.object?.definitionId==='crafting-desk',lamp:solid.prop.kind==='lantern',doorOpen:toggle?!!solid.object?.state?.open:undefined,interactionOutOfReach:hit!.distance>3&&(solid.object?.definitionId==='crafting-desk'||toggle)},{repair:this.repair,rightArmUsable:effects.rightArmUsable,canBuild:effects.canBuild,worldIdentity:this.building.worldIdentity,connectionState:this.building.connectionState});
    if(!this.repair&&solid.object&&solid.record?.revision&&rule?.repairable)this.targetContext+=' · Hold R repair';
  }
  update(){
    this.refreshGroundWindow();
    if(this.camera.rest){this.right=false;this.repair=false;}
    if(this.renderer.work)this.renderer.work.tool=this.camera.rest||this.building.menuOpen||!this.camera.character.effects.rightArmUsable?'hands':this.tool;
    const now=performance.now();this.active=this.right||this.repair;this.updateTargetContext(now);
    for(const [id,entry]of this.poses){const t=Math.min(1,(now-entry.time)/100),from=entry.from.pose!,to=entry.to.pose!,a=from.rotation,b=[...to.rotation];if(a.reduce((s,n,i)=>s+n*b[i],0)<0)for(let i=0;i<4;i++)b[i]*=-1;const q=a.map((n,i)=>n+(b[i]-n)*t),length=Math.hypot(...q)||1,record={...entry.to,pose:{position:from.position.map((n,i)=>n+(to.position[i]-n)*t)as Point3,rotation:q.map(n=>n/length)as [number,number,number,number]}};this.building.scene.edits.set(id,record);if(this.boxes.has(id)&&t>=1&&(this.building.definitionId||!entry.from.fall?.settled&&record.fall?.settled))this.building.scene.setDamageCollision(record,this.boxes.get(id)!);this.renderer.updateDamagedPose(record);if(t>=1)this.poses.delete(id);}
    if(!this.active||document.pointerLockElement!==this.camera.canvas||now-this.lastStroke<(this.repair?DESTRUCTION.intervalMs:swingInterval(this.tool)))return;this.beginStroke();
  }
  async stroke(){if(this.camera.rest)return;if(this.camera.character.effects&&!this.camera.character.effects.rightArmUsable){this.notify('Your injuries prevent using your right hand');return;}const inputStart=performance.now(),scene=this.building.scene,eye=[...this.camera.position]as Point3,direction=this.camera.forward,hit=scene.raycast(eye,direction,DESTRUCTION.reach,this.repair,true);if(!hit?.solid){this.log('no-target',{eye,direction,reach:DESTRUCTION.reach,hit:hit&&{point:hit.point,distance:hit.distance,kind:'terrain'}});this.notify('Aim at ground, solid wood, rock, or a build within 4 m');return;}this.metric('input-target',performance.now()-inputStart);const solid=hit.solid,rule=destructionRule(solid.prop);this.log('target',{id:solid.id,kind:solid.prop.kind,distance:hit.distance,point:hit.point,revision:scene.edits.get(solid.id)?.revision??0,rule});if(!rule){this.log('not-destructible',{kind:solid.prop.kind});return;}const fill=this.repair&&solid.prop.kind==='terrain';
    if(hasCargo(solid.object)){this.notify('Empty this chest first');return;}
    if(fill&&!this.fillMaterial){this.notify('Gather dirt or sand to backfill');return;}
    if(this.repair&&!fill&&(!solid.object||!rule.repairable)){this.notify('Aim at a damaged build or a hole');return;}
    const whole=!this.repair&&toolMode(solid.prop,this.tool)==='whole';if(whole&&!this.repair&&!this.dismantleAllowed)return;if(whole&&!this.repair)this.dismantleAllowed=false;if(!this.building.worldIdentity){this.log('server-not-ready');this.notify('Waiting for the world server');return;}
    let record=scene.edits.get(solid.id)??solid.record??recordFor(solid.id,solid.prop,scene.rocks,solid.object);if(record.prop.kind!=='terrain'&&!this.authoritative.has(record.id))this.authoritative.set(record.id,record);
    const tool=this.tool;
    this.terrace=tool==='hoe'&&!this.repair&&solid.prop.kind==='terrain'?terracePlane(hit.point[1],this.terrace):undefined;
    const request:WorldAction={slot:this.building.selected,tool,plane:this.terrace,action:fill?'fill':this.repair?'repair':whole?'dismantle':'cut',requestId:crypto.randomUUID(),sessionId:this.sessionId,worldKey:this.building.worldIdentity,targetId:solid.id,targetRevision:(this.authoritative.get(record.id)?.revision??record.revision)+[...this.pending.values()].filter(p=>p.request.targetId===record.id).length,eye,direction,feet:[...this.camera.character.feet]as Point3};
    const brush=whole?undefined:actionBrush(record,hit.point,direction,this.repair,brushSeed(request.requestId),tool,this.terrace);if(record.opening&&!scene.edits.has(record.id)){const volume=new SparseVolume(record.source,record.volume);volume.edit(openingBrush(record,record.opening));record={...record,volume:volume.state};this.authoritative.set(record.id,record);}
    const material=resourceYield(record.prop,record.source,hit.point)?.item??(record.prop.kind.includes('stone')?'stone':'wood');
    this.renderer.work?.strike(hit.point,direction,fill?this.fillMaterial!:material,brushSeed(request.requestId),this.repair);
    document.querySelector('.reticle')?.animate([{borderColor:this.repair?'#b9f3ce':'#ffda9b',transform:'scale(2)'},{borderColor:'#ffffffba',transform:'scale(1)'}],{duration:180});this.pending.set(request.requestId,{request,brush,ground:brush&&record.prop.kind==='terrain'?terrainStroke(brush,hit.point,fill):undefined});if(!this.predictionStartedAt.has(record.id))this.predictionStartedAt.set(record.id,inputStart);this.rebase();this.metric('input-to-prediction-queued',performance.now()-inputStart);const start=performance.now();
    void(async()=>{try{

      this.log('action-sent',{action:request.action,requestId:request.requestId,target:request.targetId,revision:request.targetRevision});const result=await this.building.network!.command('action',request) as ActionResult;this.log('action-response',{requestId:request.requestId,result:result.ok?'confirmed':result.code,error:result.ok?undefined:result.error,milliseconds:Math.round(performance.now()-start)});
      if(result.ok){this.pending.delete(request.requestId);this.accept(result.patch);}else{this.pending.delete(request.requestId);this.rebase();if(result.code!=='cadence'&&result.code!=='revision')this.notify(result.error);void this.building.sync();}
    }catch(error){this.log('action-network-error',{requestId:request.requestId,error:String(error)});this.pending.delete(request.requestId);this.rebase();if(!this.stopped)this.notify('Confirmation lost; refreshing world state');}finally{
      if(![...this.pending.values()].some(p=>p.request.targetId===record.id))this.predictionStartedAt.delete(record.id);
      this.metric('confirmation',performance.now()-start);
    }})();
  }
  acceptCollisions(collisions:{id:string;revision:number;boxes:CollisionBox[]}[]){for(const c of collisions){const r=this.authoritative.get(c.id);if(r&&!r.volume.soil&&!r.removed&&r.revision===c.revision){this.boxes.set(c.id,c.boxes);this.building.scene.setDamageCollision(r,c.boxes);}}}
  acceptMotion(message:any){for(const state of message.states){const old=this.authoritative.get(state.id);if(!old||old.removed||old.revision!==state.revision)continue;const to={...old,pose:state.pose,fall:state.fall};this.authoritative.set(state.id,to);const from=this.building.scene.edits.get(state.id)??old;if(from.pose&&to.pose)this.poses.set(state.id,{from,to,time:performance.now()});else{this.building.scene.edits.set(state.id,to);this.renderer.updateDamagedPose(to);}}}
  evict(wanted:Set<string>,fields?:Set<string>){
    for(const id of this.building.scene.openings.keys())if(!this.building.scene.placed.get(id)&&!this.authoritative.has(id))this.building.scene.openings.delete(id);
    for(const [id,floor]of this.building.scene.leveling)if(!wanted.has(`${Math.floor(floor.position[0]/512)}:${Math.floor(floor.position[2]/512)}`))this.building.scene.forgetLeveling(id);
    const keep=new Set([...this.pending.values()].map(p=>p.request.targetId));
    for(const [id,r]of this.authoritative){
      const nearby=fields&&r.volume.soil?fields.has(groundTile(r.prop.x,r.prop.z)):solidCells(r).some(k=>wanted.has(k));
      if(nearby||keep.has(id))continue;
      this.recentCuts.delete(id);this.groundResident.delete(id);this.authoritative.delete(id);this.building.scene.edits.delete(id);this.building.scene.damageCollision.delete(id);this.generated.delete(id);this.generatedVolumes.delete(id);this.meshes.delete(id);this.meshLods.delete(id);this.boxes.delete(id);this.tasks.delete(id);this.terrainBatchReady.delete(id);this.deferredGeometry.delete(id);this.predictions.delete(id);this.predictionEpoch.delete(id);this.predictionStartedAt.delete(id);this.poses.delete(id);this.renderer.removeDamagedMesh(id);this.building.scene.editedCollisionReady.delete(id);
      this.pruneTerrainBatchesForEvicted(id);
    }
    this.tryCommitTerrainBatches();
  }
  performanceReport(){return {stages:Object.fromEntries([...this.stages].map(([stage,values])=>{const v=[...values].sort((a,b)=>a-b);return [stage,{samples:v.length,meanMs:v.reduce((n,t)=>n+t,0)/v.length,p95Ms:v[Math.max(0,Math.ceil(v.length*.95)-1)]}];})),network:this.building.network?.metrics,workerCache:this.workerCache,residentGeometryBytes:[...[...this.meshes.values()].flat(),...[...this.meshLods.values()].flat(2)].reduce((n,m)=>n+m.vertices.byteLength+m.indices.byteLength,0),residentSolids:this.authoritative.size,pending:this.pending.size};}
  dispose(){this.stopped=true;this.abort.abort();this.worker?.terminate();this.predictor?.terminate();this.groundWorker?.terminate();this.groundPreview.clear();this.recentCuts.clear();this.groundResident.clear();this.groundSources.clear();this.pending.clear();this.tasks.clear();this.meshes.clear();this.meshLods.clear();this.boxes.clear();this.generatedVolumes.clear();this.terrainBatchReady.clear();this.terrainBatches.clear();this.deferredGeometry.clear();this.predictionStartedAt.clear();}
}
