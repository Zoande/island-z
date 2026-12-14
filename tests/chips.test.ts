import {it,expect} from 'vitest';
import {WorldRuntime} from '../server/world-runtime';
import {SparseVolume} from '../shared/volume';
import {axeOpening,trimOpening} from '../scripts/cutaway';
import {chipDelta,isChip,replayChips} from '../shared/chips';
import {decodeMessage,encodeMessage,PROTOCOL_VERSION} from '../shared/network';
import {sameSolidVolume,solidCells} from '../shared/destruction';
import {solidComponents} from '../shared/solid-components';
import type {BuildObject} from '../shared/object-registry';

it('removes detached chips once, keeps a repairable wall and replays a bounded update',async()=>{
  const messages=new Map<string,any>();
  const host=new WorldRuntime({seed:'cutaway',islandSizeMeters:1024},undefined,(id,m)=>{
    if(m.type==='world'&&m.patch)messages.set(id,m);
  });
  const wall:BuildObject={id:'wall-log',definitionId:'wall-log',position:[0,0,0],normal:[0,1,0],
    rotation:0,variant:0,support:{kind:'terrain'}};
  try{
    await host.initialize();clearInterval(host['timer']);
    const scene=host.builds.scene;
    scene.terrain=()=>({height:0,normal:[0,1,0]});scene.naturalAt=()=>[];
    const {record}=axeOpening(wall);
    const [main,...chips]=solidComponents(record.source,record.volume);
    expect(isChip(main,1)).toBe(false);
    expect(chips.length).toBeGreaterThan(10);
    for(const id of ['current','legacy']){
      await host.join(id,{version:PROTOCOL_VERSION,identity:'island-wall-player-'+id,nickname:id,compact:true,chips:id==='current'?1:undefined});
      host.sessions.get(id)!.cells=new Set(solidCells(record));
    }
    scene.add(wall);scene.applyRecord(record);
    host.edits['supportRequests'].set(wall.id,{action:'cut',requestId:'support-case',targetId:wall.id,
      sessionId:'chip-test',worldKey:host.builds.worldKey,targetRevision:record.revision,eye:[0,1.5,1],
      direction:[0,0,-1],feet:[0,0,1]});
    await host.edits.flushSupport();
    const current=scene.edits.get(wall.id)!;
    expect(current.revision).toBe(record.revision+1);
    expect(current.volume.mask).toBeUndefined();
    expect(solidComponents(current.source,current.volume)).toHaveLength(1);
    expect(scene.edits.size).toBe(1);
    const bytes=encodeMessage(messages.get('current')),delta=decodeMessage(bytes).chips;
    expect(bytes.byteLength).toBeLessThan(2048);
    expect(sameSolidVolume(replayChips(delta,record)!,current)).toBe(true);
    expect(sameSolidVolume(messages.get('legacy').patch.solids[0],current)).toBe(true);
    expect(replayChips(delta,current)).toBe(current);
    expect(chipDelta({...current,revision:current.revision+1})).toBeUndefined();
    expect(replayChips({...delta,hash:delta.hash^1},record)).toBeNull();
    expect(replayChips(delta)).toBeNull();
    expect(solidComponents(record.source,record.volume)).toHaveLength(chips.length+1);
    const trimmed=trimOpening(current);
    expect(trimmed.revision).toBeGreaterThan(current.revision);
    const field=new SparseVolume(trimmed.source,trimmed.volume,true);
    for(const y of [1.3,1.4,1.5,1.6])for(const x of [-.22,0,.22])
      expect(field.ray([x,y,.6],[0,0,-1],1.2)).toBeNull();
  }finally{await host.close();}
},30000);
