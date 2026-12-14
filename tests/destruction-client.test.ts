import {afterEach,it,expect,vi} from 'vitest';
import {DestructionController} from '../client/destruction';
import {recordFor,type WorldPatch} from '../shared/destruction';
import {terrainRecord} from '../shared/terrain-volume';
afterEach(()=>vi.unstubAllGlobals());

it('reuses an equivalent snapshot and rebuilds a corrected same-revision volume',()=>{
  vi.stubGlobal('window',{addEventListener:vi.fn()});vi.stubGlobal('document',{pointerLockElement:null,addEventListener:vi.fn()});
  const record=recordFor('wall',{kind:'wall-wood',x:0,y:0,z:0,scale:1,variant:0,rotation:0},[]),edits=new Map(),scene={edits,keepLeveling:vi.fn(),setOpening:vi.fn(),remove:vi.fn(),applyRecord(r:any){edits.set(r.id,r);}},reconcile=vi.fn(),predict=vi.fn();
  const building={scene,worldIdentity:'world'} as any,camera={canvas:{addEventListener:vi.fn()},position:[0,0,0],character:{}} as any,renderer={reconcileDamagedPrediction:reconcile,predictSolid:predict,removeDamagedMesh:vi.fn()} as any,controller=new DestructionController(building,camera,renderer,vi.fn());
  const patch=(solid:typeof record):WorldPatch=>({revision:1,solids:[solid],removedBuilds:[],leveling:[],openings:[]});
  controller.accept(patch(record));controller['generated'].set(record.id,record.revision);controller['generatedVolumes'].set(record.id,record.volume);controller['tasks'].clear();
  const brush={center:[0,.5,.1]as [number,number,number],axis:[0,0,1]as [number,number,number],radius:.12,depth:.1,seed:1};controller['pending'].set('keep-prediction',{request:{requestId:'keep-prediction',targetId:record.id,action:'cut'} as any,brush});
  const copy={...record,volume:{version:1 as const,bricks:{}}};controller.accept(patch(copy));
  expect(scene.edits.get(record.id)).toBe(record);expect(controller['generatedVolumes'].get(record.id)).toBe(record.volume);expect(controller['tasks'].has(record.id)).toBe(false);expect(controller['predictions'].get(record.id)).toBe('0/0/keep-prediction');
  const correction={...record,volume:{...record.volume,bricks:{'0:0:0':new Int16Array([12])}}};controller.accept(patch(correction));
  expect(controller.authoritative.get(record.id)?.volume).toBe(correction.volume);expect(controller['tasks'].has(record.id)).toBe(true);expect(controller['generated'].has(record.id)).toBe(false);expect(controller['predictions'].get(record.id)).toBe('0/1/keep-prediction');expect(reconcile).toHaveBeenCalledWith(correction);
  controller.dispose();
});

it('holds accepted geometry until the pending prediction clears',()=>{
  vi.stubGlobal('window',{addEventListener:vi.fn()});vi.stubGlobal('document',{pointerLockElement:null,addEventListener:vi.fn()});
  const record=recordFor('wall',{kind:'wall-wood',x:0,y:0,z:0,scale:1,variant:0,rotation:0},[]),scene={edits:new Map([[record.id,record]]),keepLeveling:vi.fn(),setOpening:vi.fn(),remove:vi.fn(),applyRecord(r:any){this.edits.set(r.id,r);}},setMesh=vi.fn(),controller=new DestructionController({scene,worldIdentity:'world'} as any,{canvas:{addEventListener:vi.fn()},position:[0,0,0],character:{}} as any,{setDamagedMesh:setMesh,reconcileDamagedPrediction:vi.fn(),removeDamagedMesh:vi.fn()} as any,vi.fn());
  controller.authoritative.set(record.id,record);controller['pending'].set('pending',{request:{requestId:'pending',targetId:record.id,action:'cut'} as any});
  controller['current']={record,task:'mesh'};controller['workerBusy']=true;const mesh={vertices:new Float32Array(0),indices:new Uint32Array(0)};controller['complete']({result:[mesh],lods:[],milliseconds:1});
  expect(setMesh).not.toHaveBeenCalled();expect(controller['deferredGeometry'].has(record.id)).toBe(true);
  controller['pending'].clear();controller['rebase']();expect(setMesh).toHaveBeenCalledWith(record,[mesh],[]);expect(controller['deferredGeometry'].has(record.id)).toBe(false);controller.dispose();
});

