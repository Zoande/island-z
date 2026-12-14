import {Peer} from './loopback-peer';
import {createWorldServer} from '../server/app';
import {addItems,emptyInventory} from '../shared/inventory';
import type {AddressInfo} from 'node:net';
import {buildCell} from '../shared/object-registry';
/** A returning party at a worked shoreline. Own every file in a temporary
 * save, including the derived cell cache that is discarded before restart. */
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {BuildStore} from '../server/build-store';
import {WorldJournal} from '../server/journal';
import {WorldRuntime} from '../server/world-runtime';
import {compactGround,type SavedGround} from '../shared/terrain-stroke';
import {groundSamples,GRID,LAYER,packGround,SIDE,terrainQuantize} from '../shared/terrain-field';
import {solidCells,type SolidRecord} from '../shared/destruction';
import {groundTile,parentCell} from '../shared/ground-regions';
import type {GroundCursor,GroundBatch} from '../server/ground-stream';
import {END_REGION,readRegionPages} from '../shared/region-pages';
import {encodeMessage,PROTOCOL_VERSION} from '../shared/network';
import {worldSpawn} from '../shared/spawn';

const readers=Number(process.argv.find(a=>a.startsWith('--readers='))?.split('=')[1]??0);
assert(Number.isInteger(readers)&&readers>=0&&readers<=32);
const tiled=readers>0||process.argv.includes('--tiled');
const digger='settlement-digger-001';
const trust=process.argv.includes('--trust');
const cells=Number(process.argv.find(a=>a.startsWith('--cells='))?.split('=')[1]??4096);
assert(Number.isInteger(cells)&&cells>=128&&cells<=65536);
const config={seed:'island-z',islandSizeMeters:4096,generatorVersion:'island-v9'} as const;
const store=new BuildStore(config),{scene,worldKey}=store;
const [px,,pz]=worldSpawn(scene);
const side=Math.ceil(Math.sqrt(cells));
const expected=new Map<string,SavedGround>();
const keys=new Set<string>(),tiles=new Set<string>();
const rounded=(n:number)=>Math.round(n*10)/10;
const dir=mkdtempSync(join(tmpdir(),'island-settlement-'));
const journal=new WorldJournal(dir,worldKey);
const info:Record<string,number>={cells};
const record=(i:number)=>{
  const x=Math.floor(px)+i%side-Math.floor(side/2);
  const z=Math.floor(pz)-5-Math.floor(i/side);
  const h=scene.terrain(x+.5,z+.5).height;
  const r=scene.terrainRecord([x,Math.floor(h-.11),z]);
  const v=groundSamples(r.source,r.volume).slice();
  // Varied 42 to 59 cm scoops on the real island field. Stay inside the
  // shared border to generate a deterministic number of distinct cells.
  const radius=.21+i%18*.005;
  for(let y=1;y<GRID;y++)for(let j=3;j<=13;j++)for(let k=3;k<=13;k++){
    const index=y*SIDE+j*LAYER+k;
    const d=Math.hypot(j/GRID-.5,k/GRID-.5,y/GRID+r.prop.y-h);
    v[index]=Math.max(v[index],terrainQuantize(radius-d));
  }
  r.volume.soil=packGround(r.source,v);r.revision=1;
  for(const key of solidCells(r))keys.add(key);
  tiles.add(groundTile(x,z));
  expected.set(r.id,compactGround([r]).ground[0]);
  return r;
};
const commit=(solids:SolidRecord[],revision:number)=>journal.append({kind:'edit',
  patch:{revision,solids,removedBuilds:[],leveling:[],openings:[]}});
