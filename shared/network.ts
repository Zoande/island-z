import type {RestPose} from './rest';
import type {ToolId} from './tools';
import type {CharacterInput,CharacterState} from './character';
import {validBodyHealth} from './health';
// The session protocol changes with replication semantics. The value codec
// also frames existing world journals and has an independent version.
export const PROTOCOL_VERSION=2;
const CODEC_VERSION=1;
export const INTEREST_CELL=128;
export const WORLD_HZ=30, SNAPSHOT_HZ=20, INPUT_HZ=120;
export interface PlayerState {id:string;nickname:string;state:CharacterState;ack:number}
export interface InputStep {seq:number;input:CharacterInput}
export const interestCell=(x:number,z:number)=>`${Math.floor(x/INTEREST_CELL)}:${Math.floor(z/INTEREST_CELL)}`;
export const validCell=(v:unknown):v is string=>typeof v==='string'&&/^-?\d{1,7}:-?\d{1,7}$/.test(v);
export function validInput(value:unknown):value is InputStep {
  const v=value as InputStep,i=v?.input;
  return !!v&&Number.isSafeInteger(v.seq)&&v.seq>0&&!!i&&typeof i.sprint==='boolean'&&typeof i.jump==='boolean'&&
    [i.x,i.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=1.5)&&(i.slot===undefined||Number.isInteger(i.slot)&&i.slot>=0&&i.slot<=8)&&(i.stance===undefined||['stand','crouch','crawl'].includes(i.stance))&&
    (i.swimVector===undefined||Array.isArray(i.swimVector)&&i.swimVector.length===3&&i.swimVector.every(n=>Number.isFinite(n)&&Math.abs(n)<=1.5));
}
/** Trusted-mode snapshots are still bounded before entering the world runtime. */
export function validCharacterState(value:unknown):value is CharacterState {
  const s=value as CharacterState, point=(p:unknown,limit=1e7):p is [number,number,number]=>Array.isArray(p)&&p.length===3&&p.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=limit);
  const fields=new Set(['feet','velocity','home','grounded','inBush','ready','swimming','underwater','sprinting','accelerating','exhausted','oxygen','oxygenDrainRate','stamina','waterLevel','respawns','swimActive','waterKind','accumulator','jumpHeld','jumpBuffer','coyote','health','crawling','stanceIntent','posture','lastDeathCause','fallStartY','fallStartX','fallStartZ','trustedFallStartY','drowningTime']);
  if(!s||typeof s!=='object'||Object.keys(s).some(k=>!fields.has(k))||!point(s.feet)||!point(s.velocity,100)||
    !['grounded','inBush','ready','swimming','underwater','sprinting','accelerating','exhausted','swimActive','jumpHeld'].every(k=>typeof (s as any)[k]==='boolean')||
    !['oxygen','oxygenDrainRate','stamina','accumulator','jumpBuffer','coyote'].every(k=>Number.isFinite((s as any)[k]))||
    !Number.isSafeInteger(s.respawns)||s.respawns<0||!['ocean','lake','river'].includes(s.waterKind)||
    !(s.waterLevel===null||Number.isFinite(s.waterLevel))||
    !(s.home===undefined||point(s.home))||
    ![s.oxygen,s.oxygenDrainRate,s.stamina,s.accumulator,s.jumpBuffer,s.coyote].every(n=>n>=0)||
    s.oxygen>3600||s.oxygenDrainRate>100||s.stamina>100||s.accumulator>.1||s.jumpBuffer>1||s.coyote>1||
    !Number.isFinite(s.waterLevel??0)||Math.abs(s.waterLevel??0)>1e7) return false;
  if(s.health!==undefined&&!validBodyHealth(s.health)||s.crawling!==undefined&&typeof s.crawling!=='boolean'||s.stanceIntent!==undefined&&!['stand','crouch','crawl'].includes(s.stanceIntent)||s.posture!==undefined&&!['stand','crouch','crawl'].includes(s.posture)||s.lastDeathCause!==undefined&&(typeof s.lastDeathCause!=='string'||s.lastDeathCause.length>40)||
    !['fallStartY','fallStartX','fallStartZ','trustedFallStartY','drowningTime'].every(k=>(s as any)[k]===undefined||Number.isFinite((s as any)[k])&&Math.abs((s as any)[k])<=1e7)||s.drowningTime!==undefined&&(s.drowningTime<0||s.drowningTime>3600))return false;
  return true;
}
/** Small, versioned binary value codec. Typed distance bricks stay packed on the wire.
 * Decoding has byte, depth and collection limits before allocating containers. */
