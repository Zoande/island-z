import {it,expect} from 'vitest';
import {boxSource,inclinePoint} from '../shared/inclined-box';
import {partGeometry} from '../client/joinery-geometry';
import {primitiveDistance,primitiveBounds} from '../shared/volume';
import {wallRay} from '../shared/wall-collision';
import type {Point3} from '../shared/rocks';

it.each([0,2]as const)('uses the same planes for bevelled rafters, ray tests and cutting on axis %i',axis=>{
  for(const angle of [-.68,.64]){
    const center:Point3=[1,.37,-.5],size:Point3=[1.55,.14,2.1],incline={axis,angle};
    const part={center,size,incline,material:'wall-wood'},primitive=boxSource(part);
    const {vertices:v}=partGeometry(part,0),[lo,hi]=primitiveBounds(primitive);
    for(let i=0;i<v.length;i+=16){
      const p:Point3=[v[i],v[i+1],v[i+2]];
      expect(primitiveDistance(p,primitive)).toBeCloseTo(0,5);
      p.forEach((value,k)=>expect(value>=lo[k]-.00001&&value<=hi[k]+.00001).toBe(true));
    }
    const normal=inclinePoint([0,1,0],incline),along=(t:number)=>center.map((v,k)=>v+normal[k]*t)as Point3;
    expect(primitiveDistance(along(.07),primitive)).toBeCloseTo(0,6);
    expect(primitiveDistance(along(.27),primitive)).toBeCloseTo(.2,6);
    const t=wallRay({kind:'wall',bottom:-1,top:2,radius:2,x:1,z:-.5,wall:{yaw:0,halfDepth:2,halfWidth:1},
      floorPlane:{normal,xAxis:inclinePoint([1,0,0],incline),zAxis:inclinePoint([0,0,1],incline),
        halfWidth:.775,halfDepth:1.05,thickness:.14,point:along(.07)}},along(1.07),normal.map(v=>-v)as Point3,2);
    expect(t).toBeCloseTo(1,6);
  }
});
