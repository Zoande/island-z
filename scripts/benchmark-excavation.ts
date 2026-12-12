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
import {BuildStore} from '../server/build-store';
import {encodeMessage, decodeMessage, PROTOCOL_VERSION} from '../shared/network';
import {CHARACTER} from '../shared/character';
import {buildCell} from '../shared/object-registry';
import type {Point3} from '../shared/rocks';
import type {SolidRecord, WorldAction} from '../shared/destruction';

const config = {seed:'two-client-trust-check', islandSizeMeters:1024};
const enforce = process.argv.includes('--check');
const report: unknown[] = [];
type Frame = {at:number; bytes:number; message:any};
class Peer {
  snapshotBytes=0; snapshots=0;
  frames: Frame[] = [];
  welcome!: {id:string; state:{feet:Point3}; antiCheatEnabled:boolean};
  socket: WebSocket;
  constructor(url:string) {
    this.socket = new WebSocket(url);
    this.socket.on('message', data => {
      const bytes = new Uint8Array(data as Buffer);
      const at = performance.now(), message = decodeMessage(bytes,32*1024*1024);
      if(message.type==='players'){this.snapshotBytes+=bytes.length;this.snapshots++;}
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
    this.send({type:'join',compact:true,version:PROTOCOL_VERSION,identity,nickname:identity});
    this.welcome = (await this.wait('welcome')).message;
    assert.equal(this.welcome.antiCheatEnabled,!trust);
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
  const server=createWorldServer(config,{saveDirectory:directory,antiCheatEnabled:!trust});
  const clients:Peer[]=[];
  try{
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const host='127.0.0.1:'+(server.address() as AddressInfo).port;
    const enter=async()=>{
      const peer=new Peer('ws://'+host+'/api/events');clients.push(peer);
      await peer.enter('digger-shore-'+String(clients.length).padStart(4,'0'),trust);
      return peer;
    };
    for(let i=0;i<players;i++)await enter();
    await delay(350);
    const store=new BuildStore(config);
    const strikes=clients.map((peer,i)=>{
      const aim=peer.aim(store,[0,-.8,-.6],'simultaneous-dig-'+i);
      assert(aim,'Missing ground at spawn '+i);
      return aim.request;
    });
    const performanceURL='http://'+host+'/api/performance';
    const before=await (await fetch(performanceURL)).json();
    for(const c of clients){c.snapshotBytes=0;c.snapshots=0;}
    const start=performance.now();
    const replies=await Promise.all(clients.map((p,i)=>p.strike(strikes[i])));
    const latency=replies.map(r=>Math.round(r.at-start)).sort((a,b)=>a-b);
    const accepted=replies.filter(r=>r.message.result.ok);
    assert.equal(accepted.length,players,JSON.stringify(replies.map(r=>r.message.result.error??'ok')));
    await delay(1200);
    const after=await (await fetch(performanceURL)).json();
    const seconds=(performance.now()-start)/1000;
    if(process.argv.includes('--stages'))console.table(after.stages);
    const {snapshotBytes,snapshots}=clients[0];
    for(const c of clients){
      const events=c.frames.filter(f=>f.message.excavation);
      assert.equal(events.length,players,'Missed a dig');
      assert.deepEqual(events.map(f=>f.message.patch.revision),Array.from({length:players},(_,i)=>before.revision+i+1));
      assert(c.snapshots>0,'Movement snapshots stopped');
    }
    const events=clients[0].frames.filter(f=>f.message.excavation);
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
    report.push({players,mode:trust?'trust':'strict',accepted:accepted.length,
      medianMs:latency[Math.floor(players/2)],p95Ms:latency[Math.ceil(players*.95)-1],
      p95TickMs:+after.p95TickMs.toFixed(2),tickHz:+((after.tick-before.tick)/seconds).toFixed(1),
      snapshotsHz:+(snapshots/seconds).toFixed(1),snapshotKBps:Math.round(snapshotBytes/seconds/1000),
      meanBytes:Math.round(events.reduce((n,f)=>n+f.bytes,0)/players),lateJoinBytes:baseline.length});
  }finally{
    for(const c of clients)c.socket.terminate();
    server.closeAllConnections();
    await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
    rmSync(directory,{recursive:true,force:true});
  }
}
const count=process.argv.find(v=>v.startsWith('--players='))?.split('=')[1];
if(count)for(const trust of [false,true])await crowd(Number(count),trust);
else for(const trust of [false,true])for(const concurrent of [false,true])await run(trust,concurrent);
console.table(report);
mkdirSync('artifacts',{recursive:true});
writeFileSync(count?'artifacts/excavation-'+count+'.json':'artifacts/excavation.json',JSON.stringify(report,null,2));
