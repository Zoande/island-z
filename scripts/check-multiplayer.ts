import {chromium,type Browser,type Page} from 'playwright';
import {createServer} from 'vite';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {AddressInfo} from 'node:net';
import type {Duplex} from 'node:stream';
import {WebSocket} from 'ws';
import {createWorldServer} from '../server/app';
import {BuildStore} from '../server/build-store';
import {WorldJournal} from '../server/journal';
import {decodeMessage,encodeMessage,PROTOCOL_VERSION,packLook} from '../shared/network';
import {addItems,emptyInventory} from '../shared/inventory';
import {buildCell} from '../shared/object-registry';
import {replayGround} from '../shared/terrain-stroke';

const config={seed:'multiplayer-check',islandSizeMeters:1024};
const identity='browser-single-test-00001',partner='browser-second-test-00002';
const strict=!process.argv.includes('--trust');
const output=strict?'artifacts/multiplayer':'artifacts/multiplayer-trust';
mkdirSync('artifacts',{recursive:true});
const directory=mkdtempSync(join(tmpdir(),'island-playtest-'));
const store=new BuildStore(config);
const server=createWorldServer(config,{saveDirectory:directory,antiCheatEnabled:strict});
let browser:Browser|undefined,frontend:Awaited<ReturnType<typeof createServer>>|undefined;
let page:Page|undefined,peer:WebSocket|undefined;
const errors:string[]=[],peerEvents:any[]=[];
const report:any={clients:2,renderedClients:1,protocolClients:1,strict,liveMultiplayerTested:false};
const stage=(name:string)=>{report.stage=name;console.log(name);};
const separation=(a:number[],b:number[])=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const waitPeer=async(type:string,predicate:(m:any)=>boolean=()=>true)=>{
  const deadline=Date.now()+25_000;
  do{
    const event=peerEvents.find(m=>m.type===type&&predicate(m));
    if(event)return event;
    await new Promise(r=>setTimeout(r,25));
  }while(Date.now()<deadline);
  throw Error('Protocol peer missed '+type);
};

