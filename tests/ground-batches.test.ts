import {describe,it,expect,vi,afterEach} from 'vitest';
import {GroundBatches,combineGround} from '../client/ground-batches';
import {terrainRecord} from '../shared/terrain-volume';
import type {VolumeMesh} from '../shared/volume';

function cell(x:number,z:number){
  return terrainRecord([x,-1,z],()=>({height:-.5,normal:[0,1,0]}),()=>[0,1,0,0,0,0,0,0]);
}
function triangle():VolumeMesh{
  const vertices=new Float32Array(48);
  vertices.set([.125,.5,.75,0,1,0,.25,.25,0,.8,.2]);
  vertices.set([.5,.5,.25],16);vertices.set([.25,.25,.375],32);
  return {vertices,indices:new Uint32Array([0,2,1]),material:'terrain'};
}

describe('excavated terrain draw batches',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it('moves vertices to block space without disturbing strata, source buffers or indices',()=>{
    const a=triangle(),b=triangle(),start=Array.from(b.vertices);
    const origin=-49999992;
    const merged=combineGround([
      {record:cell(origin,0),geometry:[a]},
      {record:cell(origin+3,1),geometry:[b]},
    ],[origin,-4,0])!;
    expect([...merged.indices]).toEqual([0,2,1,3,5,4]);
    expect([...merged.vertices.slice(48,51)]).toEqual([3.125,3.5,1.75]);
    expect([...merged.vertices.slice(51,64)]).toEqual(start.slice(3,16));
    expect([...b.vertices]).toEqual(start);
    expect(combineGround([{record:cell(0,0),geometry:[]}],[0,0,0])).toBeUndefined();
  });

  it('draws a four metre tile once, clips empty cells, reuses neighbours and releases every buffer once',()=>{
    vi.stubGlobal('GPUBufferUsage',{VERTEX:1,COPY_DST:2});
    const pool:{size:number;destroy:ReturnType<typeof vi.fn>}[]=[];
    const createBuffer=({size}:{size:number})=>{
      const buffer={size,destroy:vi.fn()};pool.push(buffer);return buffer as unknown as GPUBuffer;
    };
    const device={createBuffer,queue:{writeBuffer:vi.fn()}} as unknown as GPUDevice;
    const upload=vi.fn(({vertices,indices,material}:VolumeMesh)=>({
      vertex:createBuffer({size:vertices.byteLength}),index:createBuffer({size:indices.byteLength}),
      indexFormat:'uint32' as const,count:indices.length,material,
    }));
    const batches=new GroundBatches();
    const update=(x=0)=>batches.prepare(device,[x,1,0],1024,upload);
    for(let x=-4;x<4;x++)for(let z=0;z<4;z++)batches.set(cell(x,z),[triangle()]);
    batches.set(cell(4,0),[]);
    update();expect(batches.draws).toHaveLength(2);expect(batches.visible).toHaveLength(33);
    expect(batches.draws[0].mesh.count).toBe(48);
    const original=batches.draws[0].mesh;
    update(1);expect(upload).toHaveBeenCalledTimes(2);
    batches.set(cell(0,1),[]);update();
    expect(batches.draws[1].mesh.count).toBe(45);
    expect(batches.draws[0].mesh).toBe(original);expect(upload).toHaveBeenCalledTimes(3);
    update(225);
    expect(batches.visible).toHaveLength(0);expect(batches.gpuBytes).toBe(0);
    update(0);expect(batches.visible).toHaveLength(33);expect(batches.draws).toHaveLength(2);
    expect(batches.remove(cell(-1,1).id)).toBe(true);
    update(0);expect(batches.visible).toHaveLength(32);
    batches.dispose();batches.dispose();
    for(const b of pool)expect(b.destroy).toHaveBeenCalledOnce();
  });
});
