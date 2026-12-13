import {readCrew,type Roster} from '../shared/crew-pack';
import {replayGround,restoreGround} from '../shared/terrain-stroke';
/** Real loopback WebSockets and isolated durable saves. No GPU or running server needed. */
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, mkdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocket} from 'ws';
import {createWorldServer} from '../server/app';
import {emptyInventory,addItems} from '../shared/inventory';
import {swingInterval,workTool} from '../shared/tools';
import {WorldJournal} from '../server/journal';
import {BuildStore} from '../server/build-store';
import {encodeMessage, decodeMessage, PROTOCOL_VERSION} from '../shared/network';
import {CHARACTER} from '../shared/character';
import {buildCell} from '../shared/object-registry';
import type {Point3} from '../shared/rocks';
import type {SolidRecord, WorldAction} from '../shared/destruction';

const config = {seed:'two-client-trust-check', islandSizeMeters:1024};
const enforce = process.argv.includes('--check');
const report: unknown[] = [];
const option=(name:string)=>process.argv.find(v=>v.startsWith('--'+name+'='))?.split('=')[1];
const tool=option('tool')??'hands',rounds=Number(option('rounds')??1);
assert(tool==='hands'||tool==='shovel'||tool==='pickaxe','Use --tool=hands, shovel or pickaxe');
assert(Number.isInteger(rounds)&&rounds>=1&&rounds<=12,'Use --rounds=1 through --rounds=12');
const crew=process.argv.includes('--full-poses')||process.argv.includes('--legacy')?undefined:1;
const movement=process.argv.includes('--legacy')?undefined:1;
const identity=(n:number)=>'digger-shore-'+String(n).padStart(4,'0');

type Frame = {at:number; bytes:number; message:any};
class Peer {
  roster?:Roster;
  snapshotBytes=0; snapshots=0; previous=0; maxGap=0;
  frames: Frame[] = [];
  welcome!: {id:string; state:{feet:Point3}; antiCheatEnabled:boolean};
  socket: WebSocket;
  constructor(url:string) {
    this.socket = new WebSocket(url);
    this.socket.on('message', data => {
      const bytes = new Uint8Array(data as Buffer);
      const at = performance.now(), message = decodeMessage(bytes,32*1024*1024);
      if(message.type==='roster'){this.roster=message;this.snapshotBytes+=bytes.length;return;}
      if(message.type==='players'){
        if(message.rows)readCrew(this.roster,message);
        if(this.previous)this.maxGap=Math.max(this.maxGap,at-this.previous);
        this.previous=at;this.snapshotBytes+=bytes.length;this.snapshots++;
      }
      else this.frames.push({at,bytes:bytes.length,message});
    });
  }
  send(m:unknown) { this.socket.send(encodeMessage(m)); }
  async wait(type:string, id?:string) {
    const end = performance.now()+20_000;
    while (performance.now()<end) {
      const result = this.frames.find(({message:m}) => m.type===type && (!id || (m.id??m.patch?.actionId)===id));
      if (result) return result;
      if (this.socket.readyState===WebSocket.CLOSED) throw Error('Socket closed waiting for '+type);
      await delay(5);
    }
    throw Error('Timeout waiting for '+type+' '+id);
  }
  async enter(identity:string, trust:boolean) {
    await this.wait('hello');
    this.send({type:'join',compact:true,movement,crew,version:PROTOCOL_VERSION,identity,nickname:identity});
    this.welcome = (await this.wait('welcome')).message;
    assert.equal(this.welcome.antiCheatEnabled,!trust);
    assert.equal((this.welcome as {crew?:number}).crew,crew);
    const [x,,z] = this.welcome.state.feet;
    this.send({type:'subscribe',cells:[buildCell(x,z)],generation:1});
    await this.wait('subscribed');
  }
  aim(store:BuildStore,direction:Point3,requestId:string) {
    const feet=this.welcome.state.feet, eye:Point3=[feet[0],feet[1]+CHARACTER.eyeHeight,feet[2]];
    const hit=store.scene.raycast(eye,direction,4,false,true);
    if (hit?.solid?.prop.kind!=='terrain') return;
    const targetId=hit.solid.id;
    const request:WorldAction={requestId,worldKey:store.worldKey,sessionId:this.welcome.id,targetId,
      targetRevision:store.scene.edits.get(targetId)?.revision??0,action:'cut',eye,feet,direction};
    return {point:hit.point,request};
  }
  strike(request:WorldAction) {
    this.send({type:'command',kind:'action',inputSeq:0,request});
    return this.wait('receipt',request.requestId);
  }
}

