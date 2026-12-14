import {groundTile} from '../shared/ground-regions';
import type {SavedGround} from '../shared/terrain-stroke';
import {parentPort,workerData} from 'node:worker_threads';
import {mkdirSync,openSync,closeSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {solidCells,type SolidRecord,type WorldAction,type WorldPatch} from '../shared/destruction';
import {buildCell,type BuildObject} from '../shared/object-registry';
import type {InventoryState} from '../shared/inventory';
import type {WorldCommit} from './journal';
import {frame,JournalFiles,readArchivedRecord,writeAll} from './journal-file';

const {directory,worldKey}=workerData;
const cache=join(directory,'cells');
mkdirSync(cache,{recursive:true});
const journal=new JournalFiles(directory,worldKey);
interface Entry {file:string;keys:string[];revision:number;active:boolean;tile?:string}
const cellIndex=new Map<string,Set<string>>(),fieldIndex=new Map<string,Set<string>>();
const objects=new Map<string,BuildObject>();
const solids=new Map<string,Entry>();
const players=new Map<string,NonNullable<WorldCommit['players']>[number]>();
const inventories=new Map<string,InventoryState>();
const leveling=new Map<string,BuildObject>();
const openings=new Map<string,WorldPatch['openings'][number]>();
const receipts=new Map<string,WorldCommit>();
const support=new Map<string,WorldAction>();
let revision=0,islandEpoch:number|undefined;

function project(commit:WorldCommit){
  if(Number.isFinite(commit.islandEpoch))islandEpoch=commit.islandEpoch;
  if(commit.object)objects.set(commit.object.id,commit.object);
  for(const object of commit.patch?.objects??[])objects.set(object.id,object);
  if(commit.inventory)inventories.set(commit.inventory.id,commit.inventory.state);
  for(const p of commit.players??[])players.set(p.id,p);
  if(commit.analysis)support.set(commit.analysis.targetId,commit.analysis);
  if(commit.completeSupport)support.delete(commit.completeSupport);
  if(commit.requestId&&commit.result){
    receipts.set(commit.requestId,{kind:'support',requestId:commit.requestId,
      fingerprint:commit.receiptFingerprint??commit.fingerprint,result:commit.result});
    while(receipts.size>512)receipts.delete(receipts.keys().next().value!);
  }
  if(commit.patch){
    const patch=commit.patch;
    revision=Math.max(revision,patch.revision);
    for(const id of patch.removedBuilds)objects.delete(id);
    for(const id of patch.removedLeveling??[])leveling.delete(id);
    for(const o of patch.leveling)leveling.set(o.id,o);
    for(const o of patch.openings)openings.set(o.id,o);
    for(const r of patch.solids)archive(r,patch.revision);
  }
  for(const m of commit.motion??[]){
    const entry=solids.get(m.id);
    if(!entry)continue;
    const r=readArchived(entry.file);
    if(r.revision===m.revision)archive({...r,pose:m.pose,fall:m.fall},entry.revision);
  }
}

// The fsynced log is the only authority. Cell files are derived scratch
// data rebuilt by boot. Keep a bounded set of recent 1 m cells in memory.
const hotGround=new Map<string,SolidRecord>();
let pendingSnapshot:Map<string,SolidRecord|undefined>|undefined;
function readArchived(file:string):SolidRecord{
  return hotGround.get(file)??readArchivedRecord(file);
}
function writeArchived(file:string,r:SolidRecord){
  const f=openSync(file+'.tmp','w');
  try{writeAll(f,frame(r));}finally{closeSync(f);}
  renameSync(file+'.tmp',file);
}
function archive(r:SolidRecord,worldRevision:number){
  const old=solids.get(r.id);
  const file=old?.file??join(cache,worldKey+'-'+createHash('sha256').update(r.id).digest('hex').slice(0,32)+'.bin');
  // A concurrent edit can only change a pending page by replacing its
  // archived record. Preserve the first old version until that page is read.
  if(pendingSnapshot?.has(file)&&!pendingSnapshot.get(file))pendingSnapshot.set(file,readArchived(file));
  hotGround.delete(file);
  if(r.prop.kind==='terrain'&&r.volume.soil){
    hotGround.set(file,r);
    if(hotGround.size>2048){
      const [old,record]=hotGround.entries().next().value!;
      writeArchived(old,record);
      hotGround.delete(old);
    }
  }else writeArchived(file,r);
  for(const key of old?.keys??[]){
    const ids=cellIndex.get(key);
    ids?.delete(r.id);
    if(!ids?.size)cellIndex.delete(key);
  }
  const keys=solidCells(r);
  for(const key of keys){
    let ids=cellIndex.get(key);
    if(!ids){ids=new Set();cellIndex.set(key,ids);}
    ids.add(r.id);
  }
  const tile=!r.removed&&r.prop.kind==='terrain'&&r.volume.soil?groundTile(r.prop.x,r.prop.z):undefined;
  if(tile!==old?.tile){
    if(old?.tile){
      const ids=fieldIndex.get(old.tile);
      ids?.delete(r.id);
      if(!ids?.size)fieldIndex.delete(old.tile);
    }
    if(tile){
      let ids=fieldIndex.get(tile);
      if(!ids){ids=new Set();fieldIndex.set(tile,ids);}
      ids.add(r.id);
    }
  }
  solids.set(r.id,{file,keys,revision:worldRevision,active:!!r.fall&&!r.fall.settled&&!r.removed,tile});
}
function readCells(keys:string[],maxRevision:number,mode:'all'|'objects'|'terrain'){
  const index=mode==='terrain'?fieldIndex:cellIndex;
  const ids=new Set(keys.flatMap(key=>[...index.get(key)??[]]));
  const result:SolidRecord[]=[];
  for(const id of ids){
    const e=solids.get(id)!;
    if(e.revision<=maxRevision&&(mode!=='objects'||!e.tile))result.push(readArchived(e.file));
  }
  return result;
}
function readFields(keys:string[],maxRevision:number){
  const result:SavedGround[]=[];
  for(const key of new Set(keys))for(const id of fieldIndex.get(key)??[]){
    const e=solids.get(id)!;
    if(e.revision>maxRevision)continue;
    const {prop,volume,revision}=readArchived(e.file);
    result.push([prop.x,prop.y,prop.z,revision,volume.soil!]);
  }
  return result;
}

function metadata():WorldCommit[]{
  const commits:WorldCommit[]=[];
  for(const object of objects.values())commits.push({kind:'build',object});
  commits.push({kind:'players',islandEpoch,players:[...players.values()]});
  for(const [id,state] of inventories)commits.push({kind:'inventory',inventory:{id,state}});
  commits.push(...receipts.values());
  for(const analysis of support.values())commits.push({kind:'support',analysis});
  return commits;
}
function edits(records:SolidRecord[],at=revision,grades:BuildObject[]=[],holes:WorldPatch['openings']=[]):WorldCommit{
  return {kind:'edit',patch:{revision:at,solids:records,removedBuilds:records.filter(r=>r.removed).map(r=>r.id),
    leveling:grades,openings:holes}};
}

let projected=false;
function boot(){
  journal.load(project);
  projected=true;
  const keys=new Set<string>();
  for(const p of players.values()){
    const [x,,z]=p.state.feet;
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)keys.add(buildCell(x+dx*512,z+dz*512));
  }
  // Resume unfinished support jobs even if the last player left that cell.
  const initial=[...solids].filter(([id,e])=>support.has(id)||e.active||!e.tile&&e.keys.some(k=>keys.has(k)))
    .map(([,e])=>readArchived(e.file));
  return [...metadata(),edits(initial,revision,[...leveling.values()],[...openings.values()])];
}

