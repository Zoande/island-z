import {replayChips} from '../shared/chips';
import {RegionReplay} from './region-replay';
import {readRegionPages} from '../shared/region-pages';
import {groundTile,parentCell} from '../shared/ground-regions';
import type {SavedGround} from '../shared/terrain-stroke';
import {readCrew,type Roster} from '../shared/crew-pack';
import {packSteps,packMotion,unpackOwner} from '../shared/movement-pack';
import {unpackFragment} from '../shared/fragment-pack';
import {replaySolid} from '../shared/solid-stroke';
import {replayGround,restoreGround} from '../shared/terrain-stroke';
import {collisionBoxes} from '../shared/volume-collision';
import {WorldGenerator} from '../shared/world';
import {BuildScene} from '../shared/build-scene';
import {Character,CHARACTER,idleInput,type CharacterInput} from '../shared/character';
import {SimulationEnvironment} from '../shared/simulation';
import {initializePhysics} from '../shared/solid-physics';
import {encodeMessage,decodeMessage,PROTOCOL_VERSION,type InputStep,type PlayerState,unpackPose,type PosePlayer} from '../shared/network';
import type {WorldPatch,SolidRecord} from '../shared/destruction';
import {isTree,solidCells,treeSolidAssets} from '../shared/destruction';
import {closeForReconnect} from './socket-close';
import {mayPredictDuringReconnect,trimAcknowledgedInputs,MAX_RECONNECT_INPUTS} from './reconnect-policy';
import {emptyInventory,validateInventory,normalizeInventory} from '../shared/inventory';
import type {CharacterState} from '../shared/character';
let socket:WebSocket|undefined,scene:BuildScene,environment:SimulationEnvironment,character:Character;
let roster:Roster|undefined;
let movement=false;
let identity='',nickname='',endpoint='',api='',connection='',worldKey='',input:CharacterInput=idleInput,seq=0,ack=0,simTime=0,serverTime=0,serverTick=0,connected=false,stopped=false,antiCheatEnabled=true,sessionEpoch=0;
let look:number|undefined,sentLook:number|undefined;
let last=performance.now(),accumulator=0,lastSend=0,lastState=0,lastPing=0,backoff=500,retry=0,resumeToken='';
let disconnectedAt:number|undefined;
let inventory=emptyInventory(),selectedSlot=8;
let history:InputStep[]=[],outgoing:InputStep[]=[],remote=new Map<string,PosePlayer>(),generation=0,wanted:string[]=[],subscription:Promise<void>=Promise.resolve(),subscribeResolve:()=>void=()=>{},subscribeReject:(e:Error)=>void=()=>{},buffered=new RegionReplay(),loading=0;
const recovering=new Set<string>();
const commands=new Map<string,{rpc:number;request:any;kind:string;sent:number}>();
let wantedFields:Set<string>|undefined;
const metrics={sentBytes:0,receivedBytes:0,messages:0,terrainPages:0,terrainCells:0};
let lastMetrics=0;
function post(type:string,value:any={}){self.postMessage({type,...value});}
function applyHands(slot=selectedSlot){character?.setHands(inventory.slots[slot]?.item,inventory.offhand?.item);}
function rememberInventory(value:unknown){if(validateInventory(value)&&value.revision>=inventory.revision)inventory=normalizeInventory(value);applyHands();}
function simulateStep(step:InputStep){applyHands(step.input.slot??selectedSlot);character.update(CHARACTER.timestep,step.input);}
function reconcileOwn(state:CharacterState,time:number){
 const respawn=state.respawns!==character.respawns;
 if(antiCheatEnabled||respawn){character.restore(state);simTime=time;if(antiCheatEnabled)for(const h of history){simulateStep(h);simTime+=CHARACTER.timestep;}}
 else character.restore({...character.capture(),health:state.health,oxygen:state.oxygen,oxygenDrainRate:state.oxygenDrainRate,stamina:state.stamina,exhausted:state.exhausted,lastDeathCause:state.lastDeathCause,drowningTime:state.drowningTime});
 applyHands();
 if(respawn)input={...idleInput,slot:selectedSlot};
}
function send(m:any){if(socket?.readyState!==WebSocket.OPEN)return false;if(socket.bufferedAmount>128*1024){closeForReconnect(socket,'Send queue full');return false;}const bytes=encodeMessage(m);metrics.sentBytes+=bytes.length;socket.send(bytes);return true;}
function flushInputs(drain=false){
 if(!connected)return false;
 do{
   if(!outgoing.length)return true;
   const steps=outgoing.slice(0,24),state=!antiCheatEnabled&&steps.length===outgoing.length?character.capture():undefined;
   const sent=send({type:'inputs',steps:movement?packSteps(steps):steps,...(look!==sentLook?{look}:{}),
     ...(state?{state:movement?packMotion(state):state,stateSeq:steps[steps.length-1].seq}:{})});
   if(!sent)return false;
   sentLook=look;outgoing.splice(0,steps.length);
 }while(drain&&outgoing.length);
 return outgoing.length===0;
}
function repairRegion(x:number,z:number){
  const near=wanted.filter(k=>{
    const [cx,cz]=k.split(':').map(Number);
    return Math.abs(cx-Math.floor(x/512))<=1&&Math.abs(cz-Math.floor(z/512))<=1;
  });
  const key=near.join(','),epoch=sessionEpoch;
  if(!near.length||recovering.has(key))return;
  recovering.add(key);
  void baseline(near,wantedFields?[...wantedFields].filter(k=>near.includes(parentCell(k))):[])
    .catch(()=>{if(epoch===sessionEpoch)closeForReconnect(socket,'World resync needed');})
    .finally(()=>{if(epoch===sessionEpoch)recovering.delete(key);});
}
function applyWorld(m:any){
 const incoming=m.patch??m.edits;
 if(incoming?.solids?.length)incoming.solids=incoming.solids.map(unpackFragment);
 if(m.cut||m.chips){
   const record=m.chips?replayChips(m.chips,scene.edits.get(m.chips.id)):replaySolid(m.cut,scene);
   if(!record){const p=m.chips??m.cut.prop;repairRegion(p.x,p.z);return;}
   m.patch.solids=[record];
   m.collisions=record.removed?[]:[{id:record.id,revision:record.revision,
     boxes:collisionBoxes(record.source,record.volume,isTree(record.prop)?.1:.05)}];
 }
 if(m.edits?.ground?.length){
   const records=restoreGround(m.edits.ground,p=>scene.terrainRecord(p));
   for(const r of records)m.edits.solids.push(r);
   delete m.edits.ground;
 }
 if(m.excavation){
   const records=replayGround(m.excavation,p=>scene.terrainRecord(p));
   if(!records){
     // The event cannot safely be applied on a missing or divergent base.
     // Reload a small authoritative neighbourhood while queuing later events.
     const [x,,z]=m.excavation.brush.center;
     repairRegion(x,z);
     return;
   }
   m.patch.solids=records;
   m.collisions=[]; // The simulation cooks only cells touching its own swept capsule.
 }
 const patch=m.patch??m.edits as WorldPatch;for(const o of m.objects??[])scene.add(o);
 if(m.cells)for(const cell of m.cells){const incoming=new Set(cell.objects.map((o:any)=>o.id));for(const old of scene.placed.values())if(`${Math.floor(old.prop.x/512)}:${Math.floor(old.prop.z/512)}`===cell.key&&!incoming.has(old.id))scene.remove(old.id);for(const o of cell.objects)if(!scene.edits.get(o.id)?.removed)scene.add(o);}
 if(patch){for(const floor of patch.leveling??[])scene.keepLeveling(floor);for(const id of patch.removedLeveling??[])scene.forgetLeveling(id);for(const o of patch.openings??[])scene.setOpening(o.id,o.kind);for(const id of patch.removedBuilds??[])scene.remove(id,true);for(const r of patch.solids??[]){const old=scene.edits.get(r.id);if(!old||r.revision>old.revision||r.revision===old.revision&&!old.removed){scene.applyRecord(r);if(r.removed)environment.remove(r.id);}}}
 for(const c of m.collisions??[]){const r=scene.edits.get(c.id);if(r&&!r.removed&&r.revision===c.revision)environment.install(r,c.boxes);}
 post('world',{message:m});
}
function onMessage(m:any,bytes=0,replaying=false){
 if(m.type==='hello'){connection=m.connection;const steps=resumeToken?history.slice(0,MAX_RECONNECT_INPUTS):[];send({type:'join',compact:true,chips:1,movement:1,crew:1,version:PROTOCOL_VERSION,identity,nickname,...(resumeToken?{resumeToken,resumeSteps:steps}:{})});return;}
 if(m.type==='welcome'){if(worldKey&&worldKey!==m.worldKey){stopped=true;socket?.close();post('fatal',{error:'The server world changed; reload to join it'});return;}sessionEpoch++;roster=undefined;movement=m.movement===1;sentLook=undefined;loading=0;buffered=new RegionReplay();recovering.clear();worldKey=m.worldKey;antiCheatEnabled=m.antiCheatEnabled!==false;selectedSlot=m.selectedSlot??selectedSlot;rememberInventory(m.inventory);character.resting=undefined;character.restore(m.state);applyHands();history=[];outgoing=[];remote.clear();resumeToken=typeof m.resumeToken==='string'?m.resumeToken:'';seq=ack=Number.isSafeInteger(m.ack)?m.ack:0;simTime=serverTime=m.time;serverTick=m.tick;connected=true;disconnectedAt=undefined;backoff=500;last=performance.now();accumulator=0;post('welcome',{message:m});if(wanted.length)subscribe(wanted,m.fields===1&&wantedFields?[...wantedFields]:undefined,true);for(const [id,c]of commands){if(performance.now()-c.sent>30000){commands.delete(id);self.postMessage({rpc:c.rpc,error:'Confirmation expired; refresh world state before retrying'});}else send({type:'command',kind:c.kind,request:c.request,inputSeq:0});}return;}
 if(m.type==='subscribed'){if(m.generation===generation)subscribeResolve();return;}
 if(m.type==='rest'){character.resting=m.pose?.kind;post('rest',{pose:m.pose});return;}
 if(m.type==='inventory'){rememberInventory(m.inventory);post('inventory',{inventory:m.inventory,requestId:m.requestId});return;}
 if(m.type==='health'){ack=Number.isSafeInteger(m.ack)?m.ack:ack;history=trimAcknowledgedInputs(history,ack);if(m.state)reconcileOwn(m.state,m.time??simTime);post('state',{state:character.capture(),time:simTime,connected});return;}
 if(m.type==='roster'){roster=m;return;}
 if(m.type==='players'){
   // New poses, local reconciliation and acknowledgements have their own
   // timeline. A nearby building or soil download cannot stall this stream.
   if(m.rows&&!m.poses)m.poses=readCrew(roster,m);
   serverTick=m.tick;serverTime=m.time;const own=m.owner?{id:identity,nickname,ack:m.ack,state:unpackOwner(m.owner),rest:m.rest}:m.players.find((p:PlayerState)=>p.id===identity);if(own){ack=own.ack;history=trimAcknowledgedInputs(history,ack);}const players:PosePlayer[]=m.poses?m.poses.map(unpackPose):m.players.filter((p:PlayerState)=>p!==own);
 remote=new Map(players.map(p=>[p.id,p]));if(own){const correction=antiCheatEnabled?Math.hypot(...own.state.feet.map((v:number,i:number)=>v-character.feet[i])):0;reconcileOwn(own.state,m.time);post('players',{message:{time:m.time,tick:m.tick,players:[own,...players]},correction,pending:history.length,receivedAt:performance.timeOrigin+performance.now()});}return;}
 if(loading&&!replaying&&(m.type==='world'||m.type==='motion')){
   if(!buffered.push(m,bytes))closeForReconnect(socket,'Region replay queue exceeded');
   return;
 }
 if(m.type==='world'){applyWorld(m);return;}
 if(m.type==='motion'){for(const v of m.states){const r=scene.edits.get(v.id);if(r&&r.revision===v.revision){const next={...r,pose:v.pose,fall:v.fall};scene.edits.set(v.id,next);environment.pose(next);}}post('motion',{message:m});return;}
 if(m.type==='receipt'){const c=commands.get(m.id);if(c){commands.delete(m.id);self.postMessage({rpc:c.rpc,value:m.result});}return;}
 if(m.type==='pong'){post('metrics',{rtt:performance.now()-m.sent,serverTick,pending:history.length});return;}
 if(m.type==='error')post('status',{connected:false,error:m.error});
}
function connect(){if(stopped)return;const s=new WebSocket(endpoint);s.binaryType='arraybuffer';socket=s;s.onmessage=e=>{if(socket!==s)return;try{metrics.receivedBytes+=e.data.byteLength;metrics.messages++;onMessage(decodeMessage(new Uint8Array(e.data),32*1024*1024),e.data.byteLength);}catch(error){post('status',{connected:false,error:String(error)});closeForReconnect(s,'Invalid server message');}};s.onclose=e=>{if(socket!==s)return;connected=false;disconnectedAt??=performance.now();sessionEpoch++;generation++;loading=0;if(e.code===1008){stopped=true;post('fatal',{error:e.reason||'The server rejected this session; retry to join'});}subscribeReject(new Error('Disconnected'));buffered=new RegionReplay();recovering.clear();post('status',{connected:false});retry=performance.now()+backoff;backoff=Math.min(10000,backoff*2);};s.onerror=()=>{if(socket===s)s.close();};}
function evict(){
 const keys=new Set(wanted),pending=new Set([...commands.values()].map(c=>c.request.targetId));
 const keep=(r:SolidRecord)=>pending.has(r.id)||(wantedFields&&r.volume.soil?
   wantedFields.has(groundTile(r.prop.x,r.prop.z)):solidCells(r).some(k=>keys.has(k)));
 environment.retain(keep);
 for(const [id,r]of scene.edits)if(!keep(r)){
   scene.edits.delete(id);scene.damageCollision.delete(id);scene.editedCollisionReady.delete(id);
 }
 for(const s of scene.placed.values())if(!keys.has(`${Math.floor(s.prop.x/512)}:${Math.floor(s.prop.z/512)}`))scene.remove(s.id);
 for(const [id,f]of scene.leveling)if(!keys.has(`${Math.floor(f.position[0]/512)}:${Math.floor(f.position[2]/512)}`))scene.forgetLeveling(id);
}
function subscribe(cells:string[],fields?:string[],force=false){
 if(!force&&cells.join(',')===wanted.join(',')&&fields?.join(',')===(wantedFields?[...wantedFields].join(','):undefined))return;
 subscribeResolve();wanted=cells;wantedFields=fields?new Set(fields):undefined;generation++;
 if(!connected)return;
 subscription=new Promise((resolve,reject)=>{subscribeResolve=resolve;subscribeReject=reject;});
 subscription.catch(()=>{});
 send({type:'subscribe',cells,fields,generation});
 evict();
}
async function loadFields(tiles:string[],g:number,epoch:number){
 const query=new URLSearchParams({tiles:tiles.join(','),session:connection,generation:String(g)});
 const response=await fetch(`${api}/api/ground?${query}`,{cache:'no-store',signal:AbortSignal.timeout(60000)});
 if(!response.ok||!response.body)throw Error('Terrain load failed');
 const keys=new Set(tiles);
 let slice=performance.now();
 for await(const fields of readRegionPages(response.body)){
   if(!connected||g!==generation||epoch!==sessionEpoch)throw Error('Obsolete terrain load');
   if(!Array.isArray(fields)||fields.length>96)throw Error('Invalid terrain page');
   for(const cell of fields as SavedGround[]){
     if(!Array.isArray(cell)||cell.length!==5||!cell.slice(0,4).every(Number.isSafeInteger)||
       !(cell[4] instanceof Int16Array)||!keys.has(groundTile(cell[0],cell[2])))throw Error('Invalid saved field');
     const r=scene.savedGround(cell),old=scene.edits.get(r.id);
     if(!old||r.revision>=old.revision)scene.applyRecord(r);
   }
   metrics.terrainCells+=fields.length;metrics.terrainPages++;
   // Preserve the sparse payload across the worker boundary. Sending
   // generated heightfields as well would multiply the join cost.
   post('world',{message:{fields}});
   if(performance.now()-slice>4){
     await new Promise<void>(resolve=>setTimeout(resolve,0));
     slice=performance.now();
   }
 }
}
async function baseline(cells:string[],fields:string[]=[]){
 const g=generation,epoch=sessionEpoch,cursor=serverTick;
 let revision=0;
 loading++;
 try{
   await subscription;
   if(!connected||g!==generation||epoch!==sessionEpoch)throw new Error('Obsolete region load');
   if(fields.length)await loadFields(fields,g,epoch);
   if(!connected||epoch!==sessionEpoch||g!==generation)throw Error('Obsolete region load');
   for(let i=0;i<cells.length;i+=16){
     const query=new URLSearchParams({cells:cells.slice(i,i+16).join(','),session:connection,generation:String(g)});
     const response=await fetch(`${api}/api/builds?${query}`,{cache:'no-store',signal:AbortSignal.timeout(15000)});
     if(!response.ok)throw new Error('Region load failed');
     const value=decodeMessage(new Uint8Array(await response.arrayBuffer()),32*1024*1024);
     if(!connected||epoch!==sessionEpoch||g!==generation)throw new Error('Obsolete region load');
     if(value.worldKey!==worldKey||value.generation!==g)throw new Error('Invalid region snapshot');
     revision=Math.max(revision,value.revision);
     applyWorld(value);
   }
   // The ordered world messages already delivered each page, including its
   // edits. Do not retain, clone and then reconcile those records a second time.
   return {worldKey,revision,unchanged:false,cells:[],tick:cursor};
 }finally{
   // The final loader owns the drain. Keep buffering as we yield so new
   // arrivals can never overtake a stroke. A repair can start another load.
   try{
     let start=performance.now();
     while(epoch===sessionEpoch&&loading===1&&buffered.pending){
       onMessage(buffered.shift(),0,true);
       if(performance.now()-start>4){
         await new Promise<void>(resolve=>setTimeout(resolve,0));
         start=performance.now();
       }
     }
   }finally{
     if(epoch===sessionEpoch&&!--loading)evict();
   }
 }
}
self.onmessage=async(e:MessageEvent)=>{const m=e.data;try{
 if(m.type==='start'){await initializePhysics();identity=m.identity;nickname=m.nickname;endpoint=m.endpoint;api=m.api;scene=new BuildScene(new WorldGenerator(m.config));environment=new SimulationEnvironment(scene,identity,()=>[...remote.values()].map(p=>({id:p.id,feet:p.state.feet})),()=>simTime);character=new Character(environment);connect();}
 else if(m.type==='timber'){for(const [id,asset]of m.models)treeSolidAssets.set(id,asset);}
 else if(m.type==='input'){input={...m.input,slot:selectedSlot};if(m.look!==undefined)look=m.look;}
 else if(m.type==='slot'&&Number.isInteger(m.slot)&&m.slot>=0&&m.slot<9){selectedSlot=m.slot;input={...input,slot:selectedSlot};applyHands();}
 else if(m.type==='interest')subscribe(m.cells,m.fields);
 else if(m.type==='baseline')self.postMessage({rpc:m.rpc,value:await baseline(m.cells,m.fields)});
 else if(m.type==='command'){if(!connected)throw new Error('World disconnected; reconnecting');if(!flushInputs(true))throw new Error('Input backlog could not be sent; retry the action');commands.set(m.request.requestId,{rpc:m.rpc,request:m.request,kind:m.kind,sent:performance.now()});if(!send({type:'command',kind:m.kind,request:m.request,inputSeq:seq})){commands.delete(m.request.requestId);throw new Error('Action could not be sent; retry');}}
 else if(m.type==='stop'){stopped=true;socket?.close();environment?.dispose();}
 }catch(error){if(m.rpc)self.postMessage({rpc:m.rpc,error:String(error)});else post('status',{connected:false,error:String(error)});}};
