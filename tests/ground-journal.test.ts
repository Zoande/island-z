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
