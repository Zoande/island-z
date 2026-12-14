import {describe,it,expect} from 'vitest';
import {stemSkin} from '../client/damaged-foliage';
import {timberRegions} from '../shared/timber';
import {SparseVolume,solidSource,meshVolumeRegion} from '../shared/volume';
import type {SolidRecord} from '../shared/destruction';

const source=solidSource([{type:'capsule',a:[0,0,0],b:[0,28,0],r0:.34,r1:.1,material:'oak-bark'}]);
describe('localized timber rendering',()=>{
  it('keeps distant hits in separate bounded tiles with no double-owned volume',()=>{
    const v=new SparseVolume(source);
    expect(timberRegions(source,v.state)).toHaveLength(0);
    for(const y of [.6,1,1.3,1.65,2,2.4,20])v.edit({center:[0,y,.35],axis:[0,0,-1],radius:.26,depth:.5,seed:1});
    const regions=timberRegions(source,v.state);
    for(const [i,[lo,hi]] of regions.entries()){
      expect(hi[1]<3||lo[1]>19).toBe(true);
      expect(hi.every((h,d)=>h-lo[d]<=1.20001)).toBe(true);
      for(const [a,b] of regions.slice(i+1)){
        expect(a.some((x,k)=>Math.max(x,lo[k])+1e-6>=Math.min(hi[k],b[k]))).toBe(true);
      }
    }
  });
  it('gives both sides of an impact a cut face without duplicating the trunk',()=>{
    for(const sign of [-1,1]){
      const volume={version:1 as const,bricks:{},clips:[{normal:[0,sign,0] as [number,number,number],offset:sign*6}]};
      const meshes=timberRegions(source,volume).flatMap(r=>meshVolumeRegion(source,volume,r));
      expect(meshes.some(m=>m.material==='wood-interior'&&m.indices.length)).toBe(true);
      const shell=stemSkin({source,volume} as SolidRecord);
      expect(shell).toHaveLength(1);
      const ys=shell[0].vertices.filter((_,k)=>k%16===1);
      expect(ys.every(y=>sign*(y-6)<.06)).toBe(true);
      expect(ys.some(y=>sign*(y-6)<-5)).toBe(true);
    }
  });
});
