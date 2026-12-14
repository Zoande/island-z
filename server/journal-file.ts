import {createHash} from 'node:crypto';
import {closeSync,existsSync,fstatSync,fsyncSync,ftruncateSync,openSync,readFileSync,readSync,renameSync,unlinkSync,writeSync} from 'node:fs';
import {join} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {setImmediate as yieldToCommands} from 'node:timers/promises';
import {decodeMessage,encodeMessage} from '../shared/network';
import type {SolidRecord} from '../shared/destruction';
import type {WorldCommit} from './journal';

const HEADER=36,MAX_STORED=64*1024*1024,MAX_RAW=256*1024*1024;

export function frame(value:unknown){
  const raw=encodeMessage(value);
  // Never publish a transaction that our bounded decoder cannot reopen.
  if(raw.length>MAX_RAW)throw new Error('Transaction exceeds decoded persistence limit');
  const payload=gzipSync(raw,{level:3});
  if(payload.length>MAX_STORED)throw new Error('Transaction exceeds persistence limit');
  const header=Buffer.alloc(HEADER);
  header.writeUInt32LE(payload.length);
  createHash('sha256').update(payload).digest().copy(header,4);
  return Buffer.concat([header,payload]);
}

export function writeAll(file:number,bytes:Uint8Array){
  let offset=0;
  while(offset<bytes.length){
    const n=writeSync(file,bytes,offset,bytes.length-offset);
    if(!n)throw new Error('Incomplete journal write');
    offset+=n;
  }
}
function readAll(file:number,buf:Buffer,position:number){
  for(let offset=0;offset<buf.length;){
    const n=readSync(file,buf,offset,buf.length-offset,position+offset);
    if(!n)throw new Error('Incomplete journal read');
    offset+=n;
  }
}

/** Only an incomplete suffix of the live log can be discarded. A committed
 * checkpoint, a bad digest or a sequence discontinuity always fails closed. */
function readFrames(path:string,recover:boolean,accept:(value:any,digest:Buffer)=>void){
  if(!existsSync(path)){
    if(recover)return;
    throw new Error('Missing world checkpoint');
  }
  const file=openSync(path,recover?'r+':'r'),header=Buffer.allocUnsafe(HEADER);
  try{
    const size=fstatSync(file).size;
    let offset=0;
    while(size-offset>=HEADER){
      readAll(file,header,offset);
      const n=header.readUInt32LE(0);
      if(n>MAX_STORED)throw new Error('Invalid journal frame size');
      if(size-offset-HEADER<n)break;
      const payload=Buffer.allocUnsafe(n);
      readAll(file,payload,offset+HEADER);
      const digest=createHash('sha256').update(payload).digest();
      if(!digest.equals(header.subarray(4)))throw new Error('Journal checksum mismatch');
      accept(decodeMessage(gunzipSync(payload,{maxOutputLength:MAX_RAW}),MAX_RAW),digest);
      offset+=HEADER+n;
    }
    if(offset<size){
      if(!recover)throw new Error('Truncated checkpoint');
      ftruncateSync(file,offset);fsyncSync(file);
    }
  }finally{closeSync(file);}
}

export function readArchivedRecord(path:string){
  let record:SolidRecord|undefined;
  readFrames(path,false,value=>{record=value;});
  if(!record)throw new Error('Missing archived record');
  return record;
}