it('removes a rejected cut region while preserving another pending stroke',()=>{
  vi.stubGlobal('window',{addEventListener:vi.fn()});vi.stubGlobal('document',{pointerLockElement:null,addEventListener:vi.fn()});
  const record=recordFor('wall',{kind:'wall-wood',x:0,y:0,z:0,scale:1,variant:0,rotation:0},[]),scene={edits:new Map([[record.id,record]]),keepLeveling:vi.fn(),setOpening:vi.fn(),remove:vi.fn(),applyRecord:vi.fn()},predict=vi.fn();
  const controller=new DestructionController({scene,worldIdentity:'world'} as any,{canvas:{addEventListener:vi.fn()},position:[0,0,0],character:{}} as any,{predictSolid:predict,reconcileDamagedPrediction:vi.fn(),removeDamagedMesh:vi.fn()} as any,vi.fn());
  controller.authoritative.set(record.id,record);
  const left={center:[-.3,.5,.1]as [number,number,number],axis:[0,0,1]as [number,number,number],radius:.08,depth:.08,seed:1},right={...left,center:[.3,.5,.1]as [number,number,number],seed:2};
  const request=(requestId:string)=>({requestId,targetId:record.id,action:'cut'} as any);
  controller['pending'].set('rejected',{request:request('rejected'),brush:left});controller['pending'].set('pending',{request:request('pending'),brush:right});controller['rebase']();
  controller['pending'].delete('rejected');controller['rebase']();
  const regions=predict.mock.calls.at(-1)![1] as [[number,number,number],[number,number,number]][];
  expect(regions).toHaveLength(1);expect(regions[0][0][0]).toBeGreaterThan(0);expect(regions[0][1][0]).toBeGreaterThan(0);
  controller.dispose();
});

it('installs multi-cell terrain meshes together and waits for newer overlapping geometry',()=>{
  vi.stubGlobal('window',{addEventListener:vi.fn()});vi.stubGlobal('document',{pointerLockElement:null,addEventListener:vi.fn()});
  const surface=()=>({height:.5,normal:[0,1,0]as [number,number,number]}),weights=()=>[1,0,0,0,0,0,0,0],a=terrainRecord([0,0,0],surface,weights),b=terrainRecord([1,0,0],surface,weights),calls:any[]=[],scene={edits:new Map(),keepLeveling:vi.fn(),setOpening:vi.fn(),remove:vi.fn(),applyRecord(r:any){this.edits.set(r.id,r);}},renderer={setDamagedMesh:(...args:any[])=>calls.push(args),reconcileDamagedPrediction:vi.fn(),removeDamagedMesh:vi.fn()};
  const controller=new DestructionController({scene,worldIdentity:'world'} as any,{canvas:{addEventListener:vi.fn()},position:[0,0,0],character:{}} as any,renderer as any,vi.fn()),patch=(...solids:any[]):WorldPatch=>({revision:1,actionId:'cut',solids,removedBuilds:[],leveling:[],openings:[]}),mesh={vertices:new Float32Array(0),indices:new Uint32Array(0)};
  controller.accept(patch(a,b));
  const finish=(record:any)=>{controller['current']={record,task:'mesh'};controller['workerBusy']=true;controller['complete']({result:[mesh],lods:[],milliseconds:1});};
  finish(a);expect(calls).toHaveLength(0);
  const corrected={...a,revision:1,volume:{...a.volume,bricks:{'0:0:0':new Int16Array([3])}}};controller.accept(patch(corrected));
  finish(corrected);expect(calls).toHaveLength(0);
  finish(b);expect(calls.map(args=>args[0].id).sort()).toEqual([a.id,b.id].sort());
  controller.dispose();
});

