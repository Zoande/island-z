import {groundTiles} from '../shared/ground-regions';
import {afterEach,expect,it,vi} from 'vitest';
import {BuildingController,type BuildTransport} from '../client/building';
import {WorldGenerator} from '../shared/world';
import {type BuildObject,buildCell} from '../shared/object-registry';

afterEach(()=>vi.unstubAllGlobals());

function fixture(){
  vi.stubGlobal('window',{addEventListener:vi.fn()});
  vi.stubGlobal('document',{pointerLockElement:null,addEventListener:vi.fn()});
  const camera={position:[0,1.8,0],canvas:{addEventListener:vi.fn()}};
  const renderer={quality:'low',reconcileDamagedPrediction:vi.fn(),removeDamagedMesh:vi.fn()};
  const bench:BuildObject={id:'shared-bench',definitionId:'bench',variant:0,position:[0,0,0],rotation:0,normal:[0,1,0],support:{kind:'terrain'}};
  const saved=[bench];
  let revision=1;
  const fetched:string[]=[],tiles:string[]=[];
  const transport:BuildTransport={
    place:vi.fn(),
    snapshot:async(keys,_since,_signal,fields)=>{
      if(fields)tiles.push(...fields);
      fetched.push(...keys);
      const page={worldKey:'home',revision,unchanged:false,cells:keys.map(key=>({key,
        objects:saved.filter(o=>buildCell(o.position[0],o.position[2])===key)}))};
      controller.acceptWorld(page);
      return {...page,cells:[]};
    }
  };
  const controller=new BuildingController(camera as any,new WorldGenerator({seed:'coast',islandSizeMeters:8192}),renderer as any,transport);
  controller.network={connected:true,setInterest:vi.fn()} as any;
  const move=async(x:number,travel=true)=>{
    fetched.length=0;tiles.length=0;camera.position[0]=x;
    revision++;
    await controller.sync(travel);
    return new Set(fetched);
  };
  return {move,bench,fetched,tiles,controller,saved,camera,renderer};
}

it('requests only newly subscribed cells, including after a graphics preset change',async()=>{
  const {bench,move,fetched,controller,renderer}=fixture();
  const first=await move(0);
  expect(first).toEqual(new Set(controller.visibleCells()));
  expect(fetched.slice(0,4).sort()).toEqual(['-1:-1','-1:0','0:-1','0:0']);
  expect(controller.scene.placed.get(bench.id)?.object).toBe(bench);
  expect(await move(8)).toEqual(new Set());
  expect(await move(512)).toEqual(new Set(controller.visibleCells().filter(k=>!first.has(k))));
  expect(fetched.length).toBeGreaterThan(0);
  expect(fetched.length).toBeLessThan(first.size/4);
  const low=new Set(controller.visibleCells());
  renderer.quality='high';
  expect(await move(512)).toEqual(new Set(controller.visibleCells().filter(k=>!low.has(k))));
  renderer.quality='low';
  expect((await move(512)).size).toBe(0);
  expect(new Set(controller['cells'].keys())).toEqual(low);
  expect(controller.scene.placed.get(bench.id)?.object).toBe(bench);
  await move(-3400);
  expect(controller.scene.placed.get(bench.id)).toBeUndefined();
  await move(0);
  expect(controller.scene.placed.get(bench.id)?.object).toBe(bench);
  controller.dispose();
});

it('refreshes missed deletions across reconnect without replacing optimistic placements',async()=>{
  const {bench,move,controller,saved}=fixture();
  await move(0);
  const optimistic={...bench,id:'still-pending'};
  controller.pending.set(optimistic.id,optimistic);
  controller.scene.add(optimistic);
  controller.disconnected();
  saved.pop();
  expect(await move(0)).toEqual(new Set(controller.visibleCells()));
  expect(controller.scene.placed.get(bench.id)).toBeUndefined();
  expect(controller.scene.placed.get(optimistic.id)?.object).toBe(optimistic);
  expect(controller.connectionState).toBe('Connected');
  controller.dispose();
});

it('keeps events newer than an in-flight recovery and discards stale pages',async()=>{
  const {bench,move,controller}=fixture();
  await move(0);
  const changed={...bench,rotation:.5};
  controller.acceptWorld({objects:[changed],buildRevision:9});
  const page=(revision:number)=>controller.acceptWorld({worldKey:'home',revision,cells:[{key:'0:0',objects:[]}]});
  page(8);
  expect(controller.scene.placed.get(bench.id)?.object).toBe(changed);
  await move(0);
  expect(controller.scene.placed.get(bench.id)?.object).toBe(changed);
  page(10);
  expect(controller.scene.placed.get(bench.id)).toBeUndefined();
  controller.dispose();
});

it('requests translated terrain margins without reloading the same building cells',async()=>{
  const {move,tiles,controller}=fixture();
  controller.network!.streamFields=true;
  const buildings=await move(0);
  const original=new Set(groundTiles(0,0));
  expect(new Set(tiles)).toEqual(original);
  const additions=await move(48);
  const next=groundTiles(48,0);
  expect(new Set(tiles)).toEqual(new Set(next.filter(k=>!original.has(k))));
  expect(tiles.length).toBeGreaterThan(0);
  expect(additions).toEqual(new Set(controller.visibleCells().filter(k=>!buildings.has(k))));
  controller.disconnected();
  await move(48);
  expect(new Set(tiles)).toEqual(new Set(next));
  controller.dispose();
});

it('defers seed sampling until first geometric use and releases distant field records',async()=>{
  const {move,controller}=fixture();
  controller.network!.streamFields=true;
  await move(0);
  const sample=vi.spyOn(controller.scene.world,'sample');
  const soil=new Int16Array([11,1,77]);
  controller.acceptWorld({fields:[[5,0,0,1,soil]]});
  const r=controller.scene.terrainRecord([5,0,0]);
  expect(r.volume.soil).toBe(soil);
  expect(sample).not.toHaveBeenCalled();
  const field=r.source;
  expect(sample).toHaveBeenCalledTimes(16);
  expect(r.source).toBe(field);
  expect(sample).toHaveBeenCalledTimes(16);
  await move(512);
  expect(controller.scene.edits.has(r.id)).toBe(false);
  expect(controller['cells'].has('0:0')).toBe(true);
  controller.dispose();
});
