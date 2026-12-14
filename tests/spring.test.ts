import {describe,it,expect} from 'vitest';
import {BuildScene} from '../shared/build-scene';
import {Character,CHARACTER,idleInput} from '../shared/character';
import {CLASSIC_GENERATOR_VERSION} from '../shared/config';
import {WorldGenerator} from '../shared/world';
import {SimulationEnvironment} from '../shared/simulation';
import {VERTEX_FLOATS} from '../shared/mesh';
import {waterGeometry} from '../shared/water-mesh';

describe('Twin Falls',()=>{
  it.each([['island-z',4096],['horizon',3000],['wild-rose',30720]] as const)(
    'mates two continuous cliffs to swimmable pools on %s at %i m',(seed,islandSizeMeters)=>{
      const w=new WorldGenerator({seed,islandSizeMeters}),spring=w.water.spring!;
      expect(spring.falls).toHaveLength(2);
      const scene=new BuildScene(w),env=new SimulationEnvironment(scene,'me',()=>[],()=>0);
      try{
        for(const {lip,pool,run,height} of spring.falls){
          expect(lip.level-pool.level).toBe(height);
          expect(w.height(lip.x+.0001,lip.z)).toBeCloseTo(w.height(lip.x-.0001,lip.z),2);
          expect(w.surfaceWater(lip.x+1,lip.z)?.level).toBeGreaterThan(lip.level-.01);
          expect(w.surfaceWater(lip.x-1,lip.z)).toBe(null);
          const x=lip.x-run,z=lip.z,surface=w.surfaceWater(x,z)!;
          expect(surface.level).toBeCloseTo(pool.level,1);
          expect(w.region(x,z)).toBe('Twin Falls');
          const actor=new Character(env);
          actor.spawn(x,surface.level-1.6,z);
          for(let i=0;i<120;i++)actor.update(CHARACTER.timestep,idleInput);
          expect(actor.swimming).toBe(true);
          expect(actor.feet[1]).toBeLessThan(pool.level);
          expect(actor.feet[1]).toBeGreaterThan(w.height(x,z));
        }
      }finally{env.dispose();}
      for(const rows of spring.reaches)for(let i=1;i<rows.length;i++){
        const p=rows[i];
        expect(p.level).toBeGreaterThanOrEqual(rows[i-1].level);
        if(p.mouth>0||p.depth<=0)continue;
        for(const k of [-1,1])expect(w.height(p.x,p.z+k*p.width)).toBeGreaterThan(p.level+.12);
      }
    },18000);
  it('clips moving sheets at the same place for near and distant tiles',()=>{
    const world=new WorldGenerator({seed:'island-z',islandSizeMeters:4096});
    const {lip,run}=world.water.spring!.falls[1],x=lip.x-run/2,z=lip.z-32;
    const seam=(level:number,left:boolean)=>{
      const width=64*2**level;
      const mesh=waterGeometry(world.water,{key:'',x:left?x-width:x,z,level});
      const result=new Set<string>();
      for(let i=0;i<mesh.vertices.length;i+=VERTEX_FLOATS){
        const a=mesh.vertices;
        if(a[i+10]!==3||Math.abs(a[i]-(left?width:0))>.0001)continue;
        result.add([a[i+1],a[i+2],a[i+6],a[i+7]].map(n=>n.toFixed(5)).join('/'));
      }
      return result;
    };
    const left=seam(0,true);
    expect(left.size).toBeGreaterThan(16);
    expect(seam(2,false)).toEqual(left);
  });
  it('never replaces an established river, a classic coast or a small island',()=>{
    for(const config of [{seed:'a',islandSizeMeters:4096},{seed:'island-z',islandSizeMeters:4096,
      generatorVersion:CLASSIC_GENERATOR_VERSION},{seed:'island-z',islandSizeMeters:2048}] as const)
      expect(new WorldGenerator(config).water.spring).toBeUndefined();
  });
});
