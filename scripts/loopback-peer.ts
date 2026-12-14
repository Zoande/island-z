import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocket} from 'ws';
import type {BuildStore} from '../server/build-store';
import {readCrew,type Roster} from '../shared/crew-pack';
import {encodeMessage,decodeMessage,PROTOCOL_VERSION} from '../shared/network';
import {CHARACTER} from '../shared/character';
import {buildCell} from '../shared/object-registry';
import type {Point3} from '../shared/rocks';
import type {WorldAction} from '../shared/destruction';

const crew=process.argv.includes('--full-poses')||process.argv.includes('--legacy')?undefined:1;
const movement=process.argv.includes('--legacy')?undefined:1;

type Frame = {at:number; bytes:number; message:any};
export class Peer {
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
  async enter(identity:string,trust:boolean,region?:{cells:string[];fields:string[]}) {
    await this.wait('hello');
    this.send({type:'join',compact:true,movement,crew,version:PROTOCOL_VERSION,identity,nickname:identity});
    this.welcome = (await this.wait('welcome')).message;
    assert.equal(this.welcome.antiCheatEnabled,!trust);
    assert.equal((this.welcome as {crew?:number}).crew,crew);
    const [x,,z] = this.welcome.state.feet;
    this.send({type:'subscribe',cells:region?.cells??[buildCell(x,z)],fields:region?.fields,generation:1});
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
