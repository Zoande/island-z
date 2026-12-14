import {it,expect} from 'vitest';
import {WorldRuntime} from '../server/world-runtime';
import {PROTOCOL_VERSION} from '../shared/network';
import {addItems,countItem,emptyInventory} from '../shared/inventory';
import {CHARACTER} from '../shared/character';
import {buildCell} from '../shared/object-registry';
import type {Point3} from '../shared/rocks';

it('uses the owned tool, protects occupants, charges one backfill and deduplicates retries',async()=>{
  const events:any[]=[];
  const runtime=new WorldRuntime({seed:'terrain-loot-integration',islandSizeMeters:1024},undefined,(_c,m)=>events.push(m),false);
  try{
    await runtime.initialize();
    clearInterval(runtime['timer']);
    await runtime.join('one',{version:PROTOCOL_VERSION,identity:'terrain-tools-browser-01',nickname:'Miner',compact:true});
    const session=runtime.sessions.get('one')!,scene=runtime.builds.scene;
    const [x,y,z]=session.character.feet,eye:Point3=[x,y+CHARACTER.eyeHeight,z],direction:Point3=[0,-.8,-.6];
    runtime.subscribe('one',[buildCell(x,z)],1);
    const send=async(action:string,id:string,slot=0)=>{
      const hit=scene.raycast(eye,direction,4,false,true);
      expect(hit?.solid?.prop.kind).toBe('terrain');
      const request={requestId:id,action,worldKey:runtime.builds.worldKey,targetId:hit!.solid!.id,
        targetRevision:hit!.solid!.record!.revision,direction,slot,tool:'pickaxe'};
      runtime.command('one',{kind:'action',inputSeq:0,request});
      await session.commands;
      const receipt=events.find(e=>e.type==='receipt'&&e.id===id);
      return {request,hit:hit!,result:receipt.result,excavation:events.find(e=>e.patch?.actionId===id)?.excavation};
    };
    expect((await send('fill','missing-material')).result.ok).toBe(false);
    session.inventory=addItems(addItems(emptyInventory(),'shovel',1)!,'dirt',4)!;
    expect((await send('fill','unchanged-fill')).result.code).toBe('unchanged');
    expect(countItem(session.inventory,'dirt')).toBe(4);
    const shovel=await send('cut','shovel-dig');
    expect(shovel.result.ok).toBe(true);
    expect(shovel.excavation.brush.profile).toBe('scoop');
    expect(shovel.excavation.brush.radius).toBeGreaterThan(.4);
    const available=countItem(session.inventory,'dirt');
    const [hx,hy,hz]=shovel.hit.point;
    runtime.edits.updateActor('other',[hx,hy-.4,hz]);
    const occupied=await send('fill','occupied-fill');
    expect(occupied.result.code).toBe('occupied');
    expect(countItem(session.inventory,'dirt')).toBe(available);
    runtime.edits.actors.delete('other');
    const fill=await send('fill','backfill-test',1);
    expect(fill.result.ok).toBe(true);
    expect(fill.excavation.fill).toBe(true);
    expect(countItem(session.inventory,'dirt')).toBe(available-1);
    runtime.command('one',{kind:'action',inputSeq:0,request:fill.request});
    await session.commands;
    expect(countItem(session.inventory,'dirt')).toBe(available-1);
    expect(runtime.edits.revision).toBe(2);
    const hand=await send('cut','empty-slot',8);
    expect(hand.excavation.brush.radius).toBeLessThan(.2);
  }finally{await runtime.close();}
},30000);
