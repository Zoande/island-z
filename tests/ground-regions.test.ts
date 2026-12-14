import {physicsTiles,physicsTile,REFRESH_STEP} from '../server/terrain-window';
import {it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {groundTile,groundTiles,MAX_GROUND_TILES,parentCell} from '../shared/ground-regions';
import {buildCell} from '../shared/object-registry';
import {recordFor} from '../shared/destruction';
import {terrainRecord} from '../shared/terrain-volume';
import {WorldJournal} from '../server/journal';

it('covers every possible nearby cut through negative seams and cell borders',()=>{
  for(const [x,z]of [[0,0],[-512,.001],[215.6,-95.27],[1e7,-1e7]]){
    const tiles=new Set(groundTiles(x,z));
    expect(tiles.size).toBeLessThanOrEqual(MAX_GROUND_TILES);
    for(let i=0;i<180;i++){
      const u=x+Math.sin(i)*232,v=z+Math.cos(i)*232;
      const key=groundTile(u,v);
      expect(tiles.has(key)).toBe(true);
      expect(parentCell(key)).toBe(buildCell(u,v));
    }
  }
});

it('loads build silhouettes independently of nearby soil and exports each field exactly once',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'ground-tiles-'));
  let journal=new WorldJournal(dir,'tile-check');
  const cells=[-1,0,63,64,450].map(x=>{
    const r=terrainRecord([x,0,1],()=>({height:.84,normal:[0,1,0]}),()=>[1,0,0,0,0,0,0,0]);
    r.volume.soil=new Int16Array([0,1,x]);
    r.revision=1;
    return r;
  });
  const wall=recordFor('wall',{kind:'wall-wood',x:10,y:2,z:5,scale:1,variant:0,rotation:0},[]);
  const legacy=terrainRecord([20,1,0],()=>({height:1.55,normal:[0,1,0]}),()=>[1,0,0,0,0,0,0,0]);
  try{
    await journal.loadWorld();
    await journal.append({kind:'edit',patch:{revision:7,solids:[...cells,wall,legacy],leveling:[],openings:[],removedBuilds:[]}});
    await journal.checkpoint([]);
    await journal.close();
    journal=new WorldJournal(dir,'tile-check');
    await journal.loadWorld();
    expect((await journal.cells(['0:0'],7,'objects')).map(r=>r.id)).toEqual([wall.id,legacy.id]);
    expect(await journal.fields(['0:0'],6)).toEqual([]);
    expect(await journal.cells(['0:0'],7,'terrain')).toEqual(cells.slice(1,3));
    expect((await journal.fields(['-1:0','0:0','0:0'],7)).map(c=>c[0])).toEqual([-1,0,63]);
    expect((await journal.fields(['0:0'],7,true)).map(c=>c[0])).toEqual([0]);
    expect((await journal.fields(['-1:0','3:0'],7,true)).map(c=>c[0])).toEqual([-1,63]);
    expect(await journal.fields(['1:0'],7)).toEqual([[64,0,1,1,cells[3].volume.soil]]);
    expect(await journal.cells(['0:0'],7)).toHaveLength(7);
  }finally{await journal.close();rmSync(dir,{recursive:true,force:true});}
});

it('keeps a full sprint and tool reach loaded even just before the next refresh',()=>{
  for(const [x,z]of [[0,0],[-512,.001],[215.6,-95.27],[1e7,-1e7]]){
    const keys=new Set(physicsTiles(x,z));
    for(let i=0;i<180;i++){
      const radius=REFRESH_STEP+21;
      expect(keys.has(physicsTile(x+Math.sin(i)*radius,z+Math.cos(i)*radius))).toBe(true);
    }
    expect(keys.has(physicsTile(x,z+63))).toBe(false);
  }
});
