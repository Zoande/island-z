import {describe,it,expect} from 'vitest';
import {excavate,groundDelta,replayGround,terrainStroke} from '../shared/terrain-stroke';
import {terrainMeshes,terrainId,terrainRecord} from '../shared/terrain-volume';
import {COUNT,GRID,LAYER,SIDE,groundSamples,groundSample,groundBase,packGround} from '../shared/terrain-field';
import {actionBrush,type SolidRecord} from '../shared/destruction';
import {encodeMessage,decodeMessage} from '../shared/network';
import {collisionBoxes} from '../shared/volume-collision';
import {groundBrush} from '../shared/tools';
import {primitiveDistance,SparseVolume,VOXEL_SIZE} from '../shared/volume';
import type {Point3} from '../shared/rocks';

function ground(records:SolidRecord[]=[],height=(x:number,z:number)=>.7) {
  const versions=new Map(records.map(r=>[r.id,r]));
  return (p:Point3)=>versions.get(terrainId(p))??terrainRecord(p,(x,z)=>({height:height(x,z),normal:[0,1,0]}),()=>[0,1,0,0,0,0,0,0]);
}
function dig(point:Point3) {
  return terrainStroke(actionBrush(ground()(point),point,[0,-1,0],false,78),point);
}
describe('compact world-space ground field',()=>{
  it('round trips empty, sparse, and contiguous sample runs',()=>{
    const r=ground()([0,0,0]),values=groundBase(r.source).slice();
    for(const n of [0,7,37,COUNT]){
      for(let i=0;i<n;i++)values[(i*131)%COUNT]=i;
      const soil=packGround(r.source,values);
      expect(soil.byteLength).toBeLessThanOrEqual(COUNT*2+4);
      expect(groundSamples(r.source,{version:1,bricks:{},soil:soil.slice()})).toEqual(values);
    }
  });
  it('updates both sides of negative coordinate seams identically',()=>{
    const {records,removed}=excavate(dig([-1,.7,-1]),ground());
    expect(removed).toBeGreaterThan(0);
    expect(records.length).toBe(4);
    const lookup=ground(records);
    const a=lookup([-2,0,-1]),b=lookup([-1,0,-1]);
    const l=groundSamples(a.source,a.volume),r=groundSamples(b.source,b.volume);
    for(let i=0;i<SIDE;i++)for(let j=0;j<SIDE;j++)expect(l[GRID+i*SIDE+j*LAYER]).toBe(r[i*SIDE+j*LAYER]);
    expect(groundSample(r,[0,.3,0])).toBeCloseTo(0,3);
  });
  it('uses the same zero crossings for meshes and aiming on a sloped bank',()=>{
    const {records}=excavate(dig([.9,.7,.5]),ground([],(x,z)=>.62+x*.07+z*.04));
    let vertices=0,maxError=0;
    for(const r of records){
      const v=new SparseVolume(r.source,r.volume,true);
      for(const m of terrainMeshes(r.source,r.volume)){
        for(let i=0;i<m.vertices.length;i+=16){
          const p=m.vertices.slice(i,i+3);
          maxError=Math.max(maxError,Math.abs(v.distance([p[0],p[1],p[2]])));
          vertices++;
        }
        expect(m.vertices.every(Number.isFinite)).toBe(true);
        expect(m.indices.every(i=>i<m.vertices.length/16)).toBe(true);
      }
    }
    expect(vertices).toBeGreaterThan(100);
    expect(maxError).toBeLessThan(.0001);
  });
  it('replays a compact edit atomically, tolerating a partial newer baseline',()=>{
    const stroke=dig([-.05,.7,-.1]),{records}=excavate(stroke,ground());
    const encoded=encodeMessage(groundDelta(stroke,records));
    expect(encoded.length).toBeLessThan(512);
    const delta=decodeMessage(encoded);
    expect(replayGround(delta,ground())).toEqual(records);
    expect(replayGround(delta,ground([records[0]]))).toEqual(records.slice(1));
    expect(replayGround(delta,ground(records))).toEqual([]);
    const next=dig([-.05,.3,-.1]),second=excavate(next,ground(records));
    expect(replayGround(groundDelta(next,second.records),ground())).toBeNull();
    delta.cells[5]^=1;
    expect(replayGround(delta,ground())).toBeNull();
  });
  it('fills only removed material, respects the original surface and preserves prior revisions',()=>{
    const stroke=dig([.5,.7,.5]),first=excavate(stroke,ground());
    const fill=excavate({...stroke,fill:true},ground(first.records));
    expect(fill.added).toBeGreaterThan(0);
    const a=first.records[0],b=fill.records[0];
    expect(new SparseVolume(a.source,a.volume).distance([.5,.5,.5])).toBeGreaterThan(.1);
    expect(new SparseVolume(b.source,b.volume).distance([.5,.5,.5])).toBeLessThan(-.1);
    expect(new SparseVolume(b.source,b.volume).distance([.5,.8,.5])).toBeGreaterThan(0);
  });
  it('retains the old excavation on first edit of a legacy cell',()=>{
    const r=ground()([0,0,0]),old=new SparseVolume(r.source);
    old.edit({...dig([.18,.7,.18]).brush,radius:.12});
    const {records}=excavate(dig([.65,.7,.65]),ground([{...r,volume:old.state,revision:1}]));
    const edited=records.find(c=>c.id===r.id)!;
    expect(edited.revision).toBe(2);
    expect(new SparseVolume(edited.source,edited.volume).distance([.18,.5,.18])).toBeGreaterThan(.05);
  });
});


