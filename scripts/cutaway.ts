import {discardChips} from '../shared/chips';
import {solidComponents} from '../shared/solid-components';
import type {BuildScene} from '../shared/build-scene';
import type {IslandRenderer} from '../client/renderer';
import {actionBrush,recordFor,sameSolidVolume,worldPoint} from '../shared/destruction';
import {buildProp,type BuildObject} from '../shared/object-registry';
import {initializeMeshRefinement,mergeVolumeMeshes,refineVolumeMeshes} from '../shared/mesh-refinement';
import {SparseVolume,meshVolumeRegion} from '../shared/volume';
import {timberRegions} from '../shared/timber';
import type {Point3} from '../shared/rocks';

export function axeOpening(wall:BuildObject){
  const record=recordFor(wall.id,buildProp(wall),[],wall);
  const v=new SparseVolume(record.source,record.volume,true);
  const aim:Point3=[0,0,-1];
  const swing=(x:number,y:number)=>{
    const hit=v.ray([x,y,.6],aim,1.2);
    return hit&&actionBrush(record,worldPoint(record,hit.point),aim,false,73123241+record.revision,'axe');
  };
  for(let pass=0;pass<4;pass++)for(let j=-4;j<=4;j++)for(let i=-3;i<=3;i++){
    if(i*i+j*j*.64>11.2)continue;
    const brush=swing(i*.212+.035*Math.sin(j),1.53+j*.093);
    if(brush&&v.edit(brush))record.revision++;
  }
  if(v.ray([0,1.53,.6],aim,1.2))throw Error('Wall has no opening');
  record.volume=v.state;
  const brush=swing(.93,1.367);
  if(!brush)throw Error('No surface for final axe strike');
  return {record,brush};
}

/** In the disposable lodge, cut clean through the back wall with actual
 * wedge strokes. Freeze the last strike while it still borrows the prior
 * mesh so old cuts, material seams and the speculative edge can be inspected. */
export async function cutaway(scene:BuildScene,renderer:IslandRenderer,wall:BuildObject){
  await initializeMeshRefinement();
  const {record,brush}=axeOpening(wall);
  const [main,...chips]=solidComponents(record.source,record.volume);
  if(!main||main.bounds[0][1]>.01)throw Error('No attached log wall');
  if(chips.length){
    const cleaned=discardChips(record,chips);
    if(!cleaned)throw Error('Fixture broke a structural piece');
    record.volume=cleaned;
    record.revision++;
  }
  const patches=timberRegions(record.source,record.volume)
    .flatMap(region=>meshVolumeRegion(record.source,record.volume,region));
  const meshes=mergeVolumeMeshes(refineVolumeMeshes(patches));
  scene.applyRecord(record);
  renderer.setDamagedMesh(record,meshes);
  const baseRevision=renderer.solidPatchBase(record);
  if(!baseRevision)throw Error('Missing solid baseline');
  const worker=new Worker(new URL('../client/prediction.worker.ts',import.meta.url),{type:'module'});
  try{
    const reply=await new Promise<any>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Prediction worker timed out')),20000);
      worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
      worker.onmessage=({data})=>{
        if(data.ready){worker.postMessage({record,baseRevision,signature:'axe',strokes:[{action:'cut',brush}]});return;}
        clearTimeout(timer);
        if(data.error)reject(Error(data.error));else resolve(data);
      };
    });
    const final=new SparseVolume(record.source,record.volume,true);
    if(reply.baseRevision!==baseRevision||!final.edit(brush)||!sameSolidVolume({...record,volume:final.state},reply.record))
      throw Error('Prediction differs from replay');
    renderer.predictSolid(reply.record,reply.regions,reply.meshes,false,baseRevision);
    return {strikes:reply.record.revision-(chips.length?1:0),chips:chips.length,bricks:Object.keys(final.state.bricks).length,
      previous:meshes.reduce((n,m)=>n+m.indices.length/3,0),
      overlay:reply.meshes.reduce((n:number,m:any)=>n+m.indices.length/3,0)};
  }finally{worker.terminate();}
}
