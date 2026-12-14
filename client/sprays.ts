import {vec3} from 'gl-matrix';
import type {GeometryData} from './geometry';
import type {Point3} from '../shared/rocks';

/** Each triangle knows which limb it grows from. A split can hand off both
 * halves of an entire leaf spray without searching the skeleton or tearing it. */
export const sprayOwners=new WeakMap<GeometryData,Point3[]>();

export class Sprays {
  private positions:number[]=[];
  private triangles:number[]=[];
  private anchors:Point3[]=[];
  constructor(readonly material:string){}
  add(root:Point3,tip:Point3,width:number,roll:number,anchor?:Point3,bend=0){
    const direction=vec3.subtract(vec3.create(),tip,root);vec3.normalize(direction,direction);
    const right=vec3.fromValues(-direction[2],0,direction[0]);
    if(vec3.squaredLength(right)<.001)vec3.set(right,1,0,0);
    vec3.normalize(right,right);
    const across=vec3.cross(vec3.create(),right,direction);
    vec3.scale(right,right,Math.cos(roll));vec3.scaleAndAdd(right,right,across,Math.sin(roll));
    const n=vec3.cross(vec3.create(),right,direction);
    const rowCount=bend===0?1:2;
    for(let i=0;i<=rowCount;i++){
      const t=i/rowCount,gap=bend*t*(1-t)*4,yaw=(t-.5)*bend,offset=this.positions.length/16;
      for(const sign of [-1,1]){
        const norm=vec3.scaleAndAdd(vec3.create(),n,right,sign*.29);
        vec3.scaleAndAdd(norm,norm,direction,yaw);
        vec3.normalize(norm,norm);
        for(let k=0;k<3;k++)this.positions.push(root[k]+(tip[k]-root[k])*t+width*.5*sign*right[k]+gap*n[k]);
        this.positions.push(norm[0],norm[1],norm[2],sign*.5+.5,1-t,0,0,0,0,0,0,0,0);
      }
      if(i){
        this.triangles.push(offset-2,offset-1,offset,offset,offset-1,offset+1);
        if(anchor)this.anchors.push(anchor,anchor);
      }
    }
  }
  mesh():GeometryData{
    const geometry={material:this.material,vertices:new Float32Array(this.positions),indices:new Uint32Array(this.triangles)};
    if(this.anchors.length)sprayOwners.set(geometry,this.anchors);
    return geometry;
  }
}
