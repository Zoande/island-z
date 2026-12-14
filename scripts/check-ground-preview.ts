import {createServer} from 'vite';
import {chromium} from 'playwright';
import {mkdirSync,writeFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';

/** Browser worker round trip including prediction input, mesh generation and
 * transfer. This is measured separately from GPU display and network receipts. */
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:0,strictPort:false},logLevel:'error'});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--disable-gpu']});
try {
  const page=await browser.newPage();
  await page.addInitScript('window.__name = fn => fn'); // tsx preserves names in serialized callbacks
  await page.route('**/preview-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Ground worker</title>'}));
  await page.goto(new URL('/preview-test',vite.resolvedUrls!.local[0]).href);
  const report=await page.evaluate(async()=>{
    const [terrain,destruction,stamps]=await Promise.all(['/shared/terrain-volume.ts','/shared/destruction.ts','/shared/terrain-stroke.ts'].map(p=>import(p)));
    const boot=performance.now();
    const worker=new Worker('/client/ground.worker.ts',{type:'module'});
    const results=[];
    try{
      await new Promise<void>((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(new Error('Worker initialization timed out')),10000);
        worker.onmessage=e=>{if(e.data.ready){clearTimeout(timeout);resolve();}};
        worker.onerror=e=>{clearTimeout(timeout);reject(new Error(e.message));};
      });
      const initialization=Math.round(performance.now()-boot);
      for(const tool of ['hands','shovel','pickaxe','hoe','hammer']){
        const times:number[]=[];
        let cold=0,triangles=0,bytes=0;
        for(let i=0;i<26;i++){
          // Four-way seams and diagonal strokes alongside ordinary cell interiors.
          const x=i%3===0?0:Math.sin(i)*3,z=i%3===0?0:Math.cos(i)*3,y=.33+.07*x-.12*z;
          const eye=[x,y,z],direction=i%2===0?[0,-1,0]:[.6,-.8,0];
          const ground=(p:number[])=>terrain.terrainRecord(p,(x:number,z:number)=>({height:.33+.07*x-.12*z,normal:[0,1,0]}),()=>[0,.8,.2,0,0,0,0,0]);
          const start=performance.now();
          const brush=destruction.actionBrush(ground(eye),eye,direction,false,i,tool);
          const stroke=stamps.terrainStroke(brush,eye);
          const input={signature:tool+i,cells:stamps.groundInputs(stroke,ground),strokes:[stroke]};
          const data=await new Promise<any>((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(new Error('Ground worker timed out')),10000);
            worker.onmessage=e=>{clearTimeout(timeout);resolve(e.data);};
            worker.onerror=e=>{clearTimeout(timeout);reject(new Error(e.message));};
            worker.postMessage(input);
          });
          const elapsed=performance.now()-start;
          if(i===0)cold=elapsed;
          if(i>=6)times.push(elapsed);
          if(data.error||!data.cells?.length||data.signature!==input.signature)throw Error(data.error??'Missing prediction');
          for(const cell of data.cells)for(const mesh of cell.meshes){
            triangles+=mesh.indices.length/3;
            bytes+=mesh.indices.byteLength+mesh.vertices.byteLength;
          }
        }
        times.sort((a,b)=>a-b);
        results.push({tool,startupMs:tool==='hands'?initialization:0,firstMs:Math.round(cold),p50Ms:+times[9].toFixed(2),p95Ms:+times[18].toFixed(2),
          meanTriangles:Math.round(triangles/26),meanKB:Math.round(bytes/26/1000)});
      }
      return results;
    }finally{worker.terminate();}
  });
  console.table(report);
  mkdirSync('artifacts',{recursive:true});
  writeFileSync('artifacts/ground-preview.json',JSON.stringify(report,null,2));
  for(const entry of report){
    assert(entry.meanTriangles>0);
    if(process.argv.includes('--check'))assert(entry.p95Ms<50,entry.tool+' preview exceeded 50 ms');
  }
}finally{await browser.close();await vite.close();}
