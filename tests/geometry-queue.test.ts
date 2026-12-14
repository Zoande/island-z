import {it,expect} from 'vitest';
import {GeometryQueue} from '../client/geometry-queue';
import type {SolidRecord} from '../shared/destruction';

const node=(id:string,x:number,z=0,object=false)=>({
  id,prop:{x,z},volume:{soil:object?undefined:new Int16Array()}
} as SolidRecord);

it('promotes a live cut, separates non-terrain jobs and reorders on movement',()=>{
  const queue=new GeometryQueue();
  for(let x=0;x<100;x++)queue.set(String(x),node(String(x),x));
  queue.set('chair',node('chair',3.5,0,true));
  const take=(x:number,priority:string[]=[])=>queue.take([x,3,0],priority).map(r=>r.id);
  expect(take(0,['37','37'])).toEqual(['37','0','1','2','3']);
  expect(take(0)).toEqual(['chair']);
  expect(take(100)).toEqual(['99','98','97','96','95','94']);
  queue.set('crate',node('crate',25,0,true));
  expect(take(100,['crate'])).toEqual(['crate']);
  queue.clear();expect(queue.size).toBe(0);
});

it('matches a complete distance sort through replacements, arbitrary eviction and large coordinates',()=>{
  const queue=new GeometryQueue(),all=new Map<string,SolidRecord>();
  let state=7547;
  const rand=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  for(let step=0;step<40;step++){
    for(let i=0;i<400;i++){
      const id='cell'+Math.floor(rand()*4000);
      if(rand()<.25)expect(queue.delete(id)).toBe(all.delete(id));
      else{
        const r=node(id,49e6+rand()*200,-49e6+rand()*200);
        all.set(id,r);queue.set(id,r);
      }
    }
    const p=[49e6+step*4,0,-49e6+step*3];
    const distance=(r:SolidRecord)=>(r.prop.x-p[0])**2+(r.prop.z-p[2])**2;
    const expected=[...all.values()].sort((a,b)=>distance(a)-distance(b));
    for(let i=0;i<120;i+=6){
      const batch=queue.take(p,[]);
      expect(batch).toEqual(expected.slice(i,i+6));
      for(const r of batch)all.delete(r.id);
    }
    expect(queue.size).toBe(all.size);
  }
});
