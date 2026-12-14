import {expect,it,vi} from 'vitest';
import type {GpuSceneryCandidate} from '../client/gpu-scenery';
import {PlantRoots,rootPoint,uprooted} from '../client/plant-roots';
import {BuildStore} from '../server/build-store';
import {terrainId} from '../shared/terrain-volume';
import type {Prop} from '../shared/world';

const plant=(x:number,kind:Prop['kind']='bush'):Prop=>({kind,x,y:.36,z:.12,rotation:0,scale:1,variant:0});
const candidate=():GpuSceneryCandidate=>({transform:[0,0,0,1,0,0,0,1],sphere:[0,0,0,1],
  horizontal:[0,0],maxRange:50,natural:true});

it('patches just the disturbed roots and their shadow slots, including a missed prediction',()=>{
  const {scene}=new BuildStore({seed:'revegetation',islandSizeMeters:1024});
  const sample=vi.spyOn(scene,'groundDistance').mockImplementation(([x])=>x<-.65?.03:-.16);
  const culler={setHidden:vi.fn((list:readonly GpuSceneryCandidate[],index:number,value:boolean)=>{list[index].hidden=value;})};
  const view:GpuSceneryCandidate[]=[],shadow:GpuSceneryCandidate[]=[];
  const roots=new PlantRoots();
  roots.reset(scene);
  for(const x of [-.77,-.32,0,2,44]){
    view.push(candidate());shadow.push(candidate());
    roots.track(plant(x),view,shadow);
  }
  expect(sample).not.toHaveBeenCalled();
  const field=scene.savedGround([-1,0,0,1,new Int16Array()]);
  expect(terrainId(rootPoint(plant(-.77)))).toBe(field.id);
  // A rollback received before drawing should emit no changes.
  scene.applyRecord(field);scene.edits.delete(field.id);roots.flush(culler);
  expect(culler.setHidden).not.toHaveBeenCalled();
  scene.applyRecord(field);
  scene.applyRecord({...field,revision:2});
  roots.flush(culler);
  expect(sample).toHaveBeenCalledTimes(2);
  expect(roots.changes).toBe(1);
  expect(culler.setHidden).toHaveBeenCalledTimes(2);
  expect(view.map(v=>v.hidden)).toEqual([true,false,false,false,false]);
  expect(view[0].hidden).toBe(uprooted(scene,plant(-.77)));
  expect(shadow[0].hidden).toBe(true);
  scene.edits.clear();roots.flush(culler);
  expect(shadow[0].hidden).toBe(false);expect(view[0].hidden).toBe(false);
  expect(roots.changes).toBe(2);
  roots.reset();
  scene.applyRecord(field);roots.flush(culler);
  expect(roots.changes).toBe(2);
});

it('starts already excavated plants hidden, then brings them back after filling',()=>{
  const {scene}=new BuildStore({seed:'return-to-shore',islandSizeMeters:1024});
  const prop=plant(.04,'grass'),candidates=[candidate()];
  const field=scene.savedGround([0,0,0,1,new Int16Array()]);
  scene.applyRecord(field);
  const distance=vi.spyOn(scene,'groundDistance').mockReturnValue(1);
  const roots=new PlantRoots();
  roots.reset(scene);roots.track(prop,candidates);
  expect(candidates[0].hidden).toBe(true);
  distance.mockReturnValue(-.05);
  scene.applyRecord({...field,revision:2});
  const culler={setHidden:vi.fn()};
  roots.flush(culler);
  expect(culler.setHidden).toHaveBeenCalledWith(candidates,0,false);
});