const textEncoder=new TextEncoder(), textDecoder=new TextDecoder('utf-8',{fatal:true});
export function encodeMessage(value:unknown):Uint8Array {
  let bytes=new Uint8Array(1024),view=new DataView(bytes.buffer),offset=0;
  const reserve=(n:number)=>{if(offset+n>bytes.length){const b=new Uint8Array(Math.max(offset+n,bytes.length*2));b.set(bytes);bytes=b;view=new DataView(b.buffer);}const p=offset;offset+=n;return p;};
  const byte=(n:number)=>{const p=reserve(1);bytes[p]=n;},u32=(n:number)=>{const p=reserve(4);view.setUint32(p,n,true);};
  const write=(v:any,depth:number)=>{if(depth>40)throw new Error('Message nesting exceeded');
    if(v===undefined||v===null){byte(0);return;}if(typeof v==='boolean'){byte(v?2:1);return;}
    if(typeof v==='number'){if(!Number.isFinite(v))throw new Error('Nonfinite number');byte(3);const p=reserve(8);view.setFloat64(p,v,true);return;}
    if(typeof v==='string'){byte(4);const b=textEncoder.encode(v);u32(b.length);{const p=reserve(b.length);bytes.set(b,p);};return;}
    if(v instanceof Int16Array){byte(7);u32(v.length);const p=reserve(v.length*2),d=new DataView(bytes.buffer);for(let i=0;i<v.length;i++)d.setInt16(p+i*2,v[i],true);return;}
    if(Array.isArray(v)){byte(5);u32(v.length);for(const item of v)write(item,depth+1);return;}
    if(typeof v==='object'){byte(6);const entries=Object.entries(v).filter(([,n])=>n!==undefined);u32(entries.length);for(const [k,n]of entries){write(k,depth+1);write(n,depth+1);}return;}
    throw new Error('Unsupported message value');};
  byte(CODEC_VERSION);write(value,0);return bytes.slice(0,offset);
}
export function decodeMessage(bytes:Uint8Array,maxBytes=8*1024*1024):any {
  if(bytes.byteLength>maxBytes)throw new Error('Message too large');let offset=0;const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const take=(n:number)=>{if(n<0||offset+n>bytes.length)throw new Error('Truncated message');const p=offset;offset+=n;return p;};
  const byte=()=>bytes[take(1)],u32=()=>view.getUint32(take(4),true);
  const read=(depth:number):any=>{if(depth>40)throw new Error('Message nesting exceeded');const tag=byte();
    if(tag===0)return null;if(tag===1)return false;if(tag===2)return true;if(tag===3){const n=view.getFloat64(take(8),true);if(!Number.isFinite(n))throw new Error('Nonfinite number');return n;}
    const size=u32();if(size>1_000_000||size>bytes.length)throw new Error('Invalid collection size');
    if(tag===4)return textDecoder.decode(bytes.subarray(offset,take(size)+size));
    if(tag===7){const p=take(size*2),a=new Int16Array(size);for(let i=0;i<size;i++)a[i]=view.getInt16(p+i*2,true);return a;}
    if(tag===5){const a=[];for(let i=0;i<size;i++)a.push(read(depth+1));return a;}
    if(tag===6){const o=Object.create(null);for(let i=0;i<size;i++){const key=read(depth+1);if(typeof key!=='string'||key==='__proto__'||key==='constructor'||key==='prototype'||Object.hasOwn(o,key))throw new Error('Invalid object key');o[key]=read(depth+1);}return o;}
    throw new Error('Unknown message tag');};
  if(byte()!==CODEC_VERSION)throw new Error('Protocol version mismatch');const result=read(0);if(offset!==bytes.length)throw new Error('Trailing message bytes');return result;
}

/** Only the local predictor needs health, inputs and water/ground integration.
 * Keep world-space doubles intact for very large islands and player contact. */
export type PoseState=Pick<CharacterState,'feet'|'velocity'|'grounded'|'posture'|'respawns'>;
// Cosmetic data fits the existing flags word. Looking around never adds a
// field to an input replay step or changes collision / simulation state.
const heldTools:ToolId[]=['shovel','pickaxe','hatchet','axe','hammer','hoe'];
export function packLook(yaw:number,pitch:number){
  const turn=Math.round(yaw*2048/Math.PI)&4095;
  const tilt=Math.min(511,Math.max(1,Math.round(pitch*510/Math.PI)+256));
  return tilt<<12|turn;
}
export function unpackLook(look:number){
  const yaw=look&4095;
  return {yaw:(yaw>=2048?yaw-4096:yaw)*Math.PI/2048,pitch:((look>>>12)-256)*Math.PI/510};
}
export function validLook(value:unknown):value is number {
  return typeof value==='number'&&Number.isInteger(value)&&value>=4096&&value<2**21;
}
export type PosePlayer={id:string;nickname:string;state:PoseState;look?:number;tool?:ToolId;swimming?:boolean;swing?:number;rest?:RestPose};
export type PlayerPose=[string,string,PoseState['feet'],PoseState['velocity'],number,number,[number,number,number,number,number]?];
export function packPose({id,nickname,state:s,look,tool,swimming,swing,rest}:PosePlayer):PlayerPose {
  const flags=(s.grounded?1:0)|(s.posture==='crawl'?4:s.posture==='crouch'?2:0)|
    (swimming?8:0)|(tool?(heldTools.indexOf(tool)+1)<<4:0)|(((swing??0)&3)<<7)|((look??0)<<9);
  const packet:PlayerPose=[id,nickname,s.feet,s.velocity,flags,s.respawns];
  if(rest)packet[6]=[...rest.position,rest.yaw,rest.kind==='lie'?1:0];
  return packet;
}
export function unpackPose([id,nickname,feet,velocity,flags,respawns,seat]:PlayerPose):PosePlayer {
  const player:PosePlayer={id,nickname,state:{feet,velocity,grounded:!!(flags&1),
    posture:flags&4?'crawl':flags&2?'crouch':'stand',respawns}};
  if(seat)player.rest={position:[seat[0],seat[1],seat[2]],yaw:seat[3],kind:seat[4]?'lie':'sit'};
  if(flags&8)player.swimming=true;
  if(flags&112)player.tool=heldTools[(flags>>4&7)-1];
  if(flags&384)player.swing=flags>>7&3;
  if(flags>>>9)player.look=flags>>>9;
  return player;
}
