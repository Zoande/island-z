import {describe,it,expect} from 'vitest';
import {vec3} from 'gl-matrix';
import {sunCascade} from '../client/sun-cascade';
import {sphereInFrustum} from '../client/culling';
import {qualities} from '../client/quality';

describe('stable sun cascades',()=>{
  for(const [name,q] of Object.entries(qualities))it('locks '+name+' shadow texels on a full-size island',()=>{
    const size=q.detailShadowSize,radius=q.detailShadowRadius,sun:[number,number,number]=[.45,.8,.24];
    const sample=(x:number)=>{
      const camera=[15424+x,152,-14522+x],s=sunCascade(camera,sun,radius,size);
      expect(s.texel).toBeLessThan(.025);
      expect(sphereInFrustum(s.planes,0,0,0,1)).toBe(true);
      const p=vec3.transformMat4(vec3.create(),[-x,0,-x],s.matrix);
      return [p[0]*size/2,p[1]*size/2];
    };
    const anchor=sample(0);
    for(const delta of [.002,.21,1,4,8]){
      const moved=sample(delta);
      for(let axis=0;axis<2;axis++){
        const d=moved[axis]-anchor[axis];
        expect(d).toBeCloseTo(Math.round(d),3);
      }
    }
  });
  it('handles the sun at the zenith',()=>{
    expect(Array.from(sunCascade([0,2,0],[0,1,0],18,1536).matrix).every(Number.isFinite)).toBe(true);
  });
});
