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
  assert.deepEqual(errors,[]);
  console.log('First arrival, keyboard submission and returning identity passed.');
}finally{
  await browser?.close();
  await front.close();
}
