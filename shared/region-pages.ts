import {decodeMessage,encodeMessage} from './network';
import type {SavedGround} from './terrain-stroke';

/** The total response has no one-packet ceiling. Each record is decoded
 * once. A zero-length terminator distinguishes clean EOF from truncation. */
export const MAX_REGION_PAGE=32*1024*1024;
export const END_REGION=new Uint8Array(4);
export function regionPage(value:unknown){
  const payload=encodeMessage(value);
  if(payload.length>MAX_REGION_PAGE)throw Error('Region page too large');
  const bytes=new Uint8Array(4+payload.length);
  new DataView(bytes.buffer).setUint32(0,payload.length,true);
  bytes.set(payload,4);
  return bytes;
}
export function* groundPages(cells:SavedGround[]){
  let start=0,size=0;
  for(let i=0;i<cells.length;i++){
    // The value codec adds one array header, four numbers and the field header.
    const n=cells[i][4].byteLength+46;
    if(i>start&&(size+n>192*1024||i-start>=96)){
      yield regionPage(cells.slice(start,i));
      start=i;size=0;
    }
    size+=n;
  }
  if(start<cells.length)yield regionPage(cells.slice(start));
}

/** Read length prefixes and payloads even when split across HTTP chunks.
 * Bound allocations before reading the payload and release on cancellation. */
export async function* readRegionPages(stream:ReadableStream<Uint8Array>){
  const reader=stream.getReader();
  let buffer:Uint8Array=new Uint8Array(),offset=0,ended=false;
  async function fill(length:number){
    const out=new Uint8Array(length);
    for(let i=0;i<length;){
      if(offset===buffer.length){
        const {done,value}=await reader.read();
        if(done)throw Error('Incomplete region response');
        buffer=value;offset=0;
      }
      const n=Math.min(length-i,buffer.length-offset);
      out.set(buffer.subarray(offset,offset+n),i);
      offset+=n;i+=n;
    }
    return out;
  }
  try{
    while(true){
      const size=new DataView((await fill(4)).buffer).getUint32(0,true);
      if(!size){
        if(offset!==buffer.length||!(await reader.read()).done)throw Error('Unexpected region suffix');
        ended=true;
        return;
      }
      if(size>MAX_REGION_PAGE)throw Error('Region page too large');
      yield decodeMessage(await fill(size),MAX_REGION_PAGE);
    }
  }finally{
    if(!ended)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
