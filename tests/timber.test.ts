import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {solidSource,emptyVolume,SparseVolume} from '../shared/volume';
import {collisionBoxes} from '../shared/volume-collision';
import {stemFrame,isTimber} from '../shared/timber';

describe('hybrid timber collision',()=>{
  it('only replaces cut sections with compound boxes and preserves a severed gap',()=>{
    const source=solidSource([{type:'capsule',a:[0,0,0],b:[0,10,0],r0:.25,r1:.25,material:'oak-bark'}]);
    expect(isTimber(source)).toBe(true);
    const volume=new SparseVolume(source);
    expect(collisionBoxes(source,volume.state)).toHaveLength(1);
    volume.edit({axis:[0,1,0],center:[0,1,0],box:[.33,.13,.33],seed:0,radius:0,depth:0});
    const boxes=collisionBoxes(source,volume.state);
    expect(boxes.some(b=>b.round)).toBe(true);
    expect(boxes.some(b=>!b.round)).toBe(true);
    expect(boxes.every(b=>Math.abs(b.center[1]-1)>b.half[1])).toBe(true);
    const crown=collisionBoxes(source,{...volume.state,clips:[{normal:[0,-1,0],offset:-1}]});
    expect(crown.every(b=>b.center[1]-b.half[1]>1)).toBe(true);
  });
  it('orients trunk sections along the branch, including reverse and horizontal axes',()=>{
    for(const b of [[3,-1,2],[0,-3,0],[1,0,0]] as [number,number,number][]){
      const shape=stemFrame({type:'capsule',a:[0,0,0],b,r0:.24,r1:.12,material:'oak-bark'});
      for(const [i,v]of shape.point(shape.length).entries())expect(v).toBeCloseTo(b[i],5);
      expect(Math.hypot(...shape.rotation)).toBeCloseTo(1,5);
    }
  });
  it('keeps the largest intact oak to a small set of analytic proxies',()=>{
    const asset=JSON.parse(readFileSync('public/models/oak-3-solid.json','utf8')),source=solidSource(asset.primitives);
    const boxes=collisionBoxes(source,emptyVolume());
    expect(boxes.length).toBeLessThan(150);
    expect(boxes.every(b=>b.round&&b.half.every(n=>n>0))).toBe(true);
  });
});
