import {chromium,type Browser} from 'playwright';
import {createServer} from 'vite';
import {mkdirSync} from 'node:fs';
import {strict as assert} from 'node:assert';

// Hold the world request at the title screen. No GPU or persistent player
// is needed to exercise a new browser profile and a returning one.
const front=await createServer({configFile:false,server:{hmr:false,watch:null,port:0,host:'127.0.0.1'},logLevel:'error'});
let browser:Browser|undefined;
try{
  await front.listen();
  mkdirSync('artifacts',{recursive:true});
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium'});
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{errors.push(d.message());void d.dismiss();});
  await page.route('**/api/world',()=>{});
  await page.addInitScript('window.__name = fn => fn');
  await page.goto(front.resolvedUrls!.local[0]);
  const name=page.locator('#nickname'),submit=page.locator('#join button');
  await name.waitFor({timeout:5000});
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:'artifacts/arrival.png'});
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'artifacts/arrival-mobile.png'});
  const bounds=await submit.boundingBox();
  assert(bounds&&bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=390&&bounds.y+bounds.height<=844);
  await name.fill('   ');assert(await submit.isDisabled());
  await name.fill('  Fern Meadow  ');await name.press('Enter');
  const profile=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('island-z-player-v1')!));
  const saved=await profile();
  assert.equal(saved.nickname,'Fern Meadow');assert.match(saved.id,/^[-a-zA-Z0-9]{16,100}$/);
  assert(await name.isHidden());
  await page.reload();
  await page.locator('#overlay').waitFor();
  assert(await name.isHidden());assert.deepEqual(await profile(),saved);
  // Real HUD markup and controllers over a static backdrop while the
  // world is paused. The landscape check also exercises these in WebGPU.
  await page.evaluate(async()=>{
    const load=(path:string)=>import(/* @vite-ignore */path);
    const [{InventoryController},{createHud},{healthyBody}]=await Promise.all([
      load('/client/inventory.ts'),load('/client/hud.ts'),load('/shared/health.ts')
    ]);
    const overlay=document.querySelector<HTMLElement>('#overlay')!;
    const background=getComputedStyle(overlay).backgroundImage.split('url(').at(-1);
    document.querySelector<HTMLElement>('#world')!.style.background='url('+background+' center/cover';
    overlay.classList.add('hidden');
    const slots=Array.from({length:29},(_,i)=>i<3?{item:['wood','stone','shovel'][i],count:[12,5,1][i]}:null);
    const state={revision:0,slots,offhand:null};
    const inventory=new InventoryController({canvas:document.querySelector('#world')},{
      getInventory:()=>state,getSelected:()=>2,isConnected:()=>true
    });
    inventory.update(state,healthyBody());
    const hud=createHud();
    hud.conditions('Split Rock Cove','11:03','Scattered cloud','Online',63);
    hud.update(-Math.PI/2,{oxygen:60,oxygenCapacity:60,stamina:88});
    document.querySelector('#build-hint')!.textContent='Field shovel';
    document.querySelector<HTMLElement>('#build-controls')!.hidden=false;
    document.querySelector('#build-controls')!.textContent='Gravel · Right-click scoop · Hold R to fill';
  });
  assert.equal(await page.locator('#bearing').textContent(),'270°');
  assert(await page.locator('#oxygen').isHidden());
  for(const [width,height] of [[1440,820],[1024,640],[800,490],[680,510],[390,844]]){
    await page.setViewportSize({width,height});
    await page.screenshot({path:'artifacts/hud-'+width+'.png'});
    const overlaps=await page.evaluate(()=>{
      const keys=['.location','.compass','.status-pill','.panel','.vitals','.body-health-hud','.quick-actions','.hotbar'];
      const faults:string[]=[];
      keys.forEach((a,i)=>{
        const x=document.querySelector(a)!.getBoundingClientRect();
        if(x.left<0||x.top<0||x.right>innerWidth||x.bottom>innerHeight)faults.push('out of bounds '+a);
        for(const b of keys.slice(i+1)){
          const y=document.querySelector(b)!.getBoundingClientRect();
          if(x.left<y.right&&x.right>y.left&&x.top<y.bottom&&x.bottom>y.top)faults.push(a+' and '+b);
        }
      });
      return faults;
    });
    assert.deepEqual(overlaps,[],width+'px '+overlaps.join(', '));
  }
  await page.evaluate(async()=>{
    const path='/client/hud.ts';
    const {createHud}=await import(/* @vite-ignore */path);
    createHud().update(2*Math.PI-.001,{swimming:true,underwater:true,oxygenCapacity:60,oxygen:10,oxygenDrainRate:2,stamina:39});
  });
  assert(await page.locator('#oxygen').isVisible());
  assert.equal(await page.locator('#oxygen-time').textContent(),'5s');
  assert.equal(await page.locator('#bearing').textContent(),'000°');
  assert.deepEqual(errors,[]);
  console.log('First arrival, keyboard submission, returning identity and HUD layout passed.');
}finally{
  await browser?.close();
  await front.close();
}
