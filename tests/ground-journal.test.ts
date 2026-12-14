import {it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {WorldJournal} from '../server/journal';
import {BuildStore} from '../server/build-store';
import {actionBrush} from '../shared/destruction';
import {excavate,terrainStroke} from '../shared/terrain-stroke';
import type {Point3} from '../shared/rocks';

it('recovers multi-cell digs from the durable log and from a checkpoint without any derived files',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'ground-save-'));
  const {worldKey,scene}=new BuildStore({seed:'brine',islandSizeMeters:1024});
  let journal=new WorldJournal(dir,worldKey);
  try{
    await journal.loadWorld();
    const point:Point3=[0,scene.terrain(0,0).height,0],brush=actionBrush(scene.terrainRecord(point),point,[0,-1,0],false,78);
    const {records}=excavate(terrainStroke(brush,point),p=>scene.terrainRecord(p));
    expect(records.length).toBeGreaterThanOrEqual(4);
    await journal.append({kind:'edit',patch:{revision:1,solids:records,leveling:[],removedBuilds:[],openings:[]}});
    const keys=['-1:-1','-1:0','0:-1','0:0'];
    expect(await journal.cells(keys,0)).toEqual([]);
    const sorted=(rs:typeof records)=>rs.slice().sort((a,b)=>a.id.localeCompare(b.id));
    expect(sorted(await journal.cells(keys,1))).toEqual(sorted(records));
    for(const checkpoint of [false,true]){
      if(checkpoint)await journal.checkpoint([]);
      await journal.close();
      rmSync(join(dir,'cells'),{recursive:true,force:true});
      journal=new WorldJournal(dir,worldKey);
      await journal.loadWorld();
      expect(sorted(await journal.cells(keys,1))).toEqual(sorted(records));
    }
  }finally{await journal.close();rmSync(dir,{recursive:true,force:true});}
});

it('freezes a multi-page island at one cursor while saving overlapping digs and inventory',async()=>{
  const {terrainRecord}=await import('../shared/terrain-volume');
  const {emptyInventory,addItems}=await import('../shared/inventory');
  const dir=mkdtempSync(join(tmpdir(),'ground-snapshot-'));
  const worldKey='cutover-test';
  let journal=new WorldJournal(dir,worldKey);
  const cell=(n:number,revision:number)=>{
    const r=terrainRecord([4+n%20,0,4+Math.floor(n/20)],
      ()=>({height:.84,normal:[0,1,0]}),()=>[1,0,0,0,0,0,0,0]);
    r.volume.soil=new Int16Array([0,1,n+revision]);
    r.revision=revision;
    return r;
  };
  const page=(revision:number,solids:ReturnType<typeof cell>[])=>({revision,solids,leveling:[],removedBuilds:[],openings:[]});
  try{
    await journal.loadWorld();
    const records=Array.from({length:300},(_,i)=>cell(i,1));
    await journal.append({kind:'edit',patch:page(1,records)});
    const inventory=(count:number)=>({id:'settler',state:addItems(emptyInventory(),'wood',count)!});
    await journal.append({kind:'inventory',inventory:inventory(1)});
    const checkpoint=journal.checkpoint([]);
    await Promise.all([
      journal.append({kind:'edit',patch:page(2,[cell(299,2)])}),
      journal.append({kind:'edit',patch:page(3,[cell(299,3),cell(300,1)])}),
      journal.append({kind:'inventory',inventory:inventory(3)}),
      checkpoint
    ]);
    await journal.close();
    journal=new WorldJournal(dir,worldKey);
    const raw=await journal.load();
    const chunks=raw.filter(c=>c.patch?.revision===1);
    expect(chunks.length).toBeGreaterThan(3);
    const frozen=chunks.flatMap(c=>c.patch!.solids);
    expect(frozen).toHaveLength(300);
    expect(frozen.at(-1)).toEqual(records.at(-1));
    expect(raw.filter(c=>c.inventory).map(c=>c.inventory)).toEqual([inventory(1),inventory(3)]);
    await journal.close();
    rmSync(join(dir,'cells'),{recursive:true,force:true});
    journal=new WorldJournal(dir,worldKey);
    const loaded=await journal.loadWorld();
    expect(loaded.filter(c=>c.inventory).map(c=>c.inventory)).toEqual([inventory(3)]);
    const restored=await journal.cells(['0:0'],3);
    expect(restored).toHaveLength(301);
    expect(restored.find(r=>r.id===records[299].id)).toEqual(cell(299,3));
    expect(restored.find(r=>r.id===cell(300,1).id)).toEqual(cell(300,1));
  }finally{await journal.close();rmSync(dir,{recursive:true,force:true});}
},20000);