const validSequence=(v:number)=>Number.isSafeInteger(v)&&v>=0;
export class JournalFiles {
  private generation=0;
  private cursor=0;
  private fd?:number;
  private readonly head:string;
  constructor(private directory:string,private worldKey:string){
    this.head=join(directory,worldKey+'.world-head.json');
  }
  private path(generation:number,ext:string){return join(this.directory,this.worldKey+'.world-'+generation+'.'+ext);}
  private syncDirectory(){
    if(process.platform==='win32')return;
    const d=openSync(this.directory,'r');
    try{fsyncSync(d);}finally{closeSync(d);}
  }
  load(accept:(commit:WorldCommit)=>void){
    if(this.fd!==undefined)throw new Error('Journal already loaded');
    if(existsSync(this.head)){
      const m=JSON.parse(readFileSync(this.head,'utf8'));
      if((m.schema!==1&&m.schema!==2)||m.worldKey!==this.worldKey||!validSequence(m.generation)||!validSequence(m.cursor)){
        throw new Error('Incompatible world save');
      }
      this.generation=m.generation;this.cursor=m.cursor;
      let page=0;
      const hash=createHash('sha256');
      readFrames(this.path(this.generation,'snapshot'),false,(chunk,digest)=>{
        if(m.schema===2&&(chunk.worldKey!==this.worldKey||chunk.generation!==this.generation||
          chunk.cursor!==this.cursor||chunk.page!==page))throw new Error('Invalid checkpoint page sequence');
        if(!Array.isArray(chunk.commits))throw new Error('Invalid checkpoint contents');
        hash.update(digest);
        for(const commit of chunk.commits)accept(commit);
        page++;
      });
      if(m.schema===1?page!==1:!page||page!==m.pages||hash.digest('hex')!==m.digest)throw new Error('Incomplete world checkpoint');
      if(!existsSync(this.path(this.generation,'bin')))throw new Error('Missing world journal');
    }
    const log=this.path(this.generation,'bin');
    readFrames(log,true,r=>{
      if(r.schema!==1||r.worldKey!==this.worldKey||r.cursor!==this.cursor+1)throw new Error('Invalid world journal sequence');
      this.cursor=r.cursor;
      accept(r.commit);
    });
    this.fd=openSync(log,'a');
    this.syncDirectory();
  }
  append(commit:WorldCommit){
    const fd=this.fd;
    if(fd===undefined)throw new Error('Journal not loaded');
    const old=fstatSync(fd).size;
    try{
      writeAll(fd,frame({schema:1,worldKey:this.worldKey,cursor:this.cursor+1,commit}));
      fsyncSync(fd);
    }catch(error){ftruncateSync(fd,old);fsyncSync(fd);throw error;}
    this.cursor++;
  }
  flush(){if(this.fd!==undefined)fsyncSync(this.fd);}
  close(){if(this.fd!==undefined){closeSync(this.fd);this.fd=undefined;}}

  /** The old generation remains authoritative during the slow part. Commands
   * can still append and fsync. At cutover, copy the exact suffix written
   * since the snapshot cursor, then atomically publish the new manifest. */
  async checkpoint(pages:Iterable<WorldCommit[]>){
    if(this.fd===undefined)throw new Error('Journal not loaded');
    const generation=this.generation+1,cursor=this.cursor,worldKey=this.worldKey;
    const oldLog=this.path(this.generation,'bin'),cut=fstatSync(this.fd).size;
    const snapshot=this.path(generation,'snapshot'),temp=snapshot+'.tmp';
    const out=openSync(temp,'w'),hash=createHash('sha256');
    let page=0;
    try{
      for(const commits of pages){
        const bytes=frame({worldKey,generation,cursor,page:page++,commits});
        writeAll(out,bytes);
        hash.update(bytes.subarray(4,HEADER));
        await yieldToCommands();
      }
      if(!page)throw new Error('Empty checkpoint');
      fsyncSync(out);
    }finally{closeSync(out);}
    renameSync(temp,snapshot);
    const next=openSync(this.path(generation,'bin'),'w');
    let active=false;
    try{
      const end=fstatSync(this.fd).size;
      if(end>cut){
        const input=openSync(oldLog,'r'),buf=Buffer.allocUnsafe(Math.min(256*1024,end-cut));
        try{
          for(let offset=cut;offset<end;offset+=buf.length){
            const slice=buf.subarray(0,Math.min(end-offset,buf.length));
            readAll(input,slice,offset);writeAll(next,slice);
          }
        }finally{closeSync(input);}
      }
      fsyncSync(next);
      this.syncDirectory();
      const manifest={schema:2,worldKey,generation,cursor,pages:page,digest:hash.digest('hex')};
      const h=openSync(this.head+'.tmp','w');
      try{writeAll(h,Buffer.from(JSON.stringify(manifest)));fsyncSync(h);}finally{closeSync(h);}
      renameSync(this.head+'.tmp',this.head);
      const previous=this.fd;
      this.fd=next;this.generation=generation;active=true;
      closeSync(previous);
      this.syncDirectory();
      for(const path of [oldLog,this.path(generation-1,'snapshot')])if(existsSync(path))unlinkSync(path);
    }finally{if(!active)closeSync(next);}
  }
}