function* pages(fallback:WorldCommit[]):Generator<WorldCommit[]>{
  if(!projected&&fallback.length){
    for(let i=0;i<fallback.length;i+=64)yield fallback.slice(i,i+64);
    return;
  }
  // Freeze map membership at the checkpoint cursor. Values are replaced,
  // never mutated. Copy individual voxel records only on concurrent writes.
  const at=revision,grades=[...leveling.values()],holes=[...openings.values()],commits=metadata();
  const reading=pendingSnapshot=new Map<string,SolidRecord|undefined>();
  for(const {file} of solids.values())reading.set(file,undefined);
  for(let i=0;i<commits.length;i+=64)yield commits.slice(i,i+64);
  for(let i=0;i<Math.max(1,grades.length,holes.length);i+=128)yield [edits([],at,grades.slice(i,i+128),holes.slice(i,i+128))];
  let batch:SolidRecord[]=[],bytes=0,start=performance.now();
  for(const [file,saved] of reading){
    const r=saved??readArchived(file);
    reading.delete(file);
    batch.push(r);
    bytes+=(r.volume.soil?.byteLength??0)+Object.keys(r.volume.bricks).length*1024+r.source.primitives.length*200;
    if(batch.length>=64||bytes>=512*1024||performance.now()-start>4){
      yield [edits(batch,at)];
      batch=[];bytes=0;start=performance.now();
    }
  }
  if(batch.length)yield [edits(batch,at)];
}
let busy:Promise<void>|undefined;
async function save(fallback:WorldCommit[]){
  while(busy)await busy;
  busy=journal.checkpoint(pages(fallback));
  try{await busy;}finally{pendingSnapshot=undefined;busy=undefined;}
}
let failed:string|undefined;
parentPort!.on('message',async m=>{
  try{
    if(failed)throw new Error(failed);
    let value;
    switch(m.type){
      case 'load':{
        const records:WorldCommit[]=[];
        journal.load(commit=>records.push(commit));
        value=records;
        break;
      }
      case 'loadWorld':value=boot();break;
      case 'cells':value=readCells(m.value.keys,m.value.revision,m.value.mode);break;
      case 'fields':value=readFields(m.value.keys,m.value.revision);break;
      case 'append':{
        journal.append(m.value);
        try{project(m.value);}catch(error){
          failed='Committed journal projection failed. Restart to recover.';
          throw new Error(failed,{cause:error});
        }
        break;
      }
      case 'checkpoint':await save(m.value);break;
      case 'flush':while(busy)await busy;journal.flush();break;
      default:throw new Error('Unknown journal command');
    }
    parentPort!.postMessage({id:m.id,value});
  }catch(error){parentPort!.postMessage({id:m.id,error:error instanceof Error?error.message:String(error)});}
});
