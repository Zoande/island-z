import {createHash} from 'node:crypto';
import {closeSync,openSync,readSync,writeSync} from 'node:fs';
import {deserialize,serialize} from 'node:v8';
import type {SavedGround} from '../shared/terrain-stroke';
import type {SolidRecord} from '../shared/destruction';

interface Block {offset:number;capacity:number;size:number;digest:Buffer}
const checksum=(data:Buffer)=>createHash('sha256').update(data).digest();

/** Disposable spill space owned by one journal worker. Its index and checksums
 * are memory-only. Every boot replays the versioned journal, so the fast
 * local serializer never becomes a save format or a network format. */
export class CellCache {
  private fd?:number;
  private next=0;
  private blocks=new Map<string,Block>();
  private free=new Map<number,number[]>();
  private hot=new Map<string,SolidRecord>();
  // Keep the compact samples separately from the bulky seed-derived fields.
  // Reserve some space per record so even tiny/empty backfills are bounded.
  private samples=new Map<string,SavedGround>();
  private sampleBytes=0;
  constructor(private readonly file:string,private readonly hotLimit=2048,
    private readonly sampleBudget=64*1024*1024){}
  get fieldBytes(){return this.sampleBytes;}
  private forgetField(id:string){
    const old=this.samples.get(id);
    if(!old)return;
    this.sampleBytes-=old[4].byteLength+256;
    this.samples.delete(id);
  }
  private rememberField(id:string,record:SolidRecord){
    const {volume:{soil},prop,revision}=record;
    if(!soil||record.removed||prop.kind!=='terrain')throw Error('Missing archived field');
    const data=soil.buffer.byteLength===soil.byteLength?soil:soil.slice();
    const field:SavedGround=[prop.x,prop.y,prop.z,revision,data];
    this.samples.set(id,field);
    this.sampleBytes+=data.byteLength+256;
    while(this.sampleBytes>this.sampleBudget)this.forgetField(this.samples.keys().next().value!);
    return field;
  }
  field(id:string):SavedGround{
    const hit=this.samples.get(id);
    if(!hit)return this.rememberField(id,this.read(id));
    this.samples.delete(id);
    this.samples.set(id,hit);
    return hit;
  }
  get extent(){return this.next;}
  private release(id:string){
    const block=this.blocks.get(id);
    if(!block)return;
    const offsets=this.free.get(block.capacity)??[];
    offsets.push(block.offset);
    this.free.set(block.capacity,offsets);
    this.blocks.delete(id);
  }
  private spill(id:string,record:SolidRecord){
    const bytes=serialize(record);
    const capacity=Math.max(512,2**Math.ceil(Math.log2(bytes.length)));
    const offset=this.free.get(capacity)?.pop()??this.next;
    if(offset===this.next)this.next+=capacity;
    const fd=this.fd??=openSync(this.file,'w+');
    for(let i=0;i<bytes.length;){
      const n=writeSync(fd,bytes,i,bytes.length-i,offset+i);
      if(!n)throw Error('Incomplete cell cache write');
      i+=n;
    }
    this.blocks.set(id,{offset,capacity,size:bytes.length,digest:checksum(bytes)});
  }
  set(record:SolidRecord){
    const id=record.id;
    this.hot.delete(id);
    this.release(id);
    this.forgetField(id);
    if(record.volume.soil&&!record.removed&&record.prop.kind==='terrain')this.rememberField(id,record);
    if(record.volume.soil&&this.hotLimit>0){
      this.hot.set(id,record);
      if(this.hot.size<=this.hotLimit)return;
      const [old,entry]=this.hot.entries().next().value!;
      this.spill(old,entry);
      this.hot.delete(old);
    }else this.spill(id,record);
  }
  read(id:string):SolidRecord{
    const record=this.hot.get(id);
    if(record)return record;
    const b=this.blocks.get(id);
    if(!b||this.fd===undefined)throw Error('Missing archived record');
    const data=Buffer.allocUnsafeSlow(b.size);
    for(let i=0;i<data.length;){
      const n=readSync(this.fd,data,i,data.length-i,b.offset+i);
      if(!n)throw Error('Truncated cell cache');
      i+=n;
    }
    if(!checksum(data).equals(b.digest))throw Error('Corrupt cell cache');
    const value=deserialize(data);
    if(value.id!==id)throw Error('Incorrect archived record');
    return value;
  }
  close(){
    if(this.fd!==undefined){closeSync(this.fd);this.fd=undefined;}
    this.hot.clear();this.blocks.clear();this.free.clear();this.next=0;
    this.samples.clear();this.sampleBytes=0;
  }
}
