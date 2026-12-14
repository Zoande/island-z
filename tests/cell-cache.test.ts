import {it,expect} from 'vitest';
import {mkdtempSync,readdirSync,rmSync,truncateSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CellCache} from '../server/cell-cache';
import {terrainRecord} from '../shared/terrain-volume';
import {recordFor} from '../shared/destruction';

function sample(x:number,revision:number){
  const r=terrainRecord([x,0,-1],()=>({height:.5,normal:[0,1,0]}),()=>[1,0,0,0,0,0,0,0]);
  r.volume.soil=new Int16Array([0,2,-80,x+revision]);r.revision=revision;
  return r;
}
it('bounds hot entries and reuses spill space across many updates and cache rebuilds',()=>{
  const dir=mkdtempSync(join(tmpdir(),'ground-cache-')),file=join(dir,'fields');
  const cache=new CellCache(file,8);
  try{
    for(let x=0;x<160;x++)cache.set(sample(x,1));
    expect(readdirSync(dir)).toEqual(['fields']);
    const extent=cache.extent;
    expect(extent).toBeGreaterThan(0);
    for(let n=2;n<10;n++)for(let x=0;x<160;x++)cache.set(sample(x,n));
    expect(cache.extent).toBe(extent);
    for(const x of [0,5,120,159])expect(cache.read(sample(x,9).id)).toEqual(sample(x,9));
    const wall=recordFor('wall',{kind:'wall-wood',x:10,y:2,z:5,scale:1,variant:0,rotation:0},[]);
    wall.volume.bricks['0:0:0']=new Int16Array(512).fill(13);
    cache.set(wall);
    expect(cache.read(wall.id)).toEqual(wall);
    cache.close();
    expect(()=>cache.read(wall.id)).toThrow('Missing');
    cache.set(wall);
    expect(cache.read(wall.id)).toEqual(wall);
  }finally{cache.close();rmSync(dir,{recursive:true,force:true});}
});

it('refuses to project damaged scratch data into a new checkpoint',()=>{
  const dir=mkdtempSync(join(tmpdir(),'ground-cache-')),file=join(dir,'fields');
  const cache=new CellCache(file,0);
  try{
    const a=sample(2,1);
    cache.set(a);
    writeFileSync(file,Buffer.alloc(cache.extent));
    expect(()=>cache.read(a.id)).toThrow('Corrupt cell');
    truncateSync(file);
    expect(()=>cache.read(a.id)).toThrow('Truncated cell');
  }finally{cache.close();rmSync(dir,{recursive:true,force:true});}
});

it('bounds retained samples independently and refreshes revisions on replacement',()=>{
  const dir=mkdtempSync(join(tmpdir(),'ground-samples-'));
  const cache=new CellCache(join(dir,'fields'),0,600);
  try{
    for(let i=0;i<32;i++)cache.set(sample(i,1));
    expect(cache.fieldBytes).toBeLessThanOrEqual(600);
    const old=sample(0,1);
    expect(cache.field(old.id)).toEqual([0,0,-1,1,old.volume.soil]);
    const fresh=sample(0,9);
    cache.set(fresh);
    expect(cache.field(old.id)).toEqual([0,0,-1,9,fresh.volume.soil]);
    cache.set({...fresh,removed:true});
    expect(()=>cache.field(old.id)).toThrow('Missing archived field');
    expect(cache.fieldBytes).toBeLessThanOrEqual(600);
    cache.close();
    expect(cache.fieldBytes).toBe(0);
  }finally{cache.close();rmSync(dir,{recursive:true,force:true});}
});