try{
  stage('Prepare disposable inventory and delayed region load');
  const journal=new WorldJournal(directory,store.worldKey);
  let pack=emptyInventory();
  for(const item of ['shovel','hammer','wall-wood','bench','sea-chest'])pack=addItems(pack,item,1)!;
  await journal.loadWorld();await journal.append({kind:'inventory',inventory:{id:identity,state:pack}});await journal.close();
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const api='http://127.0.0.1:'+(server.address()as AddressInfo).port;
  let loads=0;
  server.prependListener('request',(req,res)=>{
    if(req.url?.startsWith('/api/builds?')&&loads++===0){
      const end=res.end.bind(res);
      (res as any).end=(...args:any[])=>{setTimeout(()=>end(...args),1200);return res;};
    }
  });
  // Only the rendered client traverses this proxy. Hold its replacement
  // connections closed during the outage. The observer remains online.
  const sockets=new Set<Duplex>();
  let outage=false;
  frontend=await createServer({configFile:false,server:{hmr:false,watch:null,port:0,host:'127.0.0.1',
    proxy:{'/api':{target:api,ws:true}}},logLevel:'error'});
  frontend.httpServer!.on('upgrade',(req,socket)=>{
    if(req.url!=='/api/events')return;
    if(outage){socket.destroy();return;}
    sockets.add(socket);socket.once('close',()=>sockets.delete(socket));
  });
  await frontend.listen();
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',
    args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--disable-gpu-watchdog','--disable-dev-shm-usage']});
  const p=page=await browser.newPage({viewport:{width:1000,height:630}});
  p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>{errors.push(d.message());void d.dismiss();});
  await p.addInitScript('window.__name = fn => fn');
  await p.addInitScript(id=>localStorage.setItem('island-z-player-v1',JSON.stringify({id,nickname:'Explorer'})),identity);
  const ready=async()=>{
    await p.waitForFunction(()=>{
      const a=(window as any).__island;
      if(a?.failed)throw Error(document.getElementById('message')!.textContent!);
      return a?.multiplayer.connected&&a.player.ready&&a.building.connection==='Connected';
    },null,{timeout:160000});
    await p.evaluate(()=>{(window as any).__island.renderer.quality='low';});
  };
  await p.goto(frontend.resolvedUrls!.local[0]);
  await ready();
  if(!loads)throw Error('Missing delayed baseline');
  report.delayedBaselineMs=1200;
  stage('Exchange remote motion and view angles');
  peer=new WebSocket(api.replace(/^http/,'ws')+'/api/events');
  peer.on('message',data=>{
    const bytes=new Uint8Array(data as Buffer),m=decodeMessage(bytes);
    peerEvents.push({...m,bytes:bytes.length});
    if(m.type==='error')errors.push(m.error);
  });
  await waitPeer('hello');
  peer.send(encodeMessage({type:'join',version:PROTOCOL_VERSION,identity:partner,nickname:'Partner'}));
  const {state:initial}=await waitPeer('welcome');
  const [x,,z]=initial.feet;
  const cells=[-512,0,512].flatMap(u=>[-512,0,512].map(v=>buildCell(x+u,z+v)));
  peer.send(encodeMessage({type:'subscribe',cells,generation:1}));await waitPeer('subscribed');
  await waitPeer('players',m=>m.players.some((v:any)=>v.id===identity));
  const steps=Array.from({length:24},(_,i)=>({seq:i+1,input:{x:0,z:1,sprint:false,jump:false}}));
  const state={...initial,feet:[x,initial.feet[1],z+.8]};
  peer.send(encodeMessage({type:'inputs',look:packLook(.66,.32),steps,...(strict?{}:{state,stateSeq:24})}));
  const moved=await waitPeer('players',m=>m.players.some((v:any)=>v.id===partner&&v.ack===24&&separation(v.state.feet,initial.feet)>.16));
  const peerFeet=moved.players.find((v:any)=>v.id===partner).state.feet;
  await p.waitForFunction(({partner,peerFeet})=>{
    const q=(window as any).__island.renderer.remotePlayers.find((v:any)=>v.id===partner);
    return q&&Math.abs(q.yaw-.66)<.01&&Math.hypot(q.feet[0]-peerFeet[0],q.feet[2]-peerFeet[2])<1.5;
  },{partner,peerFeet});
  report.liveMultiplayerTested=true;report.protocolPeerMovement={startFeet:initial.feet,afterFeet:peerFeet};
  const feet=()=>p.evaluate(()=>[...(window as any).__island.player.feet] as number[]);
  const before=await feet();
  await p.locator('#world').click({position:{x:90,y:120}});
  await p.waitForFunction(()=>document.pointerLockElement===document.querySelector('#world'));
  await p.keyboard.down('w');await p.waitForTimeout(600);await p.keyboard.up('w');await p.waitForTimeout(420);
  const after=await feet();
  if(separation(before,after)<.2)throw Error('Authoritative movement did not progress');
  report.movement={before,after};

  stage('Disconnect one client and verify prediction, grace limit and convergence');
  if(!sockets.size)throw Error('Missing browser socket');
  outage=true;for(const socket of sockets)socket.destroy();
  await p.waitForFunction(()=>!(window as any).__island.multiplayer.connected);
  await p.keyboard.down('a');await p.waitForTimeout(760);
  const offline=await feet();
  if(separation(offline,after)<.1)throw Error('Local prediction did not advance');
  // A turn keeps the two legs distinguishable even if frame pacing
  // shifts the first key release by a few hundred milliseconds.
  await p.keyboard.up('a');await p.waitForTimeout(810);
  await p.keyboard.down('w');await p.waitForTimeout(740);
  const stopped=await feet();
  await p.waitForTimeout(340);
  if(separation(stopped,await feet())>.025)throw Error('Prediction did not stop at grace limit');
  await p.keyboard.up('w');outage=false;
  await ready();await p.waitForTimeout(500);
  const reconciled=await feet();
  const serverFeet=peerEvents.filter(m=>m.type==='players').at(-1).players.find((v:any)=>v.id===identity)?.state.feet;
  const {resumeReason,resumeInputCount}=await p.evaluate(()=>(window as any).__island.multiplayer.metrics);
  report.reconnect={offline,stopped,reconciled,serverFeet,resumeReason,resumeInputCount};
  if(strict&&(resumeReason!=='accepted'||!resumeInputCount))throw Error('Server rejected offline inputs: '+resumeReason);
  if(!serverFeet||separation(reconciled,serverFeet)>.7)throw Error('Reconnected client did not converge');
  if(strict&&separation(reconciled,after)<.16)throw Error('Server did not replay offline inputs');
  if(!strict&&separation(reconciled,after)>1.5)throw Error('Trusted position did not restore');

  const place=async(item:string,slot:number)=>{
    const placed=await p.evaluate(({item,slot})=>{
      const a=(window as any).__island,b=a.building;
      b.select(slot);
      if(b.definitionId!==item)throw Error('Missing fixture item '+item);
      const old=new Set(b.pending.keys()),reasons=new Set();
      for(const pitch of [-.79,-.935,-.71,-1.07,-.63,-.52])for(let i=0;i<32;i++){
        a.camera.yaw=i*Math.PI/16;a.camera.pitch=pitch;b.update(0);
        if(!b.preview?.valid){reasons.add(b.preview?.reason);continue;}
        const center=b.preview.object.position;
        if(item==='bench'&&(b.preview.object.normal[1]<.93||Math.abs(center[1]-a.player.feet[1])>.63))continue;
        const d=Math.hypot(center[0]-a.camera.position[0],center[2]-a.camera.position[2]);
        if(d>2.65||d<1.17)continue;
        b.place();
        return [...b.pending.keys()].find(id=>!old.has(id));
      }
      throw Error('Could not place '+item+' · '+[...reasons].join(', '));
    },{item,slot});
    if(!placed)throw Error('No valid local placement for '+item);
    const world=await waitPeer('world',m=>m.objects?.some((o:any)=>o.id===placed));
    await p.waitForFunction(id=>{
      const b=(window as any).__island.building;
      return !b.pending.size&&b.scene.placed.get(id)?.object;
    },placed);
    return world.objects.find((o:any)=>o.id===placed);
  };
  const face=async(id:string,height:number,slot:number)=>{
    await p.evaluate(({id,height,slot})=>{
      const {building:b,camera:c}=(window as any).__island;
      const [x,y,z]=b.scene.placed.get(id).object.position;
      const [ax,ay,az]=c.position,dx=x-ax,dz=z-az;
      c.yaw=Math.atan2(dx,-dz);c.pitch=Math.atan2(y+height-ay,Math.hypot(dx,dz));
      b.select(slot);b.update(0);
      if(b.scene.raycast([...c.position],c.forward,4)?.solid?.id!==id)throw Error('Placed object obstructed');
    },{id,height,slot});
  };
  stage('Place a shared bench, sit and stand through the game controls');
  const bench=await place('bench',3);
  await face(bench.id,.465,8);
  await p.keyboard.press('f');
  await p.waitForFunction(()=>(window as any).__island.camera.rest?.kind==='sit');
  await waitPeer('players',m=>m.players.some((v:any)=>v.id===identity&&v.rest?.kind==='sit'));
  await p.keyboard.press('f');
  await p.waitForFunction(()=>{const c=(window as any).__island.camera;return !c.rest&&!c.settling;});
  report.bench=bench.id;
  stage('Build and carve a wall, then compare the authoritative voxels');
  const wall=await place('wall-wood',2);
  report.client=await p.evaluate(()=>{
    const {renderer:r,stream:s}=(window as any).__island;
    return {software:!!r.software,workers:s.workers.length,cores:navigator.hardwareConcurrency,loading:s.loading};
  });
  report.build={wall,metrics:await p.evaluate(()=>(window as any).__island.multiplayer.metrics)};
  const waitEdited=(id:string)=>p.waitForFunction(id=>{
    const d=(window as any).__island.building.destruction,r=d.authoritative.get(id);
    return r?.revision>0&&!d.pending.size&&!d.workerBusy&&(r.removed||d.generated.get(id)===r.revision);
  },id,{timeout:45000});
  const readBricks=()=>p.evaluate(id=>{
    const r=(window as any).__island.building.destruction.authoritative.get(id);
    return Object.entries(r.volume.bricks).map(([k,v])=>[k,Array.from(v as Int16Array)]).sort();
  },wall.id);
  let expected:unknown,revision=0;
  for(const height of [1.2,1.68]){
    if(revision){
      await p.waitForTimeout(500);
      const base=await p.evaluate(id=>{
        const {building,renderer}=(window as any).__island;
        return renderer.solidPatchBase(building.destruction.authoritative.get(id));
      },wall.id);
      if(base!==revision)throw Error('Confirmed wall unavailable for a local second strike');
    }
    await face(wall.id,height,1);
    await p.evaluate(async()=>{await (window as any).__island.building.destruction.stroke();});
    const wallEvent=await waitPeer('world',m=>m.patch?.solids?.some((r:any)=>r.id===wall.id&&r.revision>revision));
    const canonical=wallEvent.patch.solids.find((r:any)=>r.id===wall.id);
    await waitEdited(wall.id);
    const bricks=await readBricks();
    expected=Object.entries(canonical.volume.bricks).map(([k,v])=>[k,Array.from(v as Int16Array)]).sort();
    if(!bricks.length||JSON.stringify(bricks)!==JSON.stringify(expected))throw Error('Browser and peer wall volumes differ');
    revision=canonical.revision;
    report.cut={id:wall.id,revision,brickCount:bricks.length};
  }

  stage('Excavate across cell boundaries and compare every soil sample');
  await p.waitForTimeout(500);
  await p.evaluate(async()=>{
    const a=(window as any).__island,b=a.building,c=a.camera;b.select(0);
    for(let i=0;i<24;i++){
      c.yaw=i*Math.PI/12;c.pitch=-.936;
      const hit=b.scene.raycast([...c.position],c.forward,4,false,true);
      if(hit?.solid?.prop.kind!=='terrain')continue;
      b.update(0);await b.destruction.stroke();return;
    }
    throw Error('Could not find a patch of open terrain');
  });
  const dig=await waitPeer('world',m=>!!m.excavation);
  const cellsDug=replayGround(dig.excavation,xyz=>store.scene.terrainRecord(xyz));
  if(!cellsDug?.length)throw Error('Peer could not replay the ground stroke');
  const soil=(array:any[])=>array.map(r=>[r.id,r.revision,Array.from(r.volume.soil as Int16Array)]).sort();
  const readSoil=()=>p.evaluate(()=>[...(window as any).__island.building.destruction.authoritative.values()]
    .filter((r:any)=>r.prop.kind==='terrain'&&r.revision).map((r:any)=>[r.id,r.revision,Array.from(r.volume.soil as Int16Array)]).sort());
  const checkSoil=async()=>{
    await p.waitForFunction(ids=>{
      const d=(window as any).__island.building.destruction;
      return !d.pending.size&&ids.every(id=>d.authoritative.get(id)?.revision>0);
    },cellsDug.map(r=>r.id));
    if(JSON.stringify(await readSoil())!==JSON.stringify(soil(cellsDug)))throw Error('Browser and peer soil samples differ');
  };
  await checkSoil();
  if(dig.bytes>2048)throw Error('Single shovel stroke exceeded the event budget');
  report.ground={cells:cellsDug.length,bytes:dig.bytes};
  // Inspect the frame after staging. Software adapters can spend several
  // seconds on a frame and an acknowledged cut may outlive its preview.
  await p.waitForFunction(()=>{
    const {renderer:r,building:b}=(window as any).__island;
    const d=b.destruction;
    return !r.editObservers.length&&!d.tasks.size&&!d.workerBusy;
  },null,{timeout:60000});
  report.performance=await p.evaluate(()=>(window as any).__island.building.destruction.performanceReport());
  await p.screenshot({path:output+'.png',timeout:60000});
  stage('Reload and verify the persisted excavation, wall and bench');
  await p.keyboard.press('Escape');
  await p.reload();await ready();await waitEdited(wall.id);await checkSoil();
  if(JSON.stringify(await readBricks())!==JSON.stringify(expected))throw Error('Reload changed wall geometry');
  report.reload=await p.evaluate(benchId=>{
    const a=(window as any).__island;
    return {feet:[...a.player.feet],bench:!!a.building.scene.placed.get(benchId),
      oxygen:a.player.oxygen,stamina:a.player.stamina,gpuErrors:a.renderer.errors};
  },bench.id);
  if(!report.reload.bench||report.reload.gpuErrors?.length||errors.length)throw Error('Reload or renderer failed');
  report.server=await(await fetch(api+'/api/performance')).json();
  report.passed=true;
}catch(error){
  if(page&&!page.isClosed())report.debug=await page.evaluate(()=>{
    const a=(window as any).__island,b=a?.building;
    return {failed:a?.failed,overlay:document.getElementById('message')?.textContent,
      status:b?.connection,notice:b?.notice,feet:a&&[...a.player.feet],network:a?.multiplayer.metrics,
      controls:document.getElementById('build-controls')?.textContent,gpu:a?.renderer.errors,
      frames:b?.destruction.debugReport()};
  }).catch(()=>null);
  report.error=String(error);
  throw error;
}finally{
  report.errors=errors;
  writeFileSync(output+'-validation.json',JSON.stringify(report,null,2));
  peer?.terminate();await browser?.close();await frontend?.close();
  server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
  rmSync(directory,{recursive:true,force:true});
}
console.log(JSON.stringify(report,null,2));
