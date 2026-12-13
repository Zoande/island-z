import {terrainRecord} from '../shared/terrain-volume';
import {groundInputs,type TerrainStroke} from '../shared/terrain-stroke';
import {predictGround,type PreviewInput} from './ground-preview';

// First-person terrain gets its own worker, independent of full tree meshes,
// reconnect geometry and the fixed-step movement worker. Only the newest
// outstanding preview is useful after a burst of authoritative edits.
let next:PreviewInput|undefined;
self.onmessage=(event:MessageEvent<PreviewInput>)=>{
  if(!next)setTimeout(run,0);
  next=event.data;
};
function run(){
  const job=next;
  next=undefined;
  if(!job)return;
  try{
    const start=performance.now();
    const cells=predictGround(job);
    const end=performance.now();
    self.postMessage({signature:job.signature,cells,queuedAt:job.queuedAt,startedAt:performance.timeOrigin+start,finishedAt:performance.timeOrigin+end},{transfer:cells.flatMap(c=>c.meshes.flatMap(m=>[m.vertices.buffer,m.indices.buffer]))});
  }catch(e){self.postMessage({signature:job.signature,error:String(e)});}
}

// Compile and exercise the hot path during world loading. Nothing from this
// synthetic stroke is installed, persisted, or sent to the game.
const stroke:TerrainStroke={brush:{center:[0,.7,0],axis:[0,-1,0],radius:.38,depth:.3,seed:1,profile:'scoop'}};
const cells=groundInputs(stroke,p=>terrainRecord(p,()=>({height:.7,normal:[0,1,0]}),()=>[0,1,0,0,0,0,0,0]));
predictGround({signature:'warm',cells,strokes:[stroke]});
self.postMessage({ready:true});
