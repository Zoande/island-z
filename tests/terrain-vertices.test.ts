import {it,expect} from 'vitest';
import {terrainVertices,terrainLayout} from '../client/terrain-vertices';
import {generateChunk} from '../shared/mesh';
import {WorldGenerator} from '../shared/world';

it('packs eight surface layers and signed normals without moving a single land or skirt vertex',()=>{
  const world=new WorldGenerator({seed:'island-z',islandSizeMeters:4096,generatorVersion:'island-v9'});
  const data=generateChunk(world,{key:'terrain',x:320,z:1408,level:0});
  const all=new Float32Array(data.vertices.length+32);
  all.set(data.vertices);
  all.set([-.00001,-503.25,1.875,-1,0,1,1,1,.125,.125,.125,.125,.125,.125,.125,.125],data.vertices.length);
  all.set([128.75,16.125,-33,0,1,0,0,0,0,0,0,0,0,0,0,1],data.vertices.length+16);
  const packed=terrainVertices(all),bytes=new Uint8Array(packed.buffer),shorts=new Int16Array(packed.buffer);
  expect(packed.byteLength).toBe(all.length/16*terrainLayout.arrayStride);
  let normalError=0,layerError=0;
  for(let i=0,j=0;i<all.length;i+=16,j+=7){
    for(let k=0;k<3;k++){
      if(all[i+k]!==packed[j+k])throw Error('Vertex position drifted');
      normalError=Math.max(normalError,Math.abs(all[i+3+k]-shorts[j*2+6+k]/32767));
    }
    let sum=0;
    for(let k=0;k<8;k++){
      const n=bytes[j*4+20+k];sum+=n;
      layerError=Math.max(layerError,Math.abs(n/255-all[i+8+k]));
    }
    if(sum!==255)throw Error('Blend weights lost normalization');
  }
  expect(normalError).toBeLessThan(1/32767);
  expect(layerError).toBeLessThanOrEqual(1/255);
});
