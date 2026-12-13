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
  return {env,move};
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
});
