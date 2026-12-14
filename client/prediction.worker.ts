import {isTimber,timberRegions} from '../shared/timber';
import {SparseVolume,meshVolumeRegion,mergeVolumeRegions,brushRegion,solidSource} from '../shared/volume';
import type {VolumeRegion,EditBrush} from '../shared/volume';
import {shadeTerrainMeshes} from '../shared/terrain-volume';
import {carvedSurface,type SolidRecord,type WorldAction} from '../shared/destruction';

interface Job {
  record:SolidRecord;
  strokes:{action:WorldAction['action'];brush?:EditBrush}[];
  regions?:VolumeRegion[];
  /** A complete confirmed skin at this revision can be borrowed for a patch. */
  baseRevision?:number;
  signature:string;
  queuedAt?:number;
}
function preview(job:Job){
  const {record,strokes,regions:requestedRegions,signature}=job;
  let next=record;
  const incremental=job.baseRevision===record.revision&&strokes.every(s=>s.action==='cut'&&s.brush)&&
    !record.volume.mask&&!record.volume.clips?.length&&(isTimber(record.source)||carvedSurface(record));
  const dirty:VolumeRegion[]|undefined=incremental?[]:undefined;
  const start=performance.now();
  for(const s of strokes){
    if(s.action==='dismantle')next={...next,removed:true,revision:next.revision+1};
    else if(s.brush){
      const v=new SparseVolume(next.source,next.volume,true);
      v.edit(s.brush,s.action==='repair',undefined,dirty);
      next={...next,volume:v.state,revision:next.revision+1};
    }
  }
  const edited=performance.now(),wood=isTimber(next.source);
  const regions=dirty?mergeVolumeRegions(dirty):wood||carvedSurface(next)?timberRegions(next.source,next.volume):
    requestedRegions??mergeVolumeRegions(strokes.flatMap(s=>s.brush?[brushRegion(s.brush)]:[]));
  // Broad cuts in trunks and thick uninterrupted slabs can display a
  // 50 mm draft on the same integer lattice until the fine mesh arrives.
  // The field stays full resolution. Thin legs and joinery always use it.
  const only=next.source.primitives.length===1?next.source.primitives[0]:undefined;
  const thick=only?.type==='box'&&Math.min(...only.half)>=.09;
  const stride=!incremental&&(wood||thick)&&strokes.every(s=>s.action==='cut'&&(s.brush?.radius??0)>.155)?2:1;
  let meshes=next.removed?[]:regions.flatMap(r=>meshVolumeRegion(next.source,next.volume,r,undefined,stride));
  if(next.prop.kind==='terrain')meshes=shadeTerrainMeshes(next.source,meshes);
  const end=performance.now();
  return {record:next,regions,meshes,signature,baseRevision:incremental?record.revision:undefined,editMs:edited-start,meshMs:end-edited,
    queuedAt:job.queuedAt,startedAt:performance.timeOrigin+start,finishedAt:performance.timeOrigin+end};
}

// Coalesce superseded predictions without an extra timer on an idle worker.
const pending=new Map<string,Job>();
const pump=new MessageChannel();
let scheduled=false;
function run(){
  const job=pending.values().next().value;
  if(!job){scheduled=false;return;}
  pending.delete(job.record.id);
  try{
    const reply=preview(job);
    self.postMessage(reply,{transfer:reply.meshes.flatMap(m=>[m.vertices.buffer,m.indices.buffer])});
  }catch(error){self.postMessage({id:job.record.id,signature:job.signature,error:String(error)});}
  pump.port2.postMessage(null);
}
pump.port1.onmessage=run;
self.onmessage=(e:MessageEvent<Job>)=>{
  pending.set(e.data.record.id,e.data);
  if(!scheduled){scheduled=true;run();}
};

// Exercise the worker during world loading. This disposes of a synthetic
// cut locally and never reads inventory or sends anything to the server.
const wood=solidSource([
  {type:'capsule',a:[0,0,0],b:[0,3,0],r0:.33,r1:.25,material:'oak-bark'},
  {type:'capsule',a:[0,.8,0],b:[.75,-.1,.2],r0:.14,r1:.08,material:'oak-bark'},
]);
const plank=solidSource([{type:'box',center:[0,1.25,0],half:[1.5,1.25,.11],material:'wall-wood'}]);
function practice(source:SolidRecord['source'],brush:EditBrush){
  const record:SolidRecord={source,id:'warm',revision:0,volume:{version:1,bricks:{}},
    prop:{kind:source===wood?'oak':'wall-wood',x:0,y:0,z:0,rotation:0,scale:1,variant:0}};
  if(source===plank)record.object={id:'warm',definitionId:'wall-wood',position:[0,0,0],normal:[0,1,0],
    rotation:0,variant:0,support:{kind:'terrain'}};
  // Match postMessage arrays, including their element kinds and property order.
  preview(structuredClone({record,signature:'warm',strokes:[{action:'cut',brush}]}));
}
practice(wood,{center:[0,.42,.31],axis:[0,0,-1],radius:.215,depth:.235,profile:'wedge',seed:1,edge:[1,0,0]});
for(let i=0;i<4;i++){
  const seed=3000000001+i;
  practice(plank,{center:[i*.054-.089,1.217,.11],axis:[0,-.28,-.96],seed,radius:.18,depth:.115,profile:'fracture'});
}
self.postMessage({ready:true});
