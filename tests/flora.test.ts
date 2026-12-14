import {describe,it,expect} from 'vitest';
import {groundCover,understorey,coverVariant,shrubVariant} from '../shared/flora';
import {playerCollider} from '../shared/object-colliders';
import {coverGeometry,shrubGeometry} from '../client/understorey';
import {WorldGenerator} from '../shared/world';
import {generateChunk,VERTEX_FLOATS} from '../shared/mesh';
import {hash} from '../shared/noise';
import {readFileSync} from 'node:fs';

describe('coastal and woodland plants',()=>{
  it('uses 32 independent layers and bounds its near and far geometry budgets',()=>{
    const pixels=readFileSync('public/textures/understorey.png');
    expect(pixels.readUInt32BE(16)).toBe(320*8);
    expect(pixels.readUInt32BE(20)).toBe(320*4);
    expect(new Set([...groundCover,...understorey].map(p=>p.layer)).size).toBe(32);
    for(const [plants,geometry,levels,limits] of [[groundCover,coverGeometry,3,[40,12,6]],[understorey,shrubGeometry,2,[106,14]]]as const){
      plants.forEach((plant,i)=>{
        const heights=[];
        for(let l=0;l<levels;l++){
          const m=geometry(i,l);
          expect(m.vertices.every(Number.isFinite)).toBe(true);
          expect(m.indices.every(k=>k>=0&&k<m.vertices.length/VERTEX_FLOATS)).toBe(true);
          expect(m.indices.length).toBeLessThanOrEqual(limits[l]*3);
          heights.push(Math.max(...m.vertices.filter((v,j)=>j%VERTEX_FLOATS===1)));
        }
        expect(Math.max(...heights)-Math.min(...heights)).toBeLessThan(plant.height*.35);
      });
    }
  });
  it('returns the identical ground cover with and without a precomputed tile',()=>{
    const w=new WorldGenerator({seed:'island-z',islandSizeMeters:4096});
    for(const [x,z] of [[320,1408],[-448,-704]]){
      const tile=generateChunk(w,{key:'test',x,z,level:0});
      expect(tile.props).toEqual(w.props(x,z,64,true));
    }
  });
  it('can select every plant in native habitat and keeps colliders finite',()=>{
    const w=new WorldGenerator({seed:'island-z',islandSizeMeters:30720});
    const grasses=new Set<number>(),shrubs=new Set<number>();
    for(let i=0;i<8000;i++){
      const x=26000*(hash(i,1,1)-.5),z=26000*(hash(i,2,1)-.5);
      const s=w.sample(x,z),inland=w.coastDistance(x,z);
      if(inland<0||s.normal[1]<.81)continue;
      grasses.add(coverVariant(x,z,w.seed,w.config.islandSizeMeters,s,hash(i,3,1)));
      shrubs.add(shrubVariant(x,z,w.seed,w.config.islandSizeMeters,s,inland,hash(i,4,1)));
    }
    expect(grasses.size).toBe(groundCover.length);
    expect(shrubs.size).toBe(understorey.length);
    for(const variant of shrubs){
      const p=playerCollider({kind:'bush',x:0,y:0,z:0,scale:1,rotation:0,variant});
      expect(p?.kind).toBe('bush');
      expect(p!.radius).toBeGreaterThan(0);
      expect(p!.top).toBeGreaterThan(0);
    }
  },15000);
});