async function run(trust:boolean, concurrent:boolean) {
  const directory=mkdtempSync(join(tmpdir(),'island-excavation-'));
  const server=createWorldServer(config,{saveDirectory:directory,antiCheatEnabled:!trust});
  const clients:Peer[]=[];
  try {
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='ws://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/events';
    for (const name of ['alpha','bravo']) {
      const peer=new Peer(base);clients.push(peer);
      await peer.enter('two-client-'+name+'-0001',trust);
    }
    const [a,b]=clients, store=new BuildStore(config),mode=trust?'trust':'strict';
    if (concurrent) {
      const [left,right]=clients.map((peer,p)=>Array.from({length:24},(_,i)=>{
        const angle=i*Math.PI/12;
        return peer.aim(store,[Math.sin(angle)*.6,-.8,Math.cos(angle)*.6],'paired-test-'+p);
      }).filter(v=>v!==undefined));
      const pairs=left.flatMap(x=>right.map(y=>({x,y,d:Math.hypot(...x.point.map((v,i)=>y.point[i]-v))})))
        .filter(({x,y,d})=>x.request.targetId!==y.request.targetId&&d>.8).sort((a,b)=>a.d-b.d);
      const {x,y,d}=pairs[0];
      const results=await Promise.all([a.strike(x.request),b.strike(y.request)]);
      const outcomes=results.map(r=>r.message.result.ok?'accepted':r.message.result.code);
      report.push({mode,concurrent:true,separation:d,outcomes});
      if(enforce)assert.deepEqual(outcomes,['accepted','accepted']);
      return;
    }
    const directions:Point3[]=[[0,-.8,-.6],[.6,-.8,0],[0,-.8,.6],[-.6,-.8,0]];
    for (const [i,direction] of directions.entries()) {
      const id='test-ground-'+i,hit=a.aim(store,direction,id);
      assert(hit,'Expected diggable ground for stroke '+i);
      const start=performance.now();
      const receipt=await a.strike(hit.request);
      assert(receipt.message.result.ok,mode+' strike '+i+': '+receipt.message.result.error);
      const [owner,peer]=await Promise.all([a.wait('world',id),b.wait('world',id)]);
      assert.deepEqual(owner.message.patch,peer.message.patch);
      assert.deepEqual(owner.message.excavation,peer.message.excavation);
      const records:SolidRecord[]|null=peer.message.excavation
        ?replayGround(peer.message.excavation,p=>store.scene.terrainRecord(p)):peer.message.patch.solids;
      assert(records?.length,'Peer did not converge');
      for(const r of records)store.scene.applyRecord(r);
      report.push({mode,stroke:i,tick:owner.message.tick,bytesPerPeer:peer.bytes,ownerMs:Math.round(owner.at-start),
        peerMs:Math.round(peer.at-start),receiptMs:Math.round(receipt.at-start)});
      if(enforce)assert(peer.bytes<=2048,'Expected a compact terrain operation');
      await delay(300);
    }
  } finally {
    for(const c of clients)c.socket.terminate();
    server.closeAllConnections();
    await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
    rmSync(directory,{recursive:true,force:true});
  }
}
/** Many diggers, same streaming region. Measure delivered events on every
 * connection and check a late joiner's baseline against replay. */
