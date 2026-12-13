import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it,expect} from 'vitest';
import {resolveWorld,worldKey} from '../server/world-version';
import {WorldJournal,type WorldCommit} from '../server/journal';
import {BuildStore} from '../server/build-store';
import {parseWorldConfig} from '../shared/config';
import {emptyInventory,addItems} from '../shared/inventory';

const defaults={seed:'island-z',islandSizeMeters:30720};
const classic={...defaults,generatorVersion:'island-v8'} as const;

it('preserves the original 30 km terrain, natural identity and journal key',()=>{
  const store=new BuildStore(parseWorldConfig(classic));
  expect(store.worldKey).toBe('5ead4bf3cc214e476e2ca61f');
  expect(store.scene.world.height(2331,802)).toBeCloseTo(559.0576832772473,8);
  expect(store.scene.world.height(2457.6,11203)).toBeCloseTo(-4.8905606288004675,8);
  expect(store.scene.world.treeCandidate(204,933)).toMatchObject({
    kind:'birch',variant:3,x:2252.992677961686,z:10265.13985777453,
  });
});

it('discovers a classic journal before and after checkpoint and never copies it onto new terrain',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'island-pinned-'));
  const journal=new WorldJournal(dir,worldKey(classic));
  try{
    expect(resolveWorld(defaults,dir).generatorVersion).toBe('island-v9');
    await journal.load();
    const commit:WorldCommit={kind:'inventory',inventory:{id:'saved-player',state:addItems(emptyInventory(),'wood',8)!}};
    await journal.append(commit);
    expect(resolveWorld(defaults,dir)).toEqual(classic);
    await journal.checkpoint([commit]);
    await journal.close();
    const restored=resolveWorld(defaults,dir);
    expect(restored).toEqual(classic);
    const fresh=resolveWorld({...defaults,generatorVersion:'island-v9'},dir);
    expect(worldKey(fresh)).not.toBe(worldKey(restored));
    expect(resolveWorld({...defaults,seed:'another'},dir).generatorVersion).toBe('island-v9');
    const again=new WorldJournal(dir,new BuildStore(restored).worldKey);
    try{expect(await again.load()).toContainEqual(commit);}finally{await again.close();}
  }finally{await journal.close();rmSync(dir,{recursive:true,force:true});}
});

it('rejects unknown versions instead of stamping a new world over them',()=>{
  expect(()=>resolveWorld({...defaults,generatorVersion:'future'})).toThrow(/Unsupported/);
});
