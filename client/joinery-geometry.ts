import {quat} from 'gl-matrix';
import {partsFor,type Part} from '../shared/joinery';
import type {GeometryData} from './geometry';
import type {Point3} from '../shared/rocks';
import {turned,poseGeometry} from './craft-geometry';

/** Six broad faces, twelve planed edges and eight cut corners. UVs follow
 * the longest dimension of each timber with a different grain offset per cut. */
export function dressedBoard(part:Part,seed=0):GeometryData {
  const {size,center,material}=part;
  const half=size.map(s=>s*.5),bevel=Math.min(part.bevel??.008,...size.map(s=>s*.24));
  const inside=half.map(v=>v-bevel),vertices:number[]=[],indices:number[]=[];
  const sides=[-1,1];
  function face(normal:Point3,points:Point3[]){
    const [a,b,c]=points,ab=b.map((v,k)=>v-a[k]),ac=c.map((v,k)=>v-a[k]);
    const d=(ab[1]*ac[2]-ab[2]*ac[1])*normal[0]+(ab[2]*ac[0]-ab[0]*ac[2])*normal[1]+(ab[0]*ac[1]-ab[1]*ac[0])*normal[2];
    if(d<0)points.reverse();
    const length=Math.hypot(...normal);
    const [axis]=[0,1,2].sort((a,b)=>Math.abs(normal[b])-Math.abs(normal[a]));
    const [u,v]=[0,1,2].filter(k=>k!==axis).sort((a,b)=>size[a]-size[b]);
    const first=vertices.length/16;
    for(const p of points)vertices.push(p[0]+center[0],p[1]+center[1],p[2]+center[2],
      normal[0]/length,normal[1]/length,normal[2]/length,
      p[u]*1.3+seed*.347,p[v]*.74+seed*.681,0,0,0,0,0,0,0,0);
    for(let i=2;i<points.length;i++)indices.push(first,first+i-1,first+i);
  }
  for(let k=0;k<3;k++){
    const u=(k+1)%3,v=(k+2)%3;
    for(const sign of sides){
      const n:Point3=[0,0,0];n[k]=sign;
      face(n,[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>{
        const p:Point3=[0,0,0];
        p[k]=half[k]*sign;p[u]=inside[u]*x;p[v]=inside[v]*y;
        return p;
      }));
      for(const other of sides){
        const edge:Point3=[0,0,0];edge[u]=sign;edge[v]=other;
        face(edge,[[-1,0],[1,0],[1,1],[-1,1]].map(([t,end])=>{
          const p:Point3=[0,0,0];p[k]=inside[k]*t;
          p[u]=(end?half[u]:inside[u])*sign;p[v]=(end?inside[v]:half[v])*other;return p;
        }));
      }
    }
  }
  for(const x of sides)for(const y of sides)for(const z of sides){
    const n:Point3=[x,y,z];
    face(n,[0,1,2].map(k=>n.map((s,i)=>s*(k===i?half[i]:inside[i])) as Point3));
  }
  return {material,vertices:new Float32Array(vertices),indices:new Uint32Array(indices)};
}

export function partGeometry(part:Part,seed:number){
  const {axis,size,center,material}=part;
  if(axis!==undefined){
    const h=size[axis]/2,r=size[(axis+1)%3]/2,lip=Math.min(h*.4,r*.22);
    const rotation=quat.create();
    if(axis===0)quat.rotateZ(rotation,rotation,-Math.PI/2);
    if(axis===2)quat.rotateX(rotation,rotation,Math.PI/2);
    const pin=turned(material,[[-h,r*.78],[-h+lip,r],[h-lip,r],[h,r*.78]],r>.04?12:8);
    return poseGeometry(pin,center,rotation);
  }
  if(part.soft){
    const [x,y,z]=size.map(v=>v/2);
    const cloth=turned(material,[[-y,x*.78,z*.78],[-y*.92,x*.92,z*.92],[-y*.56,x*.992,z*.992],
      [0,x,z],[y*.6,x*.988,z*.988],[y*.91,x*.91,z*.91],[y,x*.75,z*.75]],24,.29);
    const v=cloth.vertices;
    for(let i=0;i<v.length;i+=16){
      // A subtle channel down the middle and a stitched, slightly compressed edge.
      const px=v[i]/x,pz=v[i+2]/z;
      if(v[i+1]>0)v[i+1]-=.12*y*Math.exp(-12*px*px)*(1-Math.min(1,pz*pz));
      if(Math.abs(v[i+4])>.5){v[i+6]=v[i]*2;v[i+7]=v[i+2]*2;}
    }
    return poseGeometry(cloth,center,quat.create());
  }
  if(part.incline){
    const q=quat.create(),{axis,angle}=part.incline;
    if(axis===0)quat.rotateX(q,q,angle);else quat.rotateZ(q,q,angle);
    return poseGeometry(dressedBoard({...part,center:[0,0,0]},seed),center,q);
  }
  return dressedBoard(part,seed);
}

export function kitGeometry(id:string){
  const parts=partsFor(id);
  if(!parts)throw Error('Missing kit geometry '+id);
  return parts.map(partGeometry);
}
