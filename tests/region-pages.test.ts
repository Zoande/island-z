import {it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import type {AddressInfo} from 'node:net';
import {WebSocket} from 'ws';
import {createWorldServer} from '../server/app';
import {WorldJournal} from '../server/journal';
import {BuildStore} from '../server/build-store';
import {decodeMessage,encodeMessage,PROTOCOL_VERSION} from '../shared/network';
import {END_REGION,groundPages,readRegionPages} from '../shared/region-pages';
import type {SavedGround} from '../shared/terrain-stroke';

async function collect(bytes:Uint8Array){
  const pages=[];
  let i=0;
  const stream=new ReadableStream<Uint8Array>({
    pull(controller){
      const size=i%7+1;
      if(i>=bytes.length){controller.close();return;}
      controller.enqueue(bytes.subarray(i,i+size));i+=size;
    }
  });
  for await(const page of readRegionPages(stream))pages.push(page);
  return pages;
}

it('decodes arbitrary chunk boundaries, signed positions, and interrupted or oversized pages',async()=>{
  const cells:SavedGround[]=Array.from({length:197},(_,i)=>[-23,13,-i-1,i+5,new Int16Array([0,2,-77,300])]);
  const bytes=Buffer.concat([...groundPages(cells),END_REGION]);
  const pages=await collect(bytes);
  expect(pages).toHaveLength(3);
  expect(pages.flat()).toEqual(cells);
  await expect(collect(bytes.subarray(0,-4))).rejects.toThrow('Incomplete');
  await expect(collect(bytes.subarray(0,200))).rejects.toThrow('Incomplete');
  await expect(collect(new Uint8Array([0xff,0xff,0xff,0xff]))).rejects.toThrow('too large');
  await expect(collect(new Uint8Array(8))).rejects.toThrow('suffix');
});

it('streams compressed terrain over HTTP while keeping pre-upgrade clients on their existing snapshots',async()=>{
  const config={seed:'stilt-settlement',islandSizeMeters:1024};
  const store=new BuildStore(config);
  const dir=mkdtempSync(join(tmpdir(),'ground-pages-'));
  const journal=new WorldJournal(dir,store.worldKey);
  const server=createWorldServer(config,{saveDirectory:dir});
  let socket:WebSocket|undefined;
  try{
    await journal.loadWorld();
    const solids=Array.from({length:210},(_,i)=>{
      const r=store.scene.terrainRecord([8+i%16,0,8+Math.floor(i/16)]);
      r.volume.soil=new Int16Array([0,1,i-180]);r.revision=1;
      return r;
    });
    const far=store.scene.terrainRecord([416,0,10]);
    far.volume.soil=new Int16Array([0,1,38]);far.revision=2;
    await journal.append({kind:'edit',patch:{revision:7,solids:[...solids,far],leveling:[],removedBuilds:[],openings:[]}});
    await journal.close();
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const host='127.0.0.1:'+(server.address() as AddressInfo).port;
    socket=new WebSocket('ws://'+host+'/api/events');
    const events:any[]=[];
    socket.on('message',d=>events.push(decodeMessage(new Uint8Array(d as Buffer))));
    const wait=async(type:string)=>{
      for(let i=0;i<2000;i++){
        const index=events.findIndex(m=>m.type===type);
        if(index!==-1)return events.splice(index,1)[0];
        await delay(10);
      }
      throw Error('Timed out waiting for '+type);
    };
    const {connection}=await wait('hello');
    socket.send(encodeMessage({type:'join',version:PROTOCOL_VERSION,compact:true,identity:'stream-returning-0001',nickname:'Digger'}));
    expect((await wait('welcome')).fields).toBe(1);
    const params=new URLSearchParams({session:connection,generation:'1',cells:'0:0'});
    const buildings=async()=>{
      const res=await fetch('http://'+host+'/api/builds?'+params);
      expect(res.ok).toBe(true);
      return decodeMessage(new Uint8Array(await res.arrayBuffer()));
    };
    socket.send(encodeMessage({type:'subscribe',cells:['0:0'],generation:1}));
    await wait('subscribed');
    expect((await buildings()).edits.ground).toHaveLength(211);
    params.set('generation','2');
    socket.send(encodeMessage({type:'subscribe',cells:['0:0'],fields:['0:0'],generation:2}));
    await wait('subscribed');
    expect((await buildings()).edits.ground).toHaveLength(0);
    params.set('tiles','0:0');
    const res=await fetch('http://'+host+'/api/ground?'+params,{headers:{'accept-encoding':'gzip'}});
    expect(res.headers.get('content-encoding')).toBe('gzip');
    const pages=[];
    for await(const page of readRegionPages(res.body!))pages.push(page);
    expect(pages).toHaveLength(3);
    expect(pages.flat()).toEqual(solids.map(r=>[r.prop.x,0,r.prop.z,1,r.volume.soil]));
  }finally{
    socket?.terminate();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await journal.close();
    rmSync(dir,{recursive:true,force:true});
  }
},45000);