let runtime:WorldRuntime|undefined,open=false;
try{
  await journal.loadWorld();open=true;
  if(readers)await journal.append({kind:'inventory',inventory:{id:digger,state:addItems(emptyInventory(),'shovel',1)!}});
  const seeded=performance.now();
  for(let start=0;start<cells;start+=64){
    await commit(Array.from({length:Math.min(64,cells-start)},(_,i)=>record(start+i)),start+1);
  }
  info.seedMs=rounded(performance.now()-seeded);
  const saving=performance.now(),latencies:number[]=[];
  let done=false;
  const checkpoint=journal.checkpoint([]).finally(()=>{done=true;});
  let n=0;
  while(!done&&n<256){
    const changed=record(cells-1);
    changed.revision=2+n;
    expected.set(changed.id,compactGround([changed]).ground[0]);
    const t=performance.now();
    await commit([changed],cells+(++n));
    latencies.push(performance.now()-t);
    await delay(4);
  }
  await checkpoint;
  info.checkpointMs=rounded(performance.now()-saving);
  info.concurrentEdits=n;
  info.saveP95Ms=rounded(latencies.sort((a,b)=>a-b)[Math.floor(n*.95)]);
  const head=JSON.parse(readFileSync(join(dir,worldKey+'.world-head.json'),'utf8'));
  info.pages=head.pages;
  info.checkpointKB=Math.round(statSync(join(dir,worldKey+'.world-'+head.generation+'.snapshot')).size/1024);
  await journal.close();open=false;
  rmSync(join(dir,'cells'),{recursive:true,force:true});
  const first=performance.now();
  runtime=new WorldRuntime(config,dir,()=>{});
  await runtime.initialize();
  info.restartMs=rounded(performance.now()-first);
  const joined=performance.now();
  await runtime.join('test',{identity:'returning-player-001',nickname:'Digger',version:PROTOCOL_VERSION,compact:true});
  info.joinMs=rounded(performance.now()-joined);
  const loading=performance.now();
  const fields=tiled?[...tiles]:undefined;
  runtime.subscribe('test',[...keys],1,fields);
  const result=await runtime.baseline('test',[...keys],1);
  info.bytes=encodeMessage(result).length;
  info.resident=runtime.builds.scene.edits.size;
  info.colliders=[...runtime.builds.scene.edits.values()].filter(r=>!!runtime!.edits.collision(r.id)).length;
  let verificationMs=0;
  const verified=new Set<string>();
  const verify=(ground:SavedGround[])=>{
    const start=performance.now();
    for(const c of ground){
      const id='terrain:'+c.slice(0,3).join(':');
      assert(!verified.has(id));verified.add(id);
      assert.deepEqual(c,expected.get(id));
      if(!readers)expected.delete(id);
    }
    verificationMs+=performance.now()-start;
  };
  const attached=(result.edits as {ground:SavedGround[]}).ground;
  if(fields){
    assert.equal(attached.length,0);
    info.buildBytes=info.bytes;
    info.tiles=fields.length;info.groundPages=0;info.biggestPage=0;
    let cursor:GroundCursor|undefined;
    info.batches=0;
    async function* receive(){
      do{
        const batch:GroundBatch=await runtime!.fieldPages('test',fields!,1,cursor);
        info.batches++;
        yield* batch.pages;
        cursor=batch.next;
      }while(cursor);
    }
    const pages=receive();
    const stream=new ReadableStream<Uint8Array>({async pull(controller){
      const {done,value}=await pages.next();
      if(done){
        controller.enqueue(END_REGION);info.bytes+=4;controller.close();
      }else{
        controller.enqueue(value);info.bytes+=value.length;
        info.groundPages++;
        info.biggestPage=Math.max(info.biggestPage,value.length);
      }
    }});
    for await(const page of readRegionPages(stream))verify(page);
    assert(info.biggestPage<=192*1024+16);
  }else verify(attached);
  info.baselineMs=rounded(performance.now()-loading-verificationMs);
  info.verifyMs=rounded(verificationMs);
  assert.equal(verified.size,cells);
  assert(info.pages>1&&info.concurrentEdits>0);
  console.table(info);
  if(readers){
    await runtime.close();runtime=undefined;
    await downloadWhileDigging();
  }
}finally{
  if(open)await journal.close();
  if(runtime)await runtime.close();
  rmSync(dir,{recursive:true,force:true});
}

// Independent WebSocket sessions with real gzip HTTP streams and a durable
// shovel operation in the same area. Decode every page on the receiving side.
async function downloadWhileDigging(){
  const server=createWorldServer(config,{saveDirectory:dir,antiCheatEnabled:!trust});
  const peers:Peer[]=[];
  try{
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const host='127.0.0.1:'+(server.address() as AddressInfo).port;
    const origin='http://'+host;
    const region={cells:[...new Set([...keys,buildCell(px,pz)])],fields:[...new Set([...tiles,groundTile(px,pz+2)])]};
    region.cells=[...new Set([...region.cells,...region.fields.map(parentCell)])];
    const crew=Array.from({length:readers+1},()=>{
      const peer=new Peer('ws://'+host+'/api/events');peers.push(peer);return peer;
    });
    const [actor,...observers]=crew;
    await actor.enter(digger,trust,region);
    const joined=performance.now();
    await Promise.all(observers.map((p,i)=>p.enter('settlement-reader-'+i,trust,region)));
    const joinMs=rounded(performance.now()-joined);
    const aim=actor.aim(store,[0,-.8,.6],'stream-excavation-001');
    assert(aim,'Missing shovel target');
    const before=await (await fetch(origin+'/api/performance')).json();
    const start=performance.now();
    actor.maxGap=0;actor.snapshots=0;actor.previous=start;
    let firstMs=0,receipt:Promise<number>|undefined;
    const times=await Promise.all(observers.map(async peer=>{
      const session=(await peer.wait('hello')).message.connection;
      const params=new URLSearchParams({tiles:region.fields.join(','),session,generation:'1'});
      const res=await fetch(origin+'/api/ground?'+params,{headers:{'accept-encoding':'gzip'},signal:AbortSignal.timeout(120000)});
      assert(res.ok&&res.headers.get('content-encoding')==='gzip');
      const seen=new Set<string>();
      for await(const page of readRegionPages(res.body!)){
        if(!receipt){
          const sent=performance.now();
          firstMs=rounded(sent-start);
          receipt=actor.strike(aim.request).then(frame=>{
            assert(frame.message.result.ok,frame.message.result.error);
            return rounded(frame.at-sent);
          });
        }
        for(const cell of page as SavedGround[]){
          const id='terrain:'+cell.slice(0,3).join(':');
          // The live swing adds fresh cells on the other side of spawn.
          if(!expected.has(id))continue;
          assert(!seen.has(id));seen.add(id);
          assert.deepEqual(cell,expected.get(id));
        }
      }
      assert.equal(seen.size,cells);
      return rounded(performance.now()-start);
    }));
    assert(receipt);
    const receiptMs=await receipt;
    const events=await Promise.all(peers.map(p=>p.wait('world',aim.request.requestId)));
    assert(events.every(e=>e.message.excavation&&e.bytes<=2048));
    const after=await (await fetch(origin+'/api/performance')).json();
    const tickHz=rounded((after.tick-before.tick)*1000/(performance.now()-start));
    console.table({mode:trust?'trust':'strict',readers,joinMs,firstMs,downloadMs:Math.max(...times),cellsPerReader:cells,
      receiptMs,strokeBytes:events[0].bytes,peersObserved:events.length,tickHz,p95TickMs:rounded(after.p95TickMs),
      snapshots:actor.snapshots,maxGapMs:rounded(actor.maxGap)});
  }finally{
    for(const peer of peers)peer.socket.terminate();
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
}
