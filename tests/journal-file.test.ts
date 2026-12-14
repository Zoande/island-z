import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtempSync,readFileSync,rmSync,truncateSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {WorldCommit} from '../server/journal';
import {JournalFiles,frame} from '../server/journal-file';

const key='harbour';
let dir:string,head:string,files:JournalFiles;
const log=(n:number)=>join(dir,key+'.world-'+n+'.bin');
const snap=(n:number)=>join(dir,key+'.world-'+n+'.snapshot');
const entry=(n:number):WorldCommit=>({kind:'support',completeSupport:'change-'+n});
beforeEach(()=>{
  dir=mkdtempSync(join(tmpdir(),'paged-save-'));
  head=join(dir,key+'.world-head.json');
  files=new JournalFiles(dir,key);
});
afterEach(()=>{files.close();rmSync(dir,{recursive:true,force:true});});
function restart(){
  files.close();files=new JournalFiles(dir,key);
  const loaded:WorldCommit[]=[];
  files.load(c=>loaded.push(c));
  return loaded;
}

it('keeps edits acknowledged between pages, before cutover, and after cutover exactly once',async()=>{
  files.load(()=>{});
  files.append(entry(1));
  files.append(entry(2));
  function* pages(){
    yield [entry(1)];
    files.append(entry(4));
    yield [entry(2)];
  }
  const saving=files.checkpoint(pages());
  files.append(entry(3));
  await saving;
  files.append(entry(5));
  expect(JSON.parse(readFileSync(head,'utf8'))).toMatchObject({schema:2,pages:2,cursor:2});
  expect(restart()).toEqual([1,2,3,4,5].map(entry));
  files.append(entry(6));
  expect(restart()).toEqual([1,2,3,4,5,6].map(entry));
});

it('can read a single-frame save from the previous release then migrate it on checkpoint',async()=>{
  writeFileSync(head,JSON.stringify({worldKey:key,schema:1,generation:4,cursor:123}));
  writeFileSync(snap(4),frame({commits:[entry(1)]}));
  writeFileSync(log(4),frame({worldKey:key,schema:1,cursor:124,commit:entry(2)}));
  const loaded=restart();
  expect(loaded).toEqual([entry(1),entry(2)]);
  await files.checkpoint(loaded.map(c=>[c]));
  expect(restart()).toEqual(loaded);
  expect(JSON.parse(readFileSync(head,'utf8'))).toMatchObject({schema:2,generation:5,cursor:124});
});

it('keeps the previous generation authoritative after a failed checkpoint',async()=>{
  files.load(()=>{});
  files.append(entry(1));
  await files.checkpoint([[entry(1)]]);
  function* broken(){
    yield [entry(1)];
    throw Error('Read interrupted');
  }
  const saving=files.checkpoint(broken());
  files.append(entry(2));
  await expect(saving).rejects.toThrow('Read interrupted');
  files.append(entry(3));
  expect(restart()).toEqual([1,2,3].map(entry));
});

it.each(['truncated','missing','reordered','corrupted'])('rejects a %s checkpoint without trimming it',async mode=>{
  files.load(()=>{});
  await files.checkpoint([[entry(1)],[entry(2)]]);
  const path=snap(1),bytes=readFileSync(path),split=36+bytes.readUInt32LE(0);
  if(mode==='truncated')truncateSync(path,bytes.length-1);
  if(mode==='missing')truncateSync(path,split);
  if(mode==='reordered')writeFileSync(path,Buffer.concat([bytes.subarray(split),bytes.subarray(0,split)]));
  if(mode==='corrupted'){bytes[split+37]^=4;writeFileSync(path,bytes);}
  const before=readFileSync(path);
  expect(restart).toThrow(/checkpoint|checksum/);
  expect(readFileSync(path).equals(before)).toBe(true);
});
