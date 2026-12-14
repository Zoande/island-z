import {lodge} from './lodge';
import {seatPose} from '../shared/rest';
import {chromium,type Browser} from 'playwright';
import {createServer} from 'vite';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import type {AddressInfo} from 'node:net';
import {createWorldServer} from '../server/app';

// Visual regression fixture. Each run owns a new server and save directory.
// Never point a camera test at an existing island or write to a player's save.
const option=(flag:string,fallback:string)=>process.argv.find(a=>a.startsWith('--'+flag+'='))?.split('=')[1]??fallback;
const hud=process.argv.includes('--hud'),noPrepass=process.argv.includes('--no-prepass');
const view=option('view','shore');
const quality=option('quality','low');
const hour=Number(option('hour','9')),age=Number(option('age','60'));
const size=Number(option('size','4096')),width=Number(option('width','1200')),height=Number(option('height','690'));
const seed=option('seed','island-z');
if(!['title','cutaway','trench','windfall','falls','brook','arch','grotto','gallery','crew','lodge','workshop','shore','summit','beach','meadow','overlook'].includes(view)||!['low','medium','high'].includes(quality)
  ||![hour,age,size,width,height].every(Number.isFinite))throw Error('Invalid landscape fixture');
const name='artifacts/'+(hud?'hud-':'')+(noPrepass?'single-':'')+view+'-'+quality+'-'+hour+'-'+age;
const saves=mkdtempSync(join(tmpdir(),'island-landscape-'));
const server=createWorldServer({seed,islandSizeMeters:size},{saveDirectory:saves});
let browser:Browser|undefined;
let frontend:Awaited<ReturnType<typeof createServer>>|undefined;
const errors:string[]=[];
try{
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const target='http://127.0.0.1:'+(server.address()as AddressInfo).port;
  frontend=await createServer({configFile:false,server:{hmr:false,watch:null,port:0,host:'127.0.0.1',proxy:{'/api':{target,ws:true}}},logLevel:'error'});
  await frontend.listen();
  const url=frontend.resolvedUrls!.local[0]+'?profile=1';
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',
    args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist','--disable-gpu-watchdog','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width,height}});
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript('window.__name = fn => fn');
  await page.addInitScript(()=>localStorage.setItem('island-z-player-v1',JSON.stringify({id:'local-landscape-observer-01',nickname:'Observer'})));
  await page.goto(url);
  await page.waitForFunction(()=>!!(window as any).__island||document.querySelector('#overlay-title')?.textContent?.includes('attention'),null,{timeout:180000});
  const report=await page.evaluate(async({age,hour,view,quality,objects,rest,hud,noPrepass})=>{
    const game=(window as any).__island;
    if(!game)throw Error(document.querySelector('#message')?.textContent??'Initialization failed');
    const {camera,world,renderer,stream}=game;
    // Keep an identical pose and light through streaming. Submission is
    // delayed on readback-only adapters to avoid queuing obsolete frames.
    game.multiplayer.update=()=>{};
    if(!hud){game.building.update=()=>{};document.getElementById('app')!.style.display='none';}
    const [x,z]=world.landing(),s=world.relief.cove.scale;
    const poses:Record<string,number[]>={
      cutaway:[-1.071,.015,2.52,-.217,-.123],trench:[2.15,2.6,2.26,-.46,-.53],title:[-5.06,-6.32,2.52,-.462,.003],
      windfall:[15,-14.5,1.81,2.025,-.18],
      falls:[101,-178,4.89,1.33,.16],brook:[63,-183,4.8,1.62,.109],
      arch:[-2.45,-68,5.4,-.23,.14],grotto:[56,-123.1,2.1,1.56,.318],gallery:[86.43,-123.78,1.635,-1.62,-.064],
      crew:[1.065,6.69,2.38,-.15,-.119],lodge:[5.6,10.96,3.07,-.575,-.034],
      workshop:[2.17,.728,2.52,-1.189,-.298],shore:[0,0,1.968,0,-.04],
      overlook:[60,-39,14,-.59,-.22],beach:[-10,-24,1.65,-.35,.03],
      summit:[182,-980,65,-.52,-.04],meadow:[93,-314,1.67,-.10,.12]};
    const [u,v,h,yaw,pitch]=poses[view];
    const built=view==='cutaway'||view==='crew'||view==='lodge'||view==='workshop';
    const px=x+u*(built?1:s),pz=z+v*(built?1:s);
    const scene=game.building.scene,ground=scene.terrain(x,z).height;
    const trench=view==='trench'?await (await import('/scripts/trench.ts' as string)).digTrench(scene,renderer,x,z):undefined;
    const wall=view==='cutaway'?objects.find(o=>o.definitionId==='wall-wood'&&o.position[0]<0&&o.position[2]===-1.5):undefined;
    if(wall)wall.definitionId='wall-log';
    if(built)for(const obj of objects){
      const [u,h,v]=obj.position;
      obj.position=[x+u,ground+.838+h,z+v];
      scene.add(obj);
    }
    const cutaway=wall?await (await import('/scripts/cutaway.ts' as string)).cutaway(scene,renderer,wall):undefined;
    if(view==='crew'){
      rest.position=[x+rest.position[0],ground+.838+rest.position[1],z+rest.position[2]];
      renderer.remotePlayers=[
        {id:'p4',nickname:'Kai',feet:[x-2,ground+.838,z+3.4],grounded:true,yaw:2.17,pitch:.072,rest},
        {id:'p0',nickname:'Rowan',feet:[x+.79,ground+.838,z+3.68],tool:'pickaxe',grounded:true,yaw:3.39,pitch:.06},
        {id:'p1',nickname:'Aster',feet:[x-.27,ground+.838,z+2.52],tool:'axe',grounded:true,yaw:2.72,pitch:-.04},
        {id:'p2',nickname:'Fenn',feet:[x+2.09,ground+.838,z+2.85],grounded:true,yaw:-.58,pitch:-.22,posture:'crouch'},
      ];
    }
    camera.position.set([px,(built?ground:scene.terrain(px,pz).height)+h,pz]);
    camera.yaw=yaw;camera.pitch=pitch;
    renderer.quality=quality;
    if(noPrepass)renderer.depthPrepass=false;
    stream.update(px,pz,renderer.distance);
    const render=renderer.render.bind(renderer);
    return await new Promise<Record<string,unknown>>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Timed out waiting for final landscape frame')),300000);
      const finish=()=>{
        if(renderer.software?.busy){setTimeout(finish,50);return;}
        clearTimeout(timer);
        resolve({trench,cutaway,camera:Array.from(camera.position),yaw,pitch,weather:renderer.conditions,
          adapter:renderer.software?'software readback':'canvas',...renderer.resources});
      };
      renderer.render=(c:unknown,stream:any)=>{
        if(game.failed){reject(Error('Renderer failed'));return;}
        if(stream.loading||stream.pending.length||renderer.software?.busy){renderer.ingest(stream);return;}
        renderer.islandAge=age;renderer.daylightHour=hour;
        render(c,stream,60);
        renderer.render=()=>{};
        requestAnimationFrame(finish);
      };
    });
  },{age,hour,view,quality,hud,noPrepass,objects:lodge(),rest:seatPose(lodge().find(o=>o.definitionId==='chair')!)});
  if(errors.length)throw Error(errors.join('\n'));
  mkdirSync('artifacts',{recursive:true});
  if(hud){
    await page.locator('#overlay.hidden').waitFor({state:'attached',timeout:30000});
    await page.evaluate(()=>document.fonts.ready);
  }
  await page.screenshot({path:name+'.png',timeout:60000});
  if(view==='title')await page.screenshot({path:name+'.jpg',type:'jpeg',quality:90,timeout:60000});
  const result={view,quality,hour,age,noPrepass,seed,size,width,height,...report};
  writeFileSync(name+'.json',JSON.stringify(result,null,2));
  console.log(name+'.png',result);
}finally{
  await browser?.close();
  await frontend?.close();
  server.closeAllConnections();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  rmSync(saves,{recursive:true,force:true});
}
