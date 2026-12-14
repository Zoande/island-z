import {compactTerrain} from '../shared/ground-detail';
import {isTerrainSource,terrainMeshes} from '../shared/terrain-volume';
import {initializeMeshRefinement,refineVolumeMeshes,mergeVolumeMeshes} from '../shared/mesh-refinement';
import {runVolumeJob,type VolumeJob} from '../shared/volume-jobs';
import {contourCacheStats,meshVolumeRegion,type VolumeMesh} from '../shared/volume';
import {isTimber,timberRegions} from '../shared/timber';

// Install the handler before asynchronous WASM initialization. A message sent
// immediately after new Worker must be queued, never lost during startup.
let queue=Promise.resolve();
export type GroundMeshJob={id:number;task:'ground';cells:Pick<VolumeJob,'source'|'state'>[]};
self.onmessage=(event:MessageEvent<VolumeJob|GroundMeshJob>)=>{
  queue=queue.then(async()=>{
    const job=event.data;
    try{
      if(job.task==='ground'){
        // Only background rebuilds pay for compaction. Masks, raycasts,
        // prediction and collision all use the original field.
        await initializeMeshRefinement();
        const start=performance.now();
        const results=job.cells.map(c=>terrainMeshes(c.source,c.state).map(m=>compactTerrain(m)));
        const transfer=results.flatMap(meshes=>meshes.flatMap(m=>[m.vertices.buffer,m.indices.buffer]));
        self.postMessage({id:job.id,results,milliseconds:performance.now()-start},{transfer:[...new Set(transfer)]});
        return;
      }
      await initializeMeshRefinement();
      const start=performance.now(),wood=job.task==='mesh'&&isTimber(job.source);
      // The tree skin stays resident on the GPU. Only contour the blocks
      // actually touched. This path never fetches a whole-tree template.
      const result=wood||job.localized?{
        id:job.id,task:job.task,milliseconds:0,result:job.warm?[]:
          timberRegions(job.source,job.state).flatMap(bounds=>meshVolumeRegion(job.source,job.state,bounds))
      }:runVolumeJob(job);
      const lods:VolumeMesh[][]=[];
      if(job.warm)result.result=[];
      else if(result.task==='mesh'&&!isTerrainSource(job.source)){
        const patches=result.result as VolumeMesh[];
        result.result=mergeVolumeMeshes(refineVolumeMeshes(patches));
        if(job.lods)for(const error of wood?[.008,.04]:[.005,.02,.08]){
          lods.push(mergeVolumeMeshes(refineVolumeMeshes(patches,error)));
        }
      }
      result.milliseconds=performance.now()-start;
      const transfer=result.task==='mesh'?[result.result as VolumeMesh[],...lods]
        .flatMap(level=>level.flatMap(m=>[m.vertices.buffer,m.indices.buffer])):[];
      self.postMessage({...result,lods,colliders:[],cache:contourCacheStats()},{transfer:[...new Set(transfer)]});
    }catch(error){
      self.postMessage({id:job.id,error:error instanceof Error?error.message:String(error),stack:error instanceof Error?error.stack:undefined});
    }
  });
};
