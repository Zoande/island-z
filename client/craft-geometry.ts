import {quat,vec3} from 'gl-matrix';
import type {GeometryData} from './geometry';
import type {Point3} from '../shared/rocks';

/** A continuous profile with optional offset rings. Distances are in metres.
 * The duplicated UV seam keeps grain and wrapped cord continuous. */
export type Ring=[height:number,width:number,depth?:number,x?:number,z?:number];
export function turned(material:string,rings:Ring[],sides=12,roundness=1):GeometryData {
  const vertices:number[]=[],indices:number[]=[],stride=sides+1;
  const power=(v:number)=>Math.sign(v)*Math.pow(Math.abs(v),roundness);
  const position=(row:number,t:number):Point3=>{
    const [y,rx,rz=rx,x=0,z=0]=rings[row];
    return [x+power(Math.cos(t))*rx,y,z+power(Math.sin(t))*rz];
  };
  for(let i=0;i<rings.length;i++)for(let j=0;j<=sides;j++){
    const t=j*2*Math.PI/sides,p=position(i,t);
    const dy=vec3.subtract(vec3.create(),position(Math.min(i+1,rings.length-1),t),position(Math.max(i-1,0),t));
    const du=vec3.subtract(vec3.create(),position(i,t+.05),position(i,t-.05));
    const n=vec3.cross(vec3.create(),dy,du);vec3.normalize(n,n);
    vertices.push(...p,n[0],n[1],n[2],j/sides,p[1]*2,0,0,0,0,0,0,0,0);
    if(i>0&&j<sides){
      const a=i*stride+j;
      indices.push(a-stride,a,a+1,a-stride,a+1,a+1-stride);
    }
  }
  for(const row of [0,rings.length-1]){
    const first=vertices.length/16;
    for(let j=0;j<sides;j++){
      const p=position(row,j*Math.PI*2/sides);
      vertices.push(...p,0,row?1:-1,0,p[0]*2,p[2]*2,0,0,0,0,0,0,0,0);
      if(j>=2)indices.push(first,first+j-(row?0:1),first+j-(row?1:0));
    }
  }
  return {material,vertices:new Float32Array(vertices),indices:new Uint32Array(indices)};
}

export function poseGeometry(geometry:GeometryData,offset:Point3,rotation:quat,scale=1):GeometryData{
  const a=geometry.vertices,v=vec3.create();
  for(let i=0;i<a.length;i+=16){
    for(const k of [0,3]){
      vec3.set(v,a[i+k],a[i+1+k],a[i+2+k]);vec3.transformQuat(v,v,rotation);
      for(let j=0;j<3;j++)a[i+j+k]=k===0?offset[j]+v[j]*scale:v[j];
    }
  }
  return geometry;
}

export function spindle(material:string,a:Point3,b:Point3,r0:number,r1=r0,sides=10,oval=1){
  const axis=vec3.subtract(vec3.create(),b,a),length=vec3.length(axis);
  if(length<1e-6)throw Error('Zero-length model part');
  vec3.normalize(axis,axis);
  const lip=Math.min(length*.24,Math.min(r0,r1)*.25);
  const g=turned(material,[[0,r0*.85,r0*.85*oval],[lip,r0,r0*oval],[length-lip,r1,r1*oval],[length,r1*.85,r1*.85*oval]],sides);
  return poseGeometry(g,a,quat.rotationTo(quat.create(),[0,1,0],axis));
}

/** A timber or plate aligned to the line from a to b. */
export function rail(material:string,a:Point3,b:Point3,width:number,depth=width){
  const axis=vec3.subtract(vec3.create(),b,a),length=vec3.length(axis),lip=Math.min(.008,length*.16);
  vec3.normalize(axis,axis);
  const x=width/2,z=depth/2;
  const g=turned(material,[[0,x*.92,z*.92],[lip,x,z],[length-lip,x,z],[length,x*.92,z*.92]],12,.22);
  return poseGeometry(g,a,quat.rotationTo(quat.create(),[0,1,0],axis));
}
