import {beforeAll,describe,expect,it} from 'vitest';
import {BuildScene} from '../shared/build-scene';
import {CHARACTER} from '../shared/character';
import type {Point3} from '../shared/rocks';
import {SimulationEnvironment} from '../shared/simulation';
import {initializePhysics} from '../shared/solid-physics';
import {terrainRecord} from '../shared/terrain-volume';
import type {CollisionBox} from '../shared/volume-collision';
import {WorldGenerator} from '../shared/world';

const box:CollisionBox={center:[.5,.5,.5],half:[.5,.5,.5]};
const cell=(p:Point3)=>terrainRecord(p,()=>({height:p[1]+1,normal:[0,1,0]}),()=>[0,1,0,0,0,0,0,0]);
function fixture(){
  const scene=new BuildScene(new WorldGenerator({seed:'sim',islandSizeMeters:128}));
  const env=new SimulationEnvironment(scene,'me',()=>[],()=>0);
  const move=(feet:Point3,d:Point3,height=1.8)=>env.solidMovement(feet,d,CHARACTER.radius,height,CHARACTER.stepHeight,CHARACTER.snapDistance);
  return {env,move,scene};
}

describe('character collision window',()=>{
  beforeAll(async()=>{await initializePhysics();});
  it('skips separate excavations until the capsule or its sweep can reach them',()=>{
    const {env,move}=fixture();
    try{
      const far=cell([3,0,0]);
      env.install(far,[box]);
      expect(move([.5,.1,.5],[.05,0,0])).toBeNull();
      const swept=move([.5,.1,.5],[4,0,0]);
      expect(swept?.feet[0]).toBeCloseTo(3-CHARACTER.radius,2);
      env.install({...far,revision:1},[]);
      expect(move([2.5,.1,.5],[1,0,0])).toBeNull();
      env.install({...far,revision:2},[box]);
      expect(move([2.5,.1,.5],[1,0,0])?.feet[0]).toBeCloseTo(3-CHARACTER.radius,2);
      env.remove(far.id);
      expect(move([2.5,.1,.5],[1,0,0])).toBeNull();
    }finally{env.dispose();}
  });
  it('checks long falls, negative-coordinate crossings and changing headroom',()=>{
    const {env,move}=fixture();
    try{
      env.install(cell([-1,-1,-1]),[box]);
      expect(move([-.5,3,-.5],[0,-4,0])?.feet[1]).toBeCloseTo(0,2);
      env.remove(cell([-1,-1,-1]).id);
      env.install(cell([0,2,-1]),[box]);
      expect(move([.5,.2,-.5],[0,.05,0],.85)).toBeNull();
      expect(move([.5,.15,-.5],[0,.4,0],1.8)?.feet[1]).toBeCloseTo(.2,2);
    }finally{env.dispose();}
  });

  it('cooks saved terrain on contact, refreshes stationary sweeps after a dig and drops stale solids',()=>{
    const {env,move,scene}=fixture();
    const ground=cell([-1,0,0]);
    ground.volume.soil=new Int16Array();
    const feet:Point3=[.5,.1,.5],direction:Point3=[-1,0,0];
    try{
      for(let x=100;x<300;x++){
        const far=cell([x,0,0]);far.volume.soil=new Int16Array();scene.applyRecord(far);
      }
      expect(move(feet,direction)).toBeNull();
      expect(env['physics']).toBeUndefined();
      // A loaded wall uses the old 25 mm grid until its first new stroke.
      const legacy={...ground,volume:{version:1 as const,bricks:{}}};
      scene.applyRecord(legacy);
      env.install(legacy,[box]);
      expect(move(feet,direction)?.feet[0]).toBeCloseTo(CHARACTER.radius,2);
      scene.applyRecord(ground);
      expect(move(feet,direction)?.feet[0]).toBeCloseTo(CHARACTER.radius,2);
      expect(env['physics']?.solids.get(ground.id)?.record).toBe(ground);
      const soil=new Int16Array(17**3+2).fill(100);
      soil[0]=0;soil[1]=17**3;
      scene.applyRecord({...ground,revision:1,volume:{...ground.volume,soil}});
      expect(move(feet,direction)).toBeNull();
      scene.applyRecord(ground);
      expect(move(feet,direction)?.feet[0]).toBeCloseTo(CHARACTER.radius,2);
      env.remove(ground.id);scene.edits.delete(ground.id);
      expect(move(feet,direction)).toBeNull();
    }finally{env.dispose();}
  });

  it('keeps negative seams, fragments and field replacements indexed through previews and eviction',()=>{
    const {scene,env}=fixture();
    try{
      const a=cell([-1,0,0]),b=cell([0,0,0]);
      a.volume.soil=new Int16Array();b.volume.soil=new Int16Array();
      scene.applyRecord(a);scene.applyRecord(b);
      expect([...scene.edits.groundIn(0,.5,0,0,1)]).toEqual([a,b]);
      expect([...scene.edits.groundIn(0,.5,10000,0,1)]).toEqual([a,b]);
      const fragment={...a,volume:{version:1 as const,bricks:{}},fragmentOf:'log'};
      scene.edits.set(a.id,fragment);
      expect(scene.edits.objects.get(a.id)).toBe(fragment);
      expect(scene.edits.fragments.get(a.id)).toBe(fragment);
      scene.edits.set(a.id,{...fragment,removed:true});
      expect(scene.edits.fragments.size).toBe(0);
      expect(scene.edits.groundCount).toBe(1);
      scene.edits.clear();
      expect(scene.edits.groundCount).toBe(0);
      expect(scene.edits.objects.size).toBe(0);
    }finally{env.dispose();}
  });
});
