import {describe,expect,it} from 'vitest';
import {skyColumn,COVER_HEIGHT,COVER_RADIUS} from '../client/shelter';
import {sphereInFrustum} from '../client/culling';

function projected(eye:number[],point:number[]){
  const {matrix:m}=skyColumn(eye);
  const [x,y,z]=point.map((v,k)=>v-eye[k]);
  return [x*m[0]+m[12],z*m[9]+m[13],y*m[6]+m[14]];
}
describe('cached vertical exposure',()=>{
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
