import {chromium} from 'playwright';
import {createServer} from 'vite';
import {mkdirSync,writeFileSync,readdirSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {forestVariants} from '../shared/species';

const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--disable-gpu']});
try{
  const variants=readdirSync('public/models').filter(n=>n.endsWith('-solid.json')).map(n=>n.replace('-solid.json',''))
    .concat(forestVariants.map(({kind,model})=>kind+'-'+model))
    .filter(n=>!process.argv[2]||n===process.argv[2]);
  assert(variants.length);
  const page=await browser.newPage(),downloads:string[]=[];
  page.on('request',req=>{if(req.url().includes('/solids/'))downloads.push(req.url());});
  await page.addInitScript('window.__name = fn => fn');
  await page.route('**/stack-check',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html></html>'}));
  await page.goto(new URL('/stack-check',vite.resolvedUrls!.local[0]).href);
  const report=await page.evaluate(async list=>{
    const [destruction,{SparseVolume}]=await Promise.all(['/shared/destruction.ts','/shared/volume.ts'].map(p=>import(p)));
    const full=new Worker('/client/volume.worker.ts',{type:'module'}),preview=new Worker('/client/prediction.worker.ts',{type:'module'});
    const send=(worker:Worker,job:unknown)=>new Promise<any>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Tree worker timed out')),15000);
      worker.onmessage=e=>{clearTimeout(timer);if(e.data.error)reject(Error(e.data.stack??e.data.error));else resolve(e.data);};
      worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
      worker.postMessage(job);
    });
    const results=[];
    const boot=performance.now();
    const init=await new Promise<boolean>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Preview warmup timed out')),15000);
      preview.onmessage=e=>{clearTimeout(timer);resolve(e.data.ready);};
      preview.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
    });
    if(!init)throw Error('Missing warmup reply');
    const startupMs=Math.round(performance.now()-boot);
    try{
      for(const name of list){
        const [kind,variant]=name.split('-');
        if(['birch','oak','palm'].includes(kind))destruction.treeSolidAssets.set(name,await(await fetch(`/models/${name}-solid.json`)).json());
        let record=destruction.recordFor(name,{kind,x:0,y:0,z:0,scale:1,variant:+variant,rotation:0},[]);
        const first=record.source.primitives[0],x=(first.a[0]+first.b[0])*.5,y=(first.a[1]+first.b[1])*.5;
        for(let i=0;i<2;i++){
          const v=new SparseVolume(record.source,record.volume,true);
          const hit=v.ray([x,y+i*.32,3],[0,0,-1],6);
          if(!hit)throw Error('No trunk hit on '+name);
          const brush=destruction.actionBrush(record,hit.point,[0,0,-1],false,i,'axe');
          const start=performance.now();
          const prediction=await send(preview,{signature:name+i,record,strokes:[{action:'cut',brush}]});
          const previewMs=Math.round(performance.now()-start);
          if(!prediction.meshes.some((m:any)=>m.indices.length))throw Error('Empty cut preview on '+name);
          record=prediction.record;
          const ready=await send(full,{id:i+1,source:record.source,state:record.volume,task:'mesh',lods:true,templateUrl:`/models/solids/${name}.contour.gz`});
          const meshes=ready.result;
          if(!meshes.some((m:any)=>m.material==='wood-interior'&&m.indices.length))throw Error('No exposed wood on '+name);
          if(!meshes.every((m:any)=>m.vertices.every(Number.isFinite)&&m.indices.every((j:number)=>j<m.vertices.length/16)))throw Error('Bad mesh on '+name);
          results.push({name,hit:i+1,previewMs,meshMs:Math.round(ready.milliseconds),triangles:meshes.reduce((n:number,m:any)=>n+m.indices.length/3,0),
            edit:Math.round(prediction.editMs),mesh:Math.round(prediction.meshMs),startupMs:!results.length?startupMs:0,bytes:meshes.reduce((n:number,m:any)=>n+m.indices.byteLength+m.vertices.byteLength,0)});
        }
      }
    }finally{preview.terminate();full.terminate();}
    return results;
  },variants);
  assert.deepEqual(downloads,[]);
  console.table(report);
  const elapsed=report.map(r=>r.previewMs).sort((a,b)=>a-b);
  console.log({models:variants.length,cuts:report.length,downloads:downloads.length,
    medianMs:elapsed[Math.floor(elapsed.length*.5)],p95ms:elapsed[Math.ceil(elapsed.length*.95)-1]});
  mkdirSync('artifacts',{recursive:true});
  writeFileSync('artifacts/solid-worker-validation.json',JSON.stringify({report,downloads},null,2));
}finally{await browser.close();await vite.close();}
