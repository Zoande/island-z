import {describe,expect,it} from 'vitest';
import {BuildScene} from '../shared/build-scene';
import {Character,CHARACTER,idleInput} from '../shared/character';
import {CLASSIC_GENERATOR_VERSION} from '../shared/config';
import {naturalId} from '../shared/destruction';
import {BASE_CHUNK,generateChunk} from '../shared/mesh';
import {rockCeiling} from '../shared/rock-collision';
import {FIRST_STRATUM} from '../shared/rocks';
import {SimulationEnvironment} from '../shared/simulation';
import {WorldGenerator,type Prop} from '../shared/world';

const isBed=(p:Prop)=>p.kind==='rock'&&p.variant>=FIRST_STRATUM;

describe('Keyhole Arch and Echo Grotto',()=>{
  it.each([['island-z',30720],['wild-rose',4096],['horizon',3000]] as const)(
    'supports a continuous swim, walk, and overhead mining ray on %s at %i m',(seed,islandSizeMeters)=>{
      const world=new WorldGenerator({seed,islandSizeMeters}),scene=new BuildScene(world);
      const c=world.relief!.cove,s=c.scale,x=(u:number)=>c.x+s*u,z=(v:number)=>c.z-s*v;
      const environment=new SimulationEnvironment(scene,'swimmer',()=>[],()=>0);
      const actor=new Character(environment);
      try{
        expect(world.region(x(-9),z(157))).toBe('Keyhole Arch');
        actor.spawn(x(-9),-1.6,z(146));
        for(let i=0;i<1100&&actor.feet[2]>z(168);i++)
          actor.update(CHARACTER.timestep,{...idleInput,z:-1,swimVector:[0,.12,-1]});
        expect(actor.swimming).toBe(true);
        expect(actor.feet[2]).toBeLessThan(z(167.9));
        expect(world.region(x(75),z(187))).toBe('Echo Grotto');
        actor.spawn(x(61),scene.terrain(x(61),z(187)).height,z(187));
        let clearance=Infinity;
        for(let i=0;i<840&&actor.feet[0]<x(91);i++){
          actor.update(CHARACTER.timestep,{...idleInput,x:1});
          if(i%24===0&&actor.feet[0]>x(69)){
            const [a,y,b]=actor.feet;
            const roofs=environment.colliders(a,b).filter(o=>o.rock?.underside);
            const height=Math.min(...roofs.map(r=>rockCeiling(r,a,b,y,CHARACTER.radius)));
            expect(height).toBeLessThan(y+8);
            clearance=Math.min(clearance,height-y);
          }
        }
        expect(actor.feet[0]).toBeGreaterThan(x(90.9));
        expect(actor.grounded).toBe(true);
        expect(clearance).toBeGreaterThan(CHARACTER.height);
        const [a,y,b]=actor.feet;
        const hit=scene.raycast([a,y+CHARACTER.eyeHeight,b],[0,1,0],4,false,true);
        expect(hit?.solid&&isBed(hit.solid.prop)).toBe(true);
      }finally{environment.dispose();}
    },20000);
  it('preserves one solid per bed, at the same elevation through all terrain levels',()=>{
    const world=new WorldGenerator({seed:'island-z',islandSizeMeters:4096});
    const {x,z}=world.relief!.cove,expected=world.strata(x-100,z-310,340);
    expect(expected.length).toBeGreaterThan(30);
    expect(new Set(expected.map(naturalId)).size).toBe(expected.length);
    for(const level of [0,2,3,4]){
      const tiles=new Set<string>(),props:Prop[]=[],extent=BASE_CHUNK*2**level;
      for(const p of expected){
        const x=Math.floor(p.x/extent)*extent,z=Math.floor(p.z/extent)*extent,key=x+':'+z;
        if(tiles.has(key))continue;
        tiles.add(key);
        props.push(...generateChunk(world,{key,x,z,level}).props.filter(isBed));
      }
      expect(props.sort((a,b)=>a.x-b.x)).toEqual([...expected].sort((a,b)=>a.x-b.x));
    }
    const scene=new BuildScene(world);
    expect(scene.naturalAt(x,z-180,182).filter(o=>isBed(o.prop)).map(o=>o.prop)
      .sort((a,b)=>a.x-b.x)).toEqual([...expected].sort((a,b)=>a.x-b.x));
  },20000);
  it('keeps roofed soil on gravel and rock and the vegetation in the entrance light',()=>{
    const world=new WorldGenerator({seed:'island-z',islandSizeMeters:4096});
    const {x,z,scale:s}=world.relief!.cove;
    for(let i=61;i<=94;i++)for(let j=181;j<=193;j++){
      const {weights}=world.sample(x+i*s,z-j*s);
      expect(Math.min(...weights)).toBeGreaterThanOrEqual(0);
      expect(weights.reduce((a,b)=>a+b,0)).toBeCloseTo(1,6);
      if(i>=70&&i<90&&Math.abs(j-187)<3){
        expect(weights[1]).toBe(0);
        expect(weights[3]+weights[5]).toBeGreaterThan(.55);
      }
    }
    const floor=world.props(x+60*s,z-192*s,36*s);
    const nearby=floor.filter(p=>Math.abs(p.z-z+187*s)<4*s);
    expect(nearby.some(p=>p.kind==='pebble'&&p.x>x+75*s)).toBe(true);
    expect(nearby.some(p=>p.kind==='grass'&&p.x>x+82*s)).toBe(false);
  });
  it('leaves legacy coastlines and small islands alone',()=>{
    for(const config of [{islandSizeMeters:1024},{islandSizeMeters:4096,generatorVersion:CLASSIC_GENERATOR_VERSION}] as const){
      const world=new WorldGenerator({seed:'island-z',...config});
      expect(world.strata(-4096,-4096,8192)).toEqual([]);
    }
  });
});