setInterval(()=>{const now=performance.now();if(stopped)return;if(!connected){if(character&&socket?.readyState===WebSocket.CLOSED&&now>=retry)connect();if(character&&mayPredictDuringReconnect(disconnectedAt,now)){accumulator+=Math.min(.1,(now-last)/1000);last=now;let count=0;while(accumulator>=CHARACTER.timestep&&count++<12){accumulator-=CHARACTER.timestep;if(antiCheatEnabled){if(history.length>=MAX_RECONNECT_INPUTS){socket?.close();break;}const step={seq:++seq,input:{...input,slot:selectedSlot,swimVector:input.swimVector&&[...input.swimVector]as [number,number,number]}};history.push(step);simulateStep(step);}else character.update(CHARACTER.timestep,input);simTime+=CHARACTER.timestep;}if(now-lastState>=1000/60){lastState=now;post('state',{state:character.capture(),time:simTime,connected:false});}}return;}
 accumulator+=Math.min(.1,(now-last)/1000);last=now;let count=0;while(accumulator>=CHARACTER.timestep&&count++<12){accumulator-=CHARACTER.timestep;if(history.length>=120){closeForReconnect(socket,'Prediction queue exceeded');break;}const step={seq:++seq,input:{...input,slot:selectedSlot,swimVector:input.swimVector&&[...input.swimVector]as [number,number,number]}};simulateStep(step);simTime+=CHARACTER.timestep;history.push(step);outgoing.push(step);}
 if(now-lastSend>=1000/30){lastSend=now;flushInputs();}if(now-lastState>=1000/60){lastState=now;post('state',{state:character.capture(),time:simTime,connected});}if(now-lastPing>=5000){lastPing=now;send({type:'ping',sent:now});}
 if(now-lastMetrics>1000){lastMetrics=now;post('metrics',{...metrics,serverTick,pending:history.length});}
 for(const [id,c]of commands)if(now-c.sent>30000){commands.delete(id);self.postMessage({rpc:c.rpc,error:'Confirmation expired; reload the authoritative region before retrying'});}
},1000/120);
