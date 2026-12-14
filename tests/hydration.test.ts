import {it,expect} from 'vitest';
import {BuildStore} from '../server/build-store';
import {DestructionStore} from '../server/destruction-store';
import {physicsTiles} from '../server/terrain-window';
import type {SolidRecord} from '../shared/destruction';

const config={seed:'hydration',islandSizeMeters:1024};
it('shares overlapping reads across a landing party and preserves a stroke made while loading',async()=>{
  const builds=new BuildStore(config);
  const old=builds.scene.savedGround([0,2,1,1,new Int16Array([0,1,15])]);
  const live=builds.scene.savedGround([0,2,1,2,new Int16Array([0,1,31])]);
  const requests:string[]=[],cells:string[]=[];
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const edits=new DestructionStore(builds,{
    append:async()=>{},
    loadTerrain:async keys=>{requests.push(...keys);await gate;return keys.includes('0:0')?[old]:[];},
    loadCells:async keys=>{cells.push(...keys);await gate;return [];}
  });
  try{
    const pending=Array.from({length:32},(_,i)=>edits.hydrateNear(i,0));
    builds.scene.applyRecord(live);
    release();
    await Promise.all(pending);
    const allTiles=new Set(pending.flatMap((_,i)=>physicsTiles(i,0)));
    expect(requests).toHaveLength(allTiles.size);
    expect(new Set(requests)).toEqual(allTiles);
    expect(cells).toHaveLength(9);
    expect(builds.scene.edits.get(live.id)).toBe(live);
    await edits.hydrateNear(0,0);
    expect(requests).toHaveLength(allTiles.size);
  }finally{release();edits.dispose();}
});

it('does not mark failed buckets loaded and allows the entire group to retry',async()=>{
  const builds=new BuildStore(config);
  const calls:string[][]=[];
  const edits=new DestructionStore(builds,{
    append:async()=>{},
    loadCells:async (keys):Promise<SolidRecord[]>=>{
      calls.push(keys);
      if(calls.length===1)throw Error('interrupted read');
      return [];
    }
  });
  try{
    const a=edits.hydrateCells(['0:0','0:1']),b=edits.hydrateCells(['0:0'],true);
    expect((await Promise.allSettled([a,b])).map(v=>v.status)).toEqual(['rejected','rejected']);
    await edits.hydrateCells(['0:0','0:1']);
    await edits.hydrateCells(['0:0'],true);
    expect(calls).toEqual([['0:0','0:1'],['0:0','0:1']]);
  }finally{edits.dispose();}
});
