import {describe,it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WorldRuntime} from '../server/world-runtime';
import {BuildStore} from '../server/build-store';
import {DestructionStore} from '../server/destruction-store';
import {validBuildObject,type BuildObject} from '../shared/object-registry';
import {emptyChest,validChest,type TransferRequest} from '../shared/storage';
import {emptyInventory,addItems,countItem,transferStack} from '../shared/inventory';
import {PROTOCOL_VERSION} from '../shared/network';
import type {WorldCommit} from '../server/journal';

const config={seed:'yard',islandSizeMeters:1024};
const chest=(y=0):BuildObject=>({id:'cabin-chest',definitionId:'sea-chest',variant:0,position:[0,y,0],rotation:0,normal:[0,1,0],support:{kind:'terrain'}});
const command=(packRevision=1,chestRevision=0,count=5):TransferRequest=>({
  requestId:crypto.randomUUID(),operation:'store',chestId:'cabin-chest',slot:0,item:'wood',count,packRevision,chestRevision
});
function flatten(builds:BuildStore){
  builds.scene.terrain=()=>({height:0,normal:[0,1,0]});
  builds.scene.naturalAt=()=>[];
}
describe('persistent shared storage',()=>{
  it('moves exact quantities without mutating either input, breaking tool limits or using offhand slots',()=>{
    const pack=addItems(emptyInventory(),'wood',99)!,chest=emptyChest();
    const moved=transferStack(pack,chest,command())!;
    expect(moved.pack.slots[0]?.count).toBe(94);
    expect(moved.chest.slots[0]?.count).toBe(5);
    expect(chest.slots[0]).toBeNull();
    expect(countItem(pack,'wood')).toBe(99);
    for(const override of [{slot:29},{slot:-1},{count:NaN},{count:0},{count:1.5},{item:'dirt'},{packRevision:8},{chestRevision:7},{count:100}]){
      expect(transferStack(pack,chest,{...command(),...override})).toBeNull();
    }
    const full={...chest,slots:chest.slots.map(()=>({item:'stone',count:100}))};
    expect(transferStack(pack,full,command())).toBeNull();
    expect(validChest({...full,slots:full.slots.slice(1)})).toBe(false);
    expect(validBuildObject({...chestObject,storage:full})).toBe(true);
  });
  const chestObject=chest();
  it('never applies a failed save, and requires line of sight',async()=>{
    const builds=new BuildStore(config);flatten(builds);builds.accept(chest());
    const edits=new DestructionStore(builds,{append:async()=>{throw Error('Storage unavailable');}});
    const pack=addItems(emptyInventory(),'wood',9)!;
    try{
      await expect(edits.transfer(command(),'one',[0,1.9,2],pack,'one')).rejects.toThrow('Storage unavailable');
      expect(builds.scene.placed.get('cabin-chest')!.object!.storage).toBeUndefined();
      builds.accept({...chest(),id:'partition',definitionId:'wall-wood',position:[0,0,1]});
      await expect(edits.transfer(command(),'one',[0,1.9,2],pack,'one')).rejects.toThrow('within 3 m');
    }finally{edits.dispose();}
  });
  it('lands with its contents intact when the supporting floor is dismantled',async()=>{
    const builds=new BuildStore(config);flatten(builds);
    const floor:BuildObject={...chest(1.05),id:'shelf-floor',definitionId:'floor-wood'};
    builds.accept(floor);builds.accept({...chest(1.25),support:{kind:'floor',id:floor.id,socket:'top'}});
    const commits:WorldCommit[]=[];
    const edits=new DestructionStore(builds,{append:async c=>{commits.push(c);}});
    try{
      const pack=addItems(emptyInventory(),'wood',5)!;
      await edits.transfer(command(),'one',[0,1.98,2],pack,'request');
      const dismantle=(targetId:string,y:number)=>edits.action({requestId:crypto.randomUUID(),sessionId:'one',action:'dismantle',tool:'hands',
        targetId,targetRevision:0,eye:[0,y,2],direction:[0,0,-1],feet:[0,0,2],worldKey:builds.worldKey});
      expect(await dismantle('cabin-chest',1.6)).toMatchObject({ok:false,code:'occupied'});
      expect(await dismantle(floor.id,1.13)).toMatchObject({ok:true});
      await edits.flushSupport();
      const landed=builds.scene.placed.get('cabin-chest')!.object!;
      expect(landed.position[1]).toBeCloseTo(0,1);
      expect(landed.storage!.slots[0]?.count).toBe(5);
      expect(commits.at(-1)?.patch?.objects?.[0]).toEqual(landed);
      const recovery=new DestructionStore(new BuildStore(config));
      try{
        for(const commit of commits)recovery.restore(commit);
        expect(recovery.builds.scene.placed.get(landed.id)?.object).toEqual(landed);
      }finally{recovery.dispose();}
    }finally{edits.dispose();}
  },20000);
  it('serializes competing withdrawals and restores inventory, chest and receipt after checkpoint',async()=>{
    const folder=mkdtempSync(join(tmpdir(),'shared-cargo-')),events:{connection:string;message:any}[]=[];
    const make=()=>new WorldRuntime(config,folder,(connection,message)=>events.push({connection,message}),false);
    let runtime=make();
    const start=async()=>{
      await runtime.initialize();clearInterval(runtime['timer']);flatten(runtime.builds);
      for(const name of ['Kip','Jo']){
        await runtime.join(name,{version:PROTOCOL_VERSION,identity:'island-keeper-player-'+name,nickname:name,compact:true});
        const s=runtime.sessions.get(name)!;
        s.character.spawn(name==='Kip'?.58:-.58,0,1.62);s.cells.add('0:0');
      }
    };
    const send=async(name:string,request:TransferRequest)=>{
      runtime.command(name,{kind:'transfer',inputSeq:0,request});
      await runtime.sessions.get(name)!.commands;
      return [...events].reverse().find(e=>e.connection===name&&e.message.id===request.requestId)?.message.result;
    };
    const wood=(name:string)=>countItem(runtime.sessions.get(name)!.inventory,'wood');
    try{
      await start();
      runtime.builds.accept(chest());
      runtime.sessions.get('Kip')!.inventory=addItems(emptyInventory(),'wood',6)!;
      const deposit=command();
      expect(await send('Kip',deposit)).toMatchObject({ok:true});
      expect(wood('Kip')).toBe(1);
      expect(events.some(e=>e.connection==='Jo'&&e.message.objects?.[0].storage?.revision===1)).toBe(true);
      const a={...command(2,1),operation:'take' as const},b={...command(0,1),operation:'take' as const};
      const results=await Promise.all([send('Kip',a),send('Jo',b)]);
      expect(results.filter(r=>r.ok)).toHaveLength(1);
      expect(wood('Kip')+wood('Jo')).toBe(6);
      const before=[wood('Kip'),wood('Jo')];
      await runtime.close();events.length=0;runtime=make();await start();
      const saved=runtime.builds.scene.placed.get('cabin-chest')!.object!;
      expect(saved.storage).toEqual({...emptyChest(),revision:2});
      expect([wood('Kip'),wood('Jo')]).toEqual(before);
      const repeat=results[0].ok?await send('Kip',a):await send('Jo',b);
      expect(repeat.ok).toBe(true);
      expect([wood('Kip'),wood('Jo')]).toEqual(before);
    }finally{await runtime.close();rmSync(folder,{recursive:true,force:true});}
  },45000);
});
