import {isTimber,timberRegions} from '../shared/timber';
import {SparseVolume,meshVolumeRegion,mergeVolumeRegions,brushRegion,solidSource} from '../shared/volume';
import type {VolumeRegion,EditBrush} from '../shared/volume';
import {shadeTerrainMeshes} from '../shared/terrain-volume';
import {carvedSurface,type SolidRecord,type WorldAction} from '../shared/destruction';

interface Job {
  record:SolidRecord;
  strokes:{action:WorldAction['action'];brush?:EditBrush}[];
  regions?:VolumeRegion[];
  signature:string;
  queuedAt?:number;
}
const pending=new Map<string,Job>();
let scheduled=false;
self.onmessage=(e:MessageEvent<Job>)=>{
  pending.set(e.data.record.id,e.data);
  if(!scheduled){scheduled=true;setTimeout(run,0);}
};
function run(){
  scheduled=false;
  const job=pending.values().next().value;
  if(!job)return;
  pending.delete(job.record.id);
  const {record,strokes,regions:requestedRegions,signature}=job;
  try{
    let next=record;
    const start=performance.now();
    for(const s of strokes){
      if(s.action==='dismantle')next={...next,removed:true,revision:next.revision+1};
      else if(s.brush){
        const v=new SparseVolume(next.source,next.volume,true);
        v.edit(s.brush,s.action==='repair');
        next={...next,volume:v.state,revision:next.revision+1};
      }
    }
    const edited=performance.now(),wood=isTimber(next.source);
    const regions=wood||carvedSurface(next)?timberRegions(next.source,next.volume):
      requestedRegions??mergeVolumeRegions(strokes.flatMap(s=>s.brush?[brushRegion(s.brush)]:[]));
    // A broad axe strike can display a 50 mm draft until the fine contour
    // arrives. Sampling is on the same integer lattice. Never downsample the
    // actual edited field, or a narrow cut through a twig or furniture leg.
    const stride=wood&&strokes.every(s=>(s.brush?.radius??0)>.155)?2:1;
    let meshes=next.removed?[]:regions.flatMap(r=>meshVolumeRegion(next.source,next.volume,r,undefined,stride));
    if(next.prop.kind==='terrain')meshes=shadeTerrainMeshes(next.source,meshes);
    const end=performance.now();
    self.postMessage({record:next,regions,meshes,signature,editMs:edited-start,meshMs:end-edited,
      queuedAt:job.queuedAt,startedAt:performance.timeOrigin+start,finishedAt:performance.timeOrigin+end},
      {transfer:meshes.flatMap(m=>[m.vertices.buffer,m.indices.buffer])});
  }catch(error){self.postMessage({id:record.id,signature,error:String(error)});}
  if(pending.size){scheduled=true;setTimeout(run,0);}
}

// Exercise the worker during world loading. This disposes of a synthetic
// cut locally and never reads inventory or sends anything to the server.
const wood=solidSource([
  {type:'capsule',a:[0,0,0],b:[0,3,0],r0:.33,r1:.25,material:'oak-bark'},
  {type:'capsule',a:[0,.8,0],b:[.75,-.1,.2],r0:.14,r1:.08,material:'oak-bark'},
]);
const draft=new SparseVolume(wood,undefined,true);
draft.edit({axis:[0,0,-1],center:[0,.42,.31],radius:.215,depth:.235,profile:'wedge',seed:1,edge:[1,0,0]});
for(const r of timberRegions(wood,draft.state))meshVolumeRegion(wood,draft.state,r,undefined,2);
self.postMessage({ready:true});
