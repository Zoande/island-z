/** A returning party at a worked shoreline. Own every file in a temporary
 * save, including the derived cell cache that is discarded before restart. */
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {BuildStore} from '../server/build-store';
import {WorldJournal} from '../server/journal';
import {WorldRuntime} from '../server/world-runtime';
import {compactGround,type SavedGround} from '../shared/terrain-stroke';
import {groundSamples,GRID,LAYER,packGround,SIDE,terrainQuantize} from '../shared/terrain-field';
import {solidCells,type SolidRecord} from '../shared/destruction';
import {groundTile} from '../shared/ground-regions';
import type {GroundCursor,GroundBatch} from '../server/ground-stream';
import {END_REGION,readRegionPages} from '../shared/region-pages';
import {encodeMessage,PROTOCOL_VERSION} from '../shared/network';
import {worldSpawn} from '../shared/spawn';

const tiled=process.argv.includes('--tiled');
const cells=Number(process.argv.find(a=>a.startsWith('--cells='))?.split('=')[1]??4096);
assert(Number.isInteger(cells)&&cells>=128&&cells<=65536);
const config={seed:'island-z',islandSizeMeters:4096,generatorVersion:'island-v9'} as const;
const {scene,worldKey}=new BuildStore(config);
const [px,,pz]=worldSpawn(scene);
const side=Math.ceil(Math.sqrt(cells));
const expected=new Map<string,SavedGround>();
const keys=new Set<string>(),tiles=new Set<string>();
const rounded=(n:number)=>Math.round(n*10)/10;
const dir=mkdtempSync(join(tmpdir(),'island-settlement-'));
const journal=new WorldJournal(dir,worldKey);
const info:Record<string,number>={cells};
const record=(i:number)=>{
  const x=Math.floor(px)+i%side-Math.floor(side/2);
  const z=Math.floor(pz)-5-Math.floor(i/side);
  const h=scene.terrain(x+.5,z+.5).height;
  const r=scene.terrainRecord([x,Math.floor(h-.11),z]);
  const v=groundSamples(r.source,r.volume).slice();
  // Varied 42 to 59 cm scoops on the real island field. Stay inside the
  // shared border to generate a deterministic number of distinct cells.
  const radius=.21+i%18*.005;
  for(let y=1;y<GRID;y++)for(let j=3;j<=13;j++)for(let k=3;k<=13;k++){
    const index=y*SIDE+j*LAYER+k;
    const d=Math.hypot(j/GRID-.5,k/GRID-.5,y/GRID+r.prop.y-h);
    v[index]=Math.max(v[index],terrainQuantize(radius-d));
  }
  r.volume.soil=packGround(r.source,v);r.revision=1;
  for(const key of solidCells(r))keys.add(key);
  tiles.add(groundTile(x,z));
  expected.set(r.id,compactGround([r]).ground[0]);
  return r;
};
const commit=(solids:SolidRecord[],revision:number)=>journal.append({kind:'edit',
  patch:{revision,solids,removedBuilds:[],leveling:[],openings:[]}});
let runtime:WorldRuntime|undefined,open=false;
try{
  await journal.loadWorld();open=true;
  const seeded=performance.now();
  for(let start=0;start<cells;start+=64){
    await commit(Array.from({length:Math.min(64,cells-start)},(_,i)=>record(start+i)),start+1);
  }
  info.seedMs=rounded(performance.now()-seeded);
  const saving=performance.now(),latencies:number[]=[];
  let done=false;
  const checkpoint=journal.checkpoint([]).finally(()=>{done=true;});
  let n=0;
  while(!done&&n<256){
    const changed=record(cells-1);
    changed.revision=2+n;
    expected.set(changed.id,compactGround([changed]).ground[0]);
    const t=performance.now();
    await commit([changed],cells+(++n));
    latencies.push(performance.now()-t);
    await delay(4);
  }
  await checkpoint;
  info.checkpointMs=rounded(performance.now()-saving);
  info.concurrentEdits=n;
  info.saveP95Ms=rounded(latencies.sort((a,b)=>a-b)[Math.floor(n*.95)]);
  const head=JSON.parse(readFileSync(join(dir,worldKey+'.world-head.json'),'utf8'));
  info.pages=head.pages;
  info.checkpointKB=Math.round(statSync(join(dir,worldKey+'.world-'+head.generation+'.snapshot')).size/1024);
  await journal.close();open=false;
  rmSync(join(dir,'cells'),{recursive:true,force:true});
  const first=performance.now();
  runtime=new WorldRuntime(config,dir,()=>{});
  await runtime.initialize();
  info.restartMs=rounded(performance.now()-first);
  const joined=performance.now();
  await runtime.join('test',{identity:'returning-player-001',nickname:'Digger',version:PROTOCOL_VERSION,compact:true});
  info.joinMs=rounded(performance.now()-joined);
  const loading=performance.now();
  const fields=tiled?[...tiles]:undefined;
  runtime.subscribe('test',[...keys],1,fields);
  const result=await runtime.baseline('test',[...keys],1);
  info.bytes=encodeMessage(result).length;
  info.resident=runtime.builds.scene.edits.size;
  info.colliders=[...runtime.builds.scene.edits.values()].filter(r=>!!runtime!.edits.collision(r.id)).length;
  let verificationMs=0;
  const verify=(ground:SavedGround[])=>{
    const start=performance.now();
    for(const c of ground){
      const id='terrain:'+c.slice(0,3).join(':');
      assert.deepEqual(c,expected.get(id));
      expected.delete(id);
    }
    verificationMs+=performance.now()-start;
  };
  const attached=(result.edits as {ground:SavedGround[]}).ground;
  if(fields){
    assert.equal(attached.length,0);
    info.buildBytes=info.bytes;
    info.tiles=fields.length;info.groundPages=0;info.biggestPage=0;
    let cursor:GroundCursor|undefined;
    info.batches=0;
    async function* receive(){
      do{
        const batch:GroundBatch=await runtime!.fieldPages('test',fields!,1,cursor);
        info.batches++;
        yield* batch.pages;
        cursor=batch.next;
      }while(cursor);
    }
    const pages=receive();
    const stream=new ReadableStream<Uint8Array>({async pull(controller){
      const {done,value}=await pages.next();
      if(done){
        controller.enqueue(END_REGION);info.bytes+=4;controller.close();
      }else{
        controller.enqueue(value);info.bytes+=value.length;
        info.groundPages++;
        info.biggestPage=Math.max(info.biggestPage,value.length);
      }
    }});
    for await(const page of readRegionPages(stream))verify(page);
    assert(info.biggestPage<=192*1024+16);
  }else verify(attached);
  info.baselineMs=rounded(performance.now()-loading-verificationMs);
  info.verifyMs=rounded(verificationMs);
  assert.equal(expected.size,0);
  assert(info.pages>1&&info.concurrentEdits>0);
  console.table(info);
}finally{
  if(open)await journal.close();
  if(runtime)await runtime.close();
  rmSync(dir,{recursive:true,force:true});
}