it('releases staged terrain meshes when their cells are evicted',()=>{
  vi.stubGlobal('window',{addEventListener:vi.fn()});vi.stubGlobal('document',{pointerLockElement:null,addEventListener:vi.fn()});
  const surface=()=>({height:.5,normal:[0,1,0]as [number,number,number]}),weights=()=>[1,0,0,0,0,0,0,0],a=terrainRecord([0,0,0],surface,weights),b=terrainRecord([1,0,0],surface,weights),scene={edits:new Map(),openings:new Map(),placed:new Map(),leveling:new Map(),damageCollision:new Map(),editedCollisionReady:new Set(),keepLeveling:vi.fn(),forgetLeveling:vi.fn(),setOpening:vi.fn(),remove:vi.fn(),applyRecord(r:any){this.edits.set(r.id,r);}},controller=new DestructionController({scene,worldIdentity:'world'} as any,{canvas:{addEventListener:vi.fn()},position:[0,0,0],character:{}} as any,{setDamagedMesh:vi.fn(),reconcileDamagedPrediction:vi.fn(),removeDamagedMesh:vi.fn()} as any,vi.fn());
  controller.accept({revision:1,actionId:'cut',solids:[a,b],removedBuilds:[],leveling:[],openings:[]});controller['current']={record:a,task:'mesh'};controller['workerBusy']=true;controller['complete']({result:[],lods:[],milliseconds:1});
  expect(controller['terrainBatchReady'].size).toBe(1);controller.evict(new Set());expect(controller['terrainBatchReady'].size).toBe(0);expect(controller['terrainBatches'].size).toBe(0);controller.dispose();
});

it('predicts a multi-cell excavation, ignores stale work, rolls back and promotes matching draws',async()=>{
  const {terrainStroke}=await import('../shared/terrain-stroke');
  const {predictGround}=await import('../client/ground-preview');
  const {terrainId}=await import('../shared/terrain-volume');
  vi.stubGlobal('window',{addEventListener:vi.fn()});vi.stubGlobal('document',{pointerLockElement:null,addEventListener:vi.fn()});
  const edits=new Map(),scene={edits,revision:0,terrainRevision:0,miningRevision:0,
    terrainRecord(p:[number,number,number]){return edits.get(terrainId(p))??terrainRecord(p,()=>({height:.7,normal:[0,1,0]}),()=>[0,1,0,0,0,0,0,0]);},
    applyRecord(r:any){edits.set(r.id,r);}};
  const renderer={setDamagedMesh:vi.fn(),reconcileDamagedPrediction:vi.fn(),removeDamagedMesh:vi.fn()};
  const controller=new DestructionController({scene} as any,{canvas:{addEventListener:vi.fn()},position:[0,0,0]} as any,renderer as any,vi.fn());
  const postMessage=vi.fn();
  controller['groundWorker']={postMessage,terminate:vi.fn()} as any;
  const ground=terrainStroke({center:[0,.7,0],axis:[0,-1,0],depth:.4,radius:.32,seed:123},[0,.7,0]);
  const predict=(id:string)=>{
    controller.pending.set(id,{request:{requestId:id,targetId:'terrain:0:0:0',action:'cut'}as any,ground});
    controller['rebase']();
    const job=postMessage.mock.lastCall![0];
    return {signature:job.signature,cells:predictGround(job)};
  };
  const old=predict('old');
  controller['showGroundPreview'](old);
  expect(edits.size).toBe(4);
  controller.pending.clear();
  controller['rebase']();
  expect(edits.size).toBe(0);
  expect(renderer.removeDamagedMesh).toHaveBeenCalledTimes(4);
  const next=predict('next');
  controller['showGroundPreview'](old);
  expect(edits.size).toBe(0);
  controller['showGroundPreview'](next);
  renderer.setDamagedMesh.mockClear();
  const solids=structuredClone(next.cells.map(c=>c.record));
  controller.accept({revision:1,actionId:'next',solids,removedBuilds:[],leveling:[],openings:[]});
  expect(controller['tasks'].size).toBe(0);
  expect(controller['terrainBatches'].size).toBe(0);
  expect(controller['groundPreview'].size).toBe(0);
  expect(renderer.setDamagedMesh).not.toHaveBeenCalled();
  for(const r of solids)expect(edits.get(r.id)).toBe(r);
  controller.dispose();
});

