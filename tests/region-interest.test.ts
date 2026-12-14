import {afterEach,expect,it,vi} from 'vitest';
import {BuildingController,type BuildTransport} from '../client/building';
import {WorldGenerator} from '../shared/world';
import {type BuildObject,buildCell} from '../shared/object-registry';

afterEach(()=>vi.unstubAllGlobals());

function fixture(){
  vi.stubGlobal('window',{addEventListener:vi.fn()});
  vi.stubGlobal('document',{pointerLockElement:null,addEventListener:vi.fn()});
  const camera={position:[0,1.8,0],canvas:{addEventListener:vi.fn()}};
  const renderer={quality:'low',removeDamagedMesh:vi.fn()};
  const bench:BuildObject={id:'shared-bench',definitionId:'bench',variant:0,position:[0,0,0],rotation:0,normal:[0,1,0],support:{kind:'terrain'}};
  const saved=[bench];
  let revision=1;
  const fetched:string[]=[];
  const transport:BuildTransport={
    place:vi.fn(),
    snapshot:async keys=>{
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
    fetched.length=0;camera.position[0]=x;
    revision++;
    await controller.sync(travel);
    return new Set(fetched);
  };
  return {move,bench,fetched,controller,saved,camera,renderer};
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
