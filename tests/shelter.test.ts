import {BuildScene} from '../shared/build-scene';
import type {WorldGenerator} from '../shared/world';
import {describe,expect,it} from 'vitest';
import {listenerCover,skyColumn,COVER_HEIGHT,COVER_RADIUS} from '../client/shelter';
import {sphereInFrustum} from '../client/culling';

function projected(eye:number[],point:number[]){
  const {matrix:m}=skyColumn(eye);
  const [x,y,z]=point.map((v,k)=>v-eye[k]);
  return [x*m[0]+m[12],z*m[9]+m[13],y*m[6]+m[14]];
}
describe('cached vertical exposure',()=>{
  it('rechecks ambient sound when a roof is added or removed above a stationary player',()=>{
    const world={config:{seed:'shelter',islandSizeMeters:1024},height:()=>0,props:()=>[],surfaceWater:()=>null};
    const scene=new BuildScene(world as unknown as WorldGenerator);
    const eye=[0,1.8,0],sample=listenerCover(scene,()=>eye);
    expect(sample()).toBe(0);
    scene.add({id:'ceiling',definitionId:'floor-wood',position:[0,3,0],rotation:0,normal:[0,1,0],
      support:{kind:'terrain'},variant:0});
    expect(sample()).toBe(1);
    eye[0]=4;expect(sample()).toBe(0);
    eye[0]=0;expect(sample()).toBe(1);
    scene.remove('ceiling');
    expect(sample()).toBe(0);
  });
  it('keeps roof samples fixed while walking, including far from the origin',()=>{
    for(const x of [-20000000,0,32000000]){
      const a=[x-3.891,2.1,47.733],b=[x+3.999,7.7,48.33],p=[x+.21,7.21,48-.727];
      expect(skyColumn(a).key).toBe(skyColumn(b).key);
      const expected=[.21/COVER_RADIUS,.727/COVER_RADIUS,.5-7.21/COVER_HEIGHT];
      for(const eye of [a,b])projected(eye,p).forEach((v,i)=>expect(v).toBeCloseTo(expected[i],6));
      expect(skyColumn([x+4.1,2.1,47.733]).key).not.toBe(skyColumn(a).key);
    }
  });
  it('sees a roof above a floor and ignores geometry outside the column',()=>{
    const eye=[2,2,2],{planes}=skyColumn(eye);
    expect(projected(eye,[2,6,2])[2]).toBeLessThan(projected(eye,[2,0,2])[2]);
    expect(sphereInFrustum(planes,0,3,-4,.4)).toBe(true);
    expect(sphereInFrustum(planes,COVER_RADIUS,3,2,1)).toBe(false);
    expect(sphereInFrustum(planes,0,COVER_HEIGHT,2,1)).toBe(false);
  });
});