describe('ground collision cooking',()=>{
  it('preserves the complete 10 cm occupancy grid for slopes, cuts and negative cells',()=>{
    for(const tool of ['hands','pickaxe','shovel'] as const){
      const center:Point3=[-.05,.65,.95];
      const field=ground([], (x,z)=>.65+(x-center[0])*.25-(z-center[2])*.3);
      const brush=groundBrush(tool,center,[0,-.8,-.6],12,[0,0,0]);
      const {records}=excavate({brush},field);
      expect(records.length).toBeGreaterThan(1);
      for(const {source,volume} of records){
        const boxes=collisionBoxes(source,volume,.1);
        const scalar=new SparseVolume(source,volume);
        const expected=new Uint8Array(1000),cooked=new Uint8Array(1000);
        for(let z=0;z<10;z++)for(let y=0;y<10;y++)for(let x=0;x<10;x++){
          const p:Point3=[(x+.5)*.1,(y+.5)*.1,(z+.5)*.1];
          const q=p.map(v=>Math.round(v/VOXEL_SIZE)) as Point3;
          const i=z*100+y*10+x;
          expected[i]=+(primitiveDistance(p,source.primitives[0])<=0&&scalar.sample(...q)<0);
          for(const b of boxes){
            if(p.every((v,k)=>Math.abs(v-b.center[k])<b.half[k]))cooked[i]++;
          }
        }
        expect(cooked).toEqual(expected);
      }
    }
  });
});

describe('reusable terrain mesh storage',()=>{
  it('grows for a dense lattice and remains independent when the previous buffers are transferred',()=>{
    const source=ground()([0,0,0]).source;
    const values=Int16Array.from({length:COUNT},(_,i)=>i%2===0?-10:10);
    const state={version:1 as const,bricks:{},soil:packGround(source,values)};
    const [mesh]=terrainMeshes(source,state);
    const n=mesh.vertices.length/16;
    expect(n).toBeGreaterThan(2048);
    expect(mesh.indices.length).toBeGreaterThan(4096*3);
    expect(mesh.indices.every(i=>i<n)).toBe(true);
    const copy=structuredClone(mesh,{transfer:[mesh.indices.buffer,mesh.vertices.buffer]});
    const [next]=terrainMeshes(source,state);
    expect(mesh.indices.byteLength).toBe(0);
    expect(copy.indices.every((v,i)=>v===next.indices[i])).toBe(true);
    expect(copy.vertices.every((v,i)=>v===next.vertices[i])).toBe(true);
    next.vertices[0]+=10;
    expect(copy.vertices[0]).not.toBe(next.vertices[0]);
  });
});