function groundStreaming(){
  vi.stubGlobal('window',{addEventListener:vi.fn()});vi.stubGlobal('document',{pointerLockElement:null,addEventListener:vi.fn()});
  const edits=new Map(),scene={edits,applyRecord:vi.fn(r=>edits.set(r.id,r))};
  const renderer={setDamagedMesh:vi.fn(),reconcileDamagedPrediction:vi.fn(),removeDamagedMesh:vi.fn()};
  const camera={canvas:{addEventListener:vi.fn()},position:[0,0,0]};
  const controller=new DestructionController({scene} as any,camera as any,renderer as any,vi.fn());
  const cell=(x:number)=>{
    const record=terrainRecord([x,0,0],()=>({height:.5,normal:[0,1,0]}),()=>[1,0,0,0,0,0,0,0]);
    return {...record,revision:1,volume:{...record.volume,soil:new Int16Array([0,1,17])}};
  };
  const receive=(...solids:WorldPatch['solids'])=>controller.accept({revision:1,solids,removedBuilds:[],leveling:[],openings:[]});
  const move=(x:number)=>{camera.position[0]=x;controller['refreshGroundWindow']();};
  return {controller,renderer,scene,cell,receive,move};
}

it('prefetches terrain on approach, retains boundary cuts and rejects jobs after departure',()=>{
  const {controller,renderer,scene,cell,receive,move}=groundStreaming();
  const a=cell(30),b=cell(230);
  receive(a,b);
  expect([...controller['tasks'].keys()]).toEqual([a.id]);
  expect(scene.edits.get(b.id)).toBe(b);
  move(64);
  expect(controller['tasks'].has(b.id)).toBe(true);
  move(32); // 198 m away, in the retention band
  expect(controller['tasks'].has(b.id)).toBe(true);
  controller['current']={record:b,task:'mesh'};
  controller['workerBusy']=true;
  move(0);
  expect(controller['tasks'].has(b.id)).toBe(false);
  expect(renderer.removeDamagedMesh).toHaveBeenCalledWith(b.id);
  controller['complete']({result:[],lods:[],milliseconds:1});
  expect(renderer.setDamagedMesh).not.toHaveBeenCalled();
  expect(controller.authoritative.get(b.id)).toBe(b);
  move(256);
  expect([...controller['tasks'].keys()]).toEqual([b.id]);
  controller.dispose();
});

it('limits a patch rebase to changed solids and pending strokes',()=>{
  const {controller,renderer,scene,cell,receive}=groundStreaming();
  const a=cell(2),b=cell(3);
  receive(a,b);
  const local={...a};
  scene.edits.set(a.id,local);
  renderer.reconcileDamagedPrediction.mockClear();
  scene.applyRecord.mockClear();
  const updated={...b,revision:2};
  receive(a,updated);
  expect(scene.edits.get(a.id)).toBe(local);
  expect(renderer.reconcileDamagedPrediction.mock.calls).toEqual([[updated]]);
  expect(scene.applyRecord.mock.calls).toEqual([[updated]]);
  controller.dispose();
});

it('batches the closest cells and retries only a superseded member of an atomic cut',()=>{
  const {controller,renderer,cell,receive}=groundStreaming();
  const postMessage=vi.fn();
  controller['worker']={postMessage,terminate:vi.fn()} as any;
  const cells=[3,4,0,6,7,5,2,1].map(cell);
  controller.accept({revision:2,actionId:'scoop',solids:cells,removedBuilds:[],leveling:[],openings:[]});
  const first=postMessage.mock.lastCall![0];
  expect(first.task).toBe('ground');
  expect(first.cells.map((c:any)=>c.source.primitives[0].origin[0])).toEqual([0,1,2,3,4,5]);
  const newest={...cells[0],revision:2};
  receive(newest);
  controller['complete']({id:first.id,results:first.cells.map(()=>[]),milliseconds:2});
  expect(renderer.setDamagedMesh).not.toHaveBeenCalled();
  const last=postMessage.mock.lastCall![0];
  expect(last.cells.map((c:any)=>c.source.primitives[0].origin[0])).toEqual([3,6,7]);
  // Duplicate replies must not be interpreted as the next job.
  controller['complete']({id:first.id,results:first.cells.map(()=>[]),milliseconds:2});
  expect(renderer.setDamagedMesh).not.toHaveBeenCalled();
  controller['complete']({id:last.id,results:last.cells.map(()=>[]),milliseconds:2});
  expect(renderer.setDamagedMesh).toHaveBeenCalledTimes(8);
  expect(renderer.setDamagedMesh).toHaveBeenCalledWith(newest,[],[]);
  expect(controller['tasks'].size).toBe(0);
  expect(controller['workerBusy']).toBe(false);
  controller.dispose();
});
