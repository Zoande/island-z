import {groundTile,GROUND_TILE} from '../shared/ground-regions';
import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import type {AddressInfo} from 'node:net';
import {createWorldServer} from '../server/app';
import {WebSocket,WebSocketServer} from 'ws';
import {decodeMessage,encodeMessage,PROTOCOL_VERSION} from '../shared/network';
import {BuildStore} from '../server/build-store';
import {WorldJournal} from '../server/journal';
import {emptyInventory,addItems,countItem} from '../shared/inventory';
import {Character} from '../shared/character';
import {worldSpawn} from '../shared/spawn';

mkdirSync('artifacts',{recursive:true});
const origin='http://127.0.0.1:4118',prefix=resolve('artifacts/network-worker-'),directory=mkdtempSync(prefix);
// Test-only inventory and injury exercise real worker crafting, equipment,
// treatment, and private health events.
const fixtureWorld=new BuildStore({seed:'network-worker-check',islandSizeMeters:1024}),fixtureJournal=new WorldJournal(directory,fixtureWorld.worldKey);
const fixtureCharacter=new Character({} as any);fixtureCharacter.spawn(...worldSpawn(fixtureWorld.scene));fixtureCharacter.damage('leftLeg',80,'heavy');
let fixtureInventory=emptyInventory();for(const [item,count] of [['wood',10],['sand',4],['dirt',4],['crutches',1],['bandage',2]] as const)fixtureInventory=addItems(fixtureInventory,item,count)!;
await fixtureJournal.loadWorld();await fixtureJournal.append({kind:'players',players:[{id:'worker-test-client-00001',nickname:'Worker',state:fixtureCharacter.capture(),selectedSlot:8}],inventory:{id:'worker-test-client-00001',state:fixtureInventory}});
const tile=groundTile(fixtureCharacter.feet[0],fixtureCharacter.feet[2]);
const [tx,tz]=tile.split(':').map(n=>Number(n)*GROUND_TILE);
const solids=Array.from({length:257},(_,i)=>{
 const x=tx+(fixtureCharacter.feet[0]-tx<32?40:4)+i%17;
 const z=tz+(fixtureCharacter.feet[2]-tz<32?40:4)+Math.floor(i/17);
 const r=fixtureWorld.scene.terrainRecord([x,fixtureWorld.scene.terrain(x+.5,z+.5).height-.07,z]);
 r.volume.soil=new Int16Array([2456,1,i+15]);r.revision=1;return r;
});
await fixtureJournal.append({kind:'edit',patch:{revision:1,solids,removedBuilds:[],leveling:[],openings:[]}});
await fixtureJournal.close();
const server=createWorldServer({seed:'network-worker-check',islandSizeMeters:1024},{saveDirectory:directory,origins:[origin]});
await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const api=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
let delayedBaselineCount=0,outage=false;
server.prependListener('request',(req,res)=>{
 if(!req.url?.startsWith('/api/builds?')||delayedBaselineCount++!==0)return;
 const end=res.end.bind(res);
 (res as any).end=(...args:any[])=>{
   // Supply more reliable events than the old queue could hold. Moving
   // fragments can skip intermediate poses but all edits must survive.
   for(const client of proxyClients){
     for(let i=0;i<200;i++)client.send(encodeMessage({type:'world',marker:i}));
     for(let tick=0;tick<200;tick++)client.send(encodeMessage({type:'motion',time:tick/30,tick,
       states:[{id:'fixture-piece',revision:1}]}));
   }
   setTimeout(()=>end(...args),1200);return res;
 };
});
const socketProxy=createServer();const proxyWss=new WebSocketServer({noServer:true}),proxyClients=new Set<WebSocket>(),waitingClients=new Set<WebSocket>();
socketProxy.on('upgrade',(req,socket,head)=>{if(req.url!=='/api/events'){socket.destroy();return;}proxyWss.handleUpgrade(req,socket,head,client=>proxyWss.emit('connection',client));});
function connectUpstream(client:WebSocket){if(client.readyState!==WebSocket.OPEN)return;const upstream=new WebSocket(api.replace(/^http/,'ws')+'/api/events',{headers:{Origin:origin}});client.on('message',(data,isBinary)=>{if(upstream.readyState===WebSocket.OPEN)upstream.send(data,{binary:isBinary});});upstream.on('message',(data,isBinary)=>{if(client.readyState===WebSocket.OPEN)client.send(data,{binary:isBinary});});client.on('close',()=>upstream.close());upstream.on('close',(code,reason)=>{if(client.readyState===WebSocket.OPEN)client.close(code>=3000&&code<=4999?code:4001,reason.toString());});}
proxyWss.on('connection',client=>{proxyClients.add(client);client.once('close',()=>{proxyClients.delete(client);waitingClients.delete(client);});if(outage){waitingClients.add(client);return;}connectUpstream(client);});
await new Promise<void>(resolve=>socketProxy.listen(0,'127.0.0.1',resolve));const proxyPort=(socketProxy.address() as AddressInfo).port;
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4118','--strictPort'],{env:{...process.env,VITE_API_URL:api},stdio:'pipe'});
let output='';vite.stdout.on('data',b=>output+=b);vite.stderr.on('data',b=>output+=b);
let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined,peer:WebSocket|undefined,context:Awaited<ReturnType<Awaited<ReturnType<typeof chromium.launch>>['newContext']>>|undefined;const browserErrors:string[]=[];
const protocolErrors:string[]=[],peerEvents:any[]=[],report:any={workerClients:1,protocolClients:1,delayedBaselineMs:1200};
try{
 for(let i=0;i<200;i++){try{if((await fetch(origin)).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));if(i===199)throw new Error('Vite failed: '+output);}
 browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--disable-gpu']});
 context=await browser.newContext();
 const page=await context.newPage();page.on('console',m=>browserErrors.push(`console ${m.type()}: ${m.text()}`));page.on('pageerror',e=>browserErrors.push(`pageerror: ${e.message}`));
 await page.route(origin+'/',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));
 await page.goto(origin);
 await page.evaluate(({api,proxyPort})=>{
  const w=new Worker('/client/multiplayer.worker.ts',{type:'module'});
  (window as any).__worker=w;(window as any).__workerMessages=[];
  w.onmessage=(e:MessageEvent)=>(window as any).__workerMessages.push(e.data);
  w.postMessage({type:'start',config:{seed:'network-worker-check',islandSizeMeters:1024},identity:'worker-test-client-00001',nickname:'Worker',endpoint:`ws://127.0.0.1:${proxyPort}/api/events`,api});
 },{api,proxyPort});
 const waitFor=async(predicate:any,timeout=30000,arg:any=undefined)=>page.waitForFunction(predicate,arg,{timeout});
 await waitFor(()=>((window as any).__workerMessages??[]).some((m:any)=>m.type==='welcome')).catch(async error=>{report.startDebug=await page.evaluate(()=>({workerErrors:(window as any).__workerErrors,messages:(window as any).__workerMessages}));report.browserErrors=browserErrors;report.viteOutput=output;throw error;});
 const firstWelcome=await page.evaluate(()=>((window as any).__workerMessages as any[]).find(m=>m.type==='welcome').message);
 if(countItem(firstWelcome.inventory,'wood')!==10)throw new Error('Worker welcome missed its private inventory');
 if(firstWelcome.selectedSlot!==8)throw new Error(`Saved hotbar selection was not restored (${firstWelcome.selectedSlot})`);
 if(!firstWelcome.state.health||Object.keys(firstWelcome.state.health).length!==6||firstWelcome.state.health.leftLeg.hp!==20||firstWelcome.state.health.leftLeg.bleeding!=='heavy')throw new Error('Worker welcome missed the saved six-part injury state: '+JSON.stringify(firstWelcome.state.health));
 if(!firstWelcome.state.crawling)throw new Error('The badly injured leg did not begin in a crawl without crutches');
 await page.evaluate(()=>((window as any).__worker).postMessage({type:'command',rpc:20,kind:'craft',request:{requestId:'worker-craft-torch-0001',recipeId:'torch'}}));
 await waitFor(()=>((window as any).__workerMessages??[]).some((m:any)=>m.rpc===20));
 const crafted=await page.evaluate(()=>((window as any).__workerMessages as any[]).find(m=>m.rpc===20));
 if(!crafted.value?.ok||countItem(crafted.value.inventory,'torch')!==2||countItem(crafted.value.inventory,'wood')!==8)throw new Error('Worker did not craft and spend the exact resources');
 const torchSlot=crafted.value.inventory.slots.findIndex((s:any)=>s?.item==='torch');if(torchSlot<0)throw new Error('Crafted torch stack has no inventory slot');
 await page.evaluate(({torchSlot})=>((window as any).__worker).postMessage({type:'command',rpc:21,kind:'move',request:{requestId:'worker-move-torch-0001',from:torchSlot,to:9}}),{torchSlot});
 await waitFor(()=>((window as any).__workerMessages??[]).some((m:any)=>m.rpc===21));
 const movedInventory=await page.evaluate(()=>((window as any).__workerMessages as any[]).find(m=>m.rpc===21));
 if(!movedInventory.value?.ok||movedInventory.value.inventory.slots[9]?.item!=='torch')throw new Error('Worker inventory move did not reach the pack');
 const inventoryEvent=await page.evaluate(()=>((window as any).__workerMessages as any[]).find(m=>m.type==='inventory'&&m.requestId==='worker-move-torch-0001'));
 if(!inventoryEvent||inventoryEvent.inventory.slots[9]?.count!==2)throw new Error('Private inventory snapshot was not forwarded by the worker');
 report.inventory={craftedTorches:2,spentWood:2,packSlot:9,privateWorkerSnapshot:true};
 const cell=`${Math.floor(firstWelcome.state.feet[0]/512)}:${Math.floor(firstWelcome.state.feet[2]/512)}`;
 peer=new WebSocket(api.replace(/^http/,'ws')+'/api/events',{headers:{Origin:origin}});
 peer.on('message',data=>{try{peerEvents.push(decodeMessage(new Uint8Array(data as Buffer)));}catch(e){protocolErrors.push(String(e));}});
 await new Promise<void>((resolve,reject)=>{peer!.once('open',resolve);peer!.once('error',reject);});
 const waitPeer=async(type:string,predicate:(m:any)=>boolean=()=>true)=>{for(let i=0;i<2000;i++){const found=peerEvents.find(m=>m.type===type&&predicate(m));if(found)return found;await new Promise(r=>setTimeout(r,10));}throw new Error(`Protocol peer missed ${type}`);};
 await waitPeer('hello');peer.send(encodeMessage({type:'join',version:PROTOCOL_VERSION,identity:'worker-test-peer-00002',nickname:'Peer'}));
 const peerWelcome=await waitPeer('welcome');const peerCell=`${Math.floor(peerWelcome.state.feet[0]/512)}:${Math.floor(peerWelcome.state.feet[2]/512)}`;
 peer.send(encodeMessage({type:'subscribe',cells:[peerCell],generation:1}));await waitPeer('subscribed');
 const crutchSlot=movedInventory.value.inventory.slots.findIndex((s:any)=>s?.item==='crutches');if(crutchSlot<0)throw new Error('Saved crutches are missing from inventory');
 await page.evaluate(({crutchSlot})=>((window as any).__worker).postMessage({type:'command',rpc:22,kind:'move',request:{requestId:'worker-equip-crutches-001',from:crutchSlot,to:29}}),{crutchSlot});
 await waitFor(()=>((window as any).__workerMessages??[]).some((m:any)=>m.rpc===22));const equipped=await page.evaluate(()=>((window as any).__workerMessages as any[]).find(m=>m.rpc===22));
 if(!equipped.value?.ok||equipped.value.inventory.offhand?.item!=='crutches'||equipped.value.inventory.offhand.count!==1)throw new Error('Crutches did not move to the dedicated offhand slot');
 await page.evaluate(()=>((window as any).__worker).postMessage({type:'input',input:{x:0,z:0,sprint:false,jump:false,stance:'stand'}}));
 const noLongerForcedToCrawl=await waitPeer('players',m=>m.players.some((p:any)=>p.id==='worker-test-client-00001'&&p.ack>0&&!p.state.crawling));
 if(noLongerForcedToCrawl.players.find((p:any)=>p.id==='worker-test-client-00001').state.health.leftLeg.hp>30)throw new Error('Crutches stopped crawling only because the injury healed');
 const sendStance=async(stance:'crouch'|'crawl'|'stand',expected:'stand'|'crawl')=>{
  const previous=(peerEvents.filter(m=>m.type==='players').at(-1)?.players.find((p:any)=>p.id==='worker-test-client-00001')?.ack??0);
  await page.evaluate(({stance})=>((window as any).__worker).postMessage({type:'input',input:{x:0,z:0,sprint:false,jump:false,stance}}),{stance});
  return waitPeer('players',m=>m.players.some((p:any)=>p.id==='worker-test-client-00001'&&p.ack>previous+2&&p.state.stanceIntent===expected));
 };
 const crouch=await sendStance('crouch','stand'),crouchedPlayer=crouch.players.find((p:any)=>p.id==='worker-test-client-00001');if(crouchedPlayer.state.stanceIntent!=='stand'||crouchedPlayer.state.crawling)throw new Error('Equipped crutches allowed an unsupported crouch intent');
 const crawl=await sendStance('crawl','crawl');if(!crawl.players.find((p:any)=>p.id==='worker-test-client-00001').state.crawling)throw new Error('Manual crawling did not work with equipped crutches');
 const stand=await sendStance('stand','stand'),standingPlayer=stand.players.find((p:any)=>p.id==='worker-test-client-00001');if(standingPlayer.state.crawling)throw new Error(`Standing did not restore after manual crawling: ${JSON.stringify(standingPlayer.state)}`);
 const bandageSlot=equipped.value.inventory.slots.findIndex((s:any)=>s?.item==='bandage');if(bandageSlot<0)throw new Error('Saved bandages are missing from inventory');
 await page.evaluate(({bandageSlot})=>((window as any).__worker).postMessage({type:'command',rpc:23,kind:'bandage',request:{requestId:'worker-bandage-left-leg-001',part:'leftLeg',from:bandageSlot}}),{bandageSlot});
 await waitFor(()=>((window as any).__workerMessages??[]).some((m:any)=>m.rpc===23));const treated=await page.evaluate(()=>((window as any).__workerMessages as any[]).find(m=>m.rpc===23));
 if(!treated.value?.ok||countItem(treated.value.inventory,'bandage')!==1||treated.value.inventory.offhand?.item!=='crutches')throw new Error('Bandage did not consume exactly one item while preserving offhand crutches');
 await waitFor(()=>{const m=[...(window as any).__workerMessages as any[]].reverse().find(m=>m.type==='state'&&m.state?.health?.leftLeg?.bleeding==='none');return !!m;});
 const treatedState=await page.evaluate(()=>[...(window as any).__workerMessages as any[]].reverse().find(m=>m.type==='state'&&m.state?.health?.leftLeg?.bleeding==='none').state);
 if(treatedState.health.leftLeg.hp>30||treatedState.health.leftLeg.healingCap!==70||!treatedState.health.leftLeg.healingCapTime||treatedState.health.leftLeg.bandagedTime<=0)throw new Error('Private bandage health state did not stop bleeding and preserve the heavy-wound cap');
 const serverTreated=await waitPeer('players',m=>m.players.some((p:any)=>p.id==='worker-test-client-00001'&&p.ack>=stand.players.find((q:any)=>q.id==='worker-test-client-00001').ack&&p.state.health.leftLeg.bleeding==='none'));
 const treatedPlayer=serverTreated.players.find((p:any)=>p.id==='worker-test-client-00001');if(treatedPlayer.state.health.leftLeg.healingCap!==70)throw new Error('Server player snapshot missed the bandage health update');
 report.injury={healthSegments:Object.keys(firstWelcome.state.health).length,leftLegBefore:firstWelcome.state.health.leftLeg,crutchesOffhand:true,walkingWithoutForcedCrawl:true,manualCrawlThenStand:true,bandageConsumed:1,bleedingStopped:true,heavyWoundCap:treatedPlayer.state.health.leftLeg.healingCap};
 if(firstWelcome.fields!==1)throw Error('Missing ground streaming negotiation');
 await page.evaluate(({cell,tile})=>{const w=(window as any).__worker;w.postMessage({type:'interest',cells:[cell],fields:[tile]});
   w.postMessage({type:'baseline',rpc:1,cells:[cell],fields:[tile]});w.postMessage({type:'input',input:{x:0,z:1,sprint:false,jump:false}});}, {cell,tile});
 await waitFor(()=>((window as any).__workerMessages??[]).some((m:any)=>m.type==='players'&&m.message.players.some((p:any)=>p.id==='worker-test-client-00001')));
 await waitFor(()=>((window as any).__workerMessages??[]).some((m:any)=>m.rpc===1));const baseline=await page.evaluate(()=>((window as any).__workerMessages as any[]).find(m=>m.rpc===1));if(baseline?.error)throw new Error(baseline.error);
 const replay=await page.evaluate(()=>{
   const messages=(window as any).__workerMessages as any[];
   const start=messages.findIndex(m=>m.type==='world'&&m.message.fields);
   const end=messages.findIndex(m=>m.type==='world'&&m.message.cells);
   const snapshots=messages.slice(start+1,end).filter(m=>m.type==='players'&&m.message.players.length===2);
   const changes=messages.filter(m=>m.type==='world'&&m.message.marker!==undefined);
   const motion=messages.filter(m=>m.type==='motion');
   return {snapshots:snapshots.length,edits:changes.length,ordered:changes.every((m,i)=>m.message.marker===i),
     motions:motion.length,last:motion.at(-1)?.message.tick};
 });
 if(replay.snapshots<8||replay.edits!==200||!replay.ordered||replay.motions!==1||replay.last!==199)
   throw Error('Delayed region replay failed '+JSON.stringify(replay));
 report.replay=replay;
 const fields=await page.evaluate(()=>{
   const messages=(window as any).__workerMessages as any[];
   const pages=messages.filter(m=>m.type==='world'&&m.message.fields).map(m=>m.message.fields);
   const payload=pages.flat().map(c=>c[4][2]).sort((a,b)=>a-b);
   return {pages:pages.length,fields:payload.length,complete:payload.every((v,i)=>v===i+15)};
 });
 if(fields.pages!==3||fields.fields!==257||!fields.complete)throw Error('Saved field page missing or duplicated');
 report.terrainStream=fields;
 const deliveries=await page.evaluate(()=>((window as any).__workerMessages as any[]).filter(m=>m.type==='world'&&m.message.cells).length);
 if(deliveries!==1||baseline.value.edits||baseline.value.cells.length)throw Error('Region data was not delivered exactly once');
 const welcomeCount=await page.evaluate(()=>((window as any).__workerMessages as any[]).filter(m=>m.type==='welcome').length);
 if(welcomeCount!==1)throw new Error(`Delayed baseline caused ${welcomeCount} worker welcomes`);
 if(delayedBaselineCount<1)throw new Error('Delayed region baseline was not requested');
 const firstPlayers=await page.evaluate(()=>[...(window as any).__workerMessages as any[]].reverse().find(m=>m.type==='players'));
 const ownDuringLoad=firstPlayers.message.players.find((p:any)=>p.id==='worker-test-client-00001');
 if(!ownDuringLoad||firstPlayers.pending>=120)throw new Error(`Acknowledgements were not trimmed during baseline (pending=${firstPlayers?.pending})`);
 report.delayedBaseline={requests:delayedBaselineCount,welcomeCount,pendingAfterLoad:firstPlayers.pending};
 const start=firstWelcome.state.feet;
 peer.send(encodeMessage({type:'inputs',steps:Array.from({length:24},(_,i)=>({seq:i+1,input:{x:0,z:1,sprint:false,jump:false}}))}));
 peer.send(encodeMessage({type:'inputs',steps:Array.from({length:24},(_,i)=>({seq:i+25,input:{x:0,z:1,sprint:false,jump:false}}))}));
 const peerMoved=await waitPeer('players',m=>m.players.some((p:any)=>p.id==='worker-test-peer-00002'&&Math.hypot(p.state.feet[0]-peerWelcome.state.feet[0],p.state.feet[2]-peerWelcome.state.feet[2])>.2));
 if(!peerMoved.players.some((p:any)=>p.id==='worker-test-client-00001'))throw new Error('Protocol peer did not observe the worker client');
 report.protocolPeerMovement={start,after:peerMoved.players.find((p:any)=>p.id==='worker-test-peer-00002').state.feet,workerClientObserved:true};
 await page.evaluate(()=>((window as any).__worker).postMessage({type:'input',input:{x:0,z:0,sprint:false,jump:false}}));
 await waitFor(()=>[...(window as any).__workerMessages as any[]].reverse().find(m=>m.type==='players')?.pending<8);
 const serverState=await page.evaluate(()=>{const m=[...(window as any).__workerMessages as any[]].reverse().find(m=>m.type==='players');return m.message.players.find((p:any)=>p.id==='worker-test-client-00001').state.feet;});
 outage=true;const outageAt=Date.now();for(const client of proxyClients)client.close(4001,'Simulated network outage');
 await waitFor(()=>((window as any).__workerMessages??[]).some((m:any)=>m.type==='status'&&m.connected===false),10000);
 await page.evaluate(()=>((window as any).__worker).postMessage({type:'input',input:{x:0,z:1,sprint:false,jump:false}}));
 await waitFor((base:any)=>{const m=[...(window as any).__workerMessages as any[]].reverse().find(m=>m.type==='state'&&m.connected===false);return !!m&&Math.hypot(m.state.feet[0]-base[0],m.state.feet[2]-base[2])>.1;},10000,serverState).catch(()=>{throw new Error('Worker did not locally predict movement during the disconnect grace');});
 const offlineMoved=await page.evaluate(()=>{const m=[...(window as any).__workerMessages as any[]].reverse().find(m=>m.type==='state'&&m.connected===false);return m.state.feet;});
 await new Promise(r=>setTimeout(r,Math.max(0,outageAt+2300-Date.now())));
 const lastGraceState=await page.evaluate(()=>[...(window as any).__workerMessages as any[]].filter(m=>m.type==='state'&&m.connected===false).at(-1)?.state.feet);
 await new Promise(r=>setTimeout(r,300));
 const afterGrace=await page.evaluate(()=>[...(window as any).__workerMessages as any[]].filter(m=>m.type==='state'&&m.connected===false).at(-1)?.state.feet);
 if(JSON.stringify(lastGraceState)!==JSON.stringify(afterGrace))throw new Error('Worker continued publishing predicted state beyond the two-second grace');
 await page.evaluate(()=>((window as any).__worker).postMessage({type:'input',input:{x:0,z:0,sprint:false,jump:false}}));
 outage=false;for(const client of waitingClients){waitingClients.delete(client);connectUpstream(client);}
 await waitFor(()=>((window as any).__workerMessages??[]).filter((m:any)=>m.type==='welcome').length>=2,30000);
 const reconnectedWelcome=await page.evaluate(()=>[...(window as any).__workerMessages as any[]].filter(m=>m.type==='welcome').at(-1).message);
 if(!reconnectedWelcome.resumeAccepted)throw new Error(`Server rejected reconnect replay (${reconnectedWelcome.resumeReason}; inputs=${reconnectedWelcome.resumeInputCount??0})`);
 if(reconnectedWelcome.inventory.slots[9]?.item!=='torch'||countItem(reconnectedWelcome.inventory,'wood')!==8||reconnectedWelcome.inventory.offhand?.item!=='crutches'||countItem(reconnectedWelcome.inventory,'bandage')!==1)throw new Error('Reconnect lost the crafted/equipped inventory');
 if(reconnectedWelcome.selectedSlot!==8||reconnectedWelcome.state.health.leftLeg.bleeding!=='none'||reconnectedWelcome.state.health.leftLeg.hp>30)throw new Error('Reconnect lost selected slot or bandaged injury state');
 const correction=Math.hypot(reconnectedWelcome.state.feet[0]-serverState[0],reconnectedWelcome.state.feet[2]-serverState[2]);
 if(correction<.15||correction>7)throw new Error(`Reconnect did not count bounded server-checked offline movement (${correction.toFixed(2)}m)`);
 report.reconnect={serverState,offlineMoved,reconnected:reconnectedWelcome.state.feet,acceptedOfflineDistance:correction,replayedInputs:reconnectedWelcome.resumeInputCount,graceMs:2000};
 report.reconnect.health={leftLeg:reconnectedWelcome.state.health.leftLeg,bandages:countItem(reconnectedWelcome.inventory,'bandage'),offhand:reconnectedWelcome.inventory.offhand,selectedSlot:reconnectedWelcome.selectedSlot};
 if(protocolErrors.length)throw new Error(protocolErrors.join('\n'));report.passed=true;
}finally{
 report.delayedBaselineRequests=delayedBaselineCount;
 writeFileSync('artifacts/network-worker-validation.json',JSON.stringify(report,null,2));
 peer?.close();for(const client of proxyClients)client.terminate();await browser?.close();vite.kill();server.closeAllConnections();socketProxy.closeAllConnections();await new Promise<void>(resolve=>socketProxy.close(()=>resolve()));await new Promise<void>(resolve=>server.close(()=>resolve()));
 if(!directory.startsWith(prefix))throw new Error('Unexpected test save path');rmSync(directory,{recursive:true,force:true});
}
console.log(JSON.stringify(report,null,2));
