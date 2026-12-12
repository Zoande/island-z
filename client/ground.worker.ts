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
    const cells=predictGround(job);
    self.postMessage({signature:job.signature,cells},{transfer:cells.flatMap(c=>c.meshes.flatMap(m=>[m.vertices.buffer,m.indices.buffer]))});
  }catch(e){self.postMessage({signature:job.signature,error:String(e)});}
}