async function crowd(players:number,trust:boolean){
  assert(Number.isInteger(players)&&players>=2&&players<=40,'Use --players=2 through --players=40');
  const directory=mkdtempSync(join(tmpdir(),'island-excavation-'));
  const store=new BuildStore(config);
  if(tool!=='hands'){
    const saves=new WorldJournal(directory,store.worldKey);
    await saves.loadWorld();
    for(let i=1;i<=players;i++){
      await saves.append({kind:'inventory',inventory:{id:identity(i),state:addItems(emptyInventory(),tool,1)!}});
    }
    await saves.close();
  }
  const server=createWorldServer(config,{saveDirectory:directory,antiCheatEnabled:!trust});
  const clients:Peer[]=[];
  try{
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const host='127.0.0.1:'+(server.address() as AddressInfo).port;
    const enter=async()=>{
      const peer=new Peer('ws://'+host+'/api/events');clients.push(peer);
      await peer.enter(identity(clients.length),trust);
      return peer;
    };
    for(let i=0;i<players;i++)await enter();
    await delay(350);
    // Keep this process available to deliver socket events. Pre-plan each
    // direction on the pristine map (the server re-aims on fresh terrain),
    // then do the expensive local mesh/soil validation after timing.
    const aims=Array.from({length:rounds},(_,round)=>clients.map((peer,i)=>{
        const id='simultaneous-dig-'+i+'-'+round;
        for(let attempt=0;attempt<24;attempt++){
          const a=(round*5+attempt)*Math.PI/12;
          const aim=peer.aim(store,[Math.sin(a)*.6,-.8,-Math.cos(a)*.6],id);
          if(aim)return aim.request;
        }
        throw Error('Missing ground at spawn '+i);
      }));
    const performanceURL='http://'+host+'/api/performance';
    const before=await (await fetch(performanceURL)).json();
    const latency:number[]=[],p95ByRound:number[]=[];
    const sortedP95=(values:number[])=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1];
    let start=0,next=0;
    for(let round=0;round<rounds;round++){
      const strikes=aims[round];
      if(next>performance.now())await delay(next-performance.now());
      const now=performance.now();
      if(!round){
        start=now;
        for(const c of clients){c.snapshotBytes=0;c.snapshots=0;c.maxGap=0;c.previous=now;}
      }
      next=now+swingInterval(workTool(tool))+80;
      const replies=await Promise.all(clients.map((p,i)=>p.strike(strikes[i])));
      const times=replies.map(r=>Math.round(r.at-now));
      p95ByRound.push(sortedP95(times));latency.push(...times);
      assert(replies.every(r=>r.message.result.ok),'Rejected '+JSON.stringify(replies.filter(r=>!r.message.result.ok).map(r=>r.message.result.error)));
      const events=clients[0].frames.filter(f=>f.message.excavation).slice(players*round);
      assert.equal(events.length,players,'World event must precede receipt');
    }
    latency.sort((a,b)=>a-b);
    const total=rounds*players;
    await delay(1200);
    const after=await (await fetch(performanceURL)).json();
    const seconds=(performance.now()-start)/1000;
    if(process.argv.includes('--stages'))console.table(after.stages);
    const {snapshotBytes,snapshots}=clients[0];
    for(const c of clients){
      const events=c.frames.filter(f=>f.message.excavation);
      assert.equal(events.length,total,'Missed a dig');
      assert.deepEqual(events.map(f=>f.message.patch.revision),Array.from({length:total},(_,i)=>before.revision+i+1));
      assert(c.snapshots>0,'Movement snapshots stopped');
    }
    const events=clients[0].frames.filter(f=>f.message.excavation);
    const maxSnapshotGapMs=Math.round(Math.max(...clients.map(c=>c.maxGap)));
    if(enforce)assert(events.every(e=>e.bytes<=2048),'Expected compact terrain operations');
    for(const e of events){
      const records=replayGround(e.message.excavation,p=>store.scene.terrainRecord(p));
      assert(records?.length,'Could not reconstruct an excavation');
      for(const r of records)store.scene.applyRecord(r);
    }
    const [x,,z]=clients[0].welcome.state.feet;
    const observer=await enter();
    const connection=(await observer.wait('hello')).message.connection;
    const cell=buildCell(x,z);
    const response=await fetch('http://'+host+'/api/builds?'+new URLSearchParams({session:connection,cells:cell,generation:'1'}));
    assert(response.ok,'Late-join region request failed');
    const baseline=new Uint8Array(await response.arrayBuffer());
    const snapshot=decodeMessage(baseline,32*1024*1024);
    const pristine=new BuildStore(config);
    snapshot.edits.solids.push(...restoreGround(snapshot.edits.ground,p=>pristine.scene.terrainRecord(p)));
    assert.equal(snapshot.edits.solids.length,store.scene.edits.size);
    for(const r of snapshot.edits.solids){
      const expected=store.scene.edits.get(r.id);
      assert.equal(expected?.revision,r.revision);
      assert.deepEqual(expected?.source,r.source);
      assert.deepEqual(expected?.volume.soil,r.volume.soil);
    }
    report.push({players,tool,mode:trust?'trust':'strict',accepted:total,
      medianMs:latency[Math.floor(total/2)],p95Ms:sortedP95(latency),
      coldP95Ms:p95ByRound[0],maxSnapshotGapMs,
      ...(rounds>1?{warmP95Ms:Math.max(...p95ByRound.slice(1))}:{}),
      p95TickMs:+after.p95TickMs.toFixed(2),tickHz:+((after.tick-before.tick)/seconds).toFixed(1),
      snapshotsHz:+(snapshots/seconds).toFixed(1),snapshotKBps:Math.round(snapshotBytes/seconds/1000),
      meanBytes:Math.round(events.reduce((n,f)=>n+f.bytes,0)/total),lateJoinBytes:baseline.length});
  }finally{
    for(const c of clients)c.socket.terminate();
    server.closeAllConnections();
    await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
    rmSync(directory,{recursive:true,force:true});
  }
}
const count=option('players');
const modes=process.argv.includes('--trust')?[true]:process.argv.includes('--strict')?[false]:[false,true];
if(count)for(const trust of modes)await crowd(Number(count),trust);
else for(const trust of modes)for(const concurrent of [false,true])await run(trust,concurrent);
console.table(report);
mkdirSync('artifacts',{recursive:true});
writeFileSync(count?'artifacts/excavation-'+count+'.json':'artifacts/excavation.json',JSON.stringify(report,null,2));
