import {chromium} from 'playwright';
import {createServer} from 'vite';
import {mkdirSync,writeFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';

// Production predictor and complete worker messages. Each swing starts on a
// fresh object so the cold and repeated first-hit paths remain comparable.
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:0,watch:null,hmr:false},logLevel:'error'});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--disable-gpu']});
try{
  const page=await browser.newPage();
  await page.addInitScript('window.__name = fn => fn');
  await page.route('**/prop-check',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html></html>'}));
  await page.goto(new URL('/prop-check',vite.resolvedUrls!.local[0]).href);
  const report=await page.evaluate(async()=>{
    const [d,{SparseVolume},{rockPoints}]=await Promise.all(['/shared/destruction.ts','/shared/volume.ts','/shared/rocks.ts'].map(p=>import(p)));
    const worker=new Worker('/client/prediction.worker.ts',{type:'module'});
    const send=(job?:unknown)=>new Promise<any>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Preview timed out')),15000);
      worker.onmessage=e=>{clearTimeout(timer);if(e.data.error)reject(Error(e.data.error));else resolve(e.data);};
      worker.onerror=e=>{clearTimeout(timer);reject(Error(e.message));};
      if(job)worker.postMessage(job);
    });
    const results=[];
    const boot=performance.now();
    try{
      if(!(await send()).ready)throw Error('Missing warmup reply');
      const startup=Math.round(performance.now()-boot);
      const cases=[
        ['wall-wood','hammer',0,1.2],['table','hatchet',.65,.32],['chair','hatchet',-.222,.26],
        ['sea-chest','hammer',.12,.35],['wall-log','axe',.08,1.05],['rock','pickaxe',0,.46]
      ] as const;
      for(const [kind,tool,x,y]of cases){
        const id=kind+'-target',object={id,definitionId:kind,position:[0,0,0],rotation:0,normal:[0,1,0],variant:0,support:{kind:'terrain'}};
        const record=d.recordFor(id,{kind,x:0,y:0,z:0,scale:1,variant:0,rotation:0},[rockPoints('island-z',0)],kind==='rock'?undefined:object);
        const v=new SparseVolume(record.source,record.volume,true);
        const times:number[]=[],edits:number[]=[],meshes:number[]=[];
        let cold=0,triangles=0;
        for(let i=0;i<21;i++){
          const hit=v.ray([x,y+i*.001,3],[0,0,-1],6);
          if(!hit)throw Error('No ray hit on '+kind);
          const brush=d.actionBrush(record,hit.point,[0,0,-1],false,i,tool);
          const start=performance.now();
          const prediction=await send({signature:kind+i,record,strokes:[{action:'cut',brush}]});
          const elapsed=performance.now()-start;
          if(!i)cold=elapsed;
          else {times.push(elapsed);edits.push(prediction.editMs);meshes.push(prediction.meshMs);}
          if(!prediction.meshes.some((m:any)=>m.indices.length)||!Object.keys(prediction.record.volume.bricks).length)
            throw Error('Empty cut preview on '+kind);
          for(const m of prediction.meshes)if(!m.vertices.every(Number.isFinite)||!m.indices.every((j:number)=>j<m.vertices.length/16))
            throw Error('Invalid mesh on '+kind);
          triangles+=prediction.meshes.reduce((n:number,m:any)=>n+m.indices.length/3,0);
        }
        const quantile=(a:number[],i=9)=>+a.sort((x,y)=>x-y)[i].toFixed(2);
        results.push({kind,tool,startup:results.length?0:startup,firstMs:+cold.toFixed(2),edit:quantile(edits),mesh:quantile(meshes),
          p50Ms:quantile(times),p95Ms:quantile(times,18),meanTris:Math.round(triangles/21)});
      }
      // Sweep two rows of connected strikes across one wall. Each reply
      // becomes the next baseline, like a player working at normal cadence.
      for(const [kind,tool]of [['wall-wood','hammer'],['wall-log','axe']]as const){
        const id=kind+'-worked',object={id,definitionId:kind,position:[0,0,0],rotation:0,normal:[0,1,0],variant:0,support:{kind:'terrain'}};
        let record=d.recordFor(id,{kind,x:0,y:0,z:0,scale:1,variant:0,rotation:0},[],object);
        const times:number[]=[],edits:number[]=[],meshes:number[]=[];
        let cold=0,triangles=0;
        for(let i=0;i<22;i++){
          const v=new SparseVolume(record.source,record.volume,true);
          const origin=[((i%11)-5)*.242,1.08+Math.floor(i/11)*.24,2];
          const hit=v.ray(origin,[0,0,-1],5);
          if(!hit)throw Error('Missing repeated strike '+i+' on '+kind);
          const brush=d.actionBrush(record,hit.point,[0,0,-1],false,i*7331+2919123890,tool);
          const start=performance.now();
          const prediction=await send({signature:kind+i,record,strokes:[{action:'cut',brush}],baseRevision:i?record.revision:undefined});
          const elapsed=performance.now()-start;
          if(!i)cold=elapsed;
          else {times.push(elapsed);edits.push(prediction.editMs);meshes.push(prediction.meshMs);}
          if(i&&prediction.baseRevision!==record.revision)throw Error('Missing local overlay for '+kind);
          if(i&&prediction.regions.some(([a,b]:[number[],number[]])=>b[0]-a[0]>1))
            throw Error('Repeated preview rebuilt old wall cuts');
          if(!v.edit(brush)||!d.sameSolidVolume({...record,volume:v.state},prediction.record))
            throw Error('Repeated strike diverged at '+i+' on '+kind);
          if(!prediction.meshes.some((m:any)=>m.indices.length))throw Error('Empty repeated cut preview on '+kind);
          record=prediction.record;
          triangles+=prediction.meshes.reduce((n:number,m:any)=>n+m.indices.length/3,0);
        }
        const quantile=(a:number[],q=.5)=>+a.sort((x,y)=>x-y)[Math.ceil(q*a.length)-1].toFixed(2);
        results.push({kind:kind+' ×22',tool,startup:0,firstMs:+cold.toFixed(2),edit:quantile(edits),mesh:quantile(meshes),
          p50Ms:quantile(times),p95Ms:quantile(times,.95),meanTris:Math.round(triangles/22)});
      }
      return results;
    }finally{worker.terminate();}
  });
  console.table(report);
  mkdirSync('artifacts',{recursive:true});
  writeFileSync('artifacts/prop-preview.json',JSON.stringify(report,null,2));
  if(process.argv.includes('--check'))for(const row of report)assert(row.p95Ms<50,row.kind+' preview exceeded 50 ms');
}finally{await browser.close();await vite.close();}
