import {expect,it} from 'vitest';
import {planSceneryPages,type SceneryDraw} from '../client/scenery-pages';
import type {GpuSceneryCandidate} from '../client/gpu-scenery';

const limits={maxBufferSize:2048,maxStorageBufferBindingSize:1024,maxComputeWorkgroupsPerDimension:1};
const trees=Array.from({length:6},()=>({}as GpuSceneryCandidate));
const draw=(level=0,indexCount=300):SceneryDraw=>({
  candidates:trees,capacity:8,config:{level,mode:'view',tree:true,indexCount,boundaries:[],range:512}
});

it('shares visibility between materials but separates levels, shadows and distance bins',()=>{
  const bark=draw(),leaves=draw(0,6),lod=draw(1),shadow=draw(),bin=draw();
  shadow.config.mode='shadow';
  bin.config.distanceMax=10;
  const [page]=planSceneryPages([bark,leaves,lod,shadow,bin],{...limits,maxStorageBufferBindingSize:2048});
  expect(page).toMatchObject({candidates:6,selections:4,draws:5,instances:32});
  expect(page.sources[0].selections[0].draws).toEqual([bark,leaves]);
});
it('packs with the stricter device limit and never drops a level when splitting one source',()=>{
  const pages=planSceneryPages([draw(),draw(1),draw(2),draw(3)],limits);
  expect(pages).toHaveLength(2);
  expect(pages.map(p=>[p.candidates,p.instances,p.selections])).toEqual([[6,16,2],[6,16,2]]);
  expect(pages[1].sources[0].selections[0].draws[0].config.level).toBe(2);
  expect(planSceneryPages([],limits)).toEqual([]);
});
it('respects input and workgroup limits independently of output capacity',()=>{
  const next=draw(),other={...draw(),candidates:trees.slice()};
  expect(planSceneryPages([next,other],limits)).toHaveLength(2);
  const larger={...limits,maxBufferSize:32768,maxStorageBufferBindingSize:32768};
  const source={...next,candidates:Array<GpuSceneryCandidate>(36).fill(trees[0]),capacity:36};
  expect(planSceneryPages([source,{...source,candidates:source.candidates.slice()}],larger)).toHaveLength(2);
  expect(()=>planSceneryPages([source],limits)).toThrow('GPU limits');
});
