import {primitiveBounds,primitiveDistance,type SolidPrimitive,type SolidSource} from './volume';
import type {Point3} from './rocks';

/** A sorted list of disjoint and non-adjacent material runs along X.
 * Keep a one-row gap between z layers so +1 can never wrap at the edge. */
export interface SolidRuns {
  rows:Int32Array; // triples of (row, first inclusive, last inclusive)
  minY:number;
  minZ:number;
  pitch:number;
}

const cache=new Map<string,SolidRuns>();
let cachedBytes=0;


function scan(shape:SolidPrimitive,step:number,collision:boolean,put:(y:number,z:number,lo:number,hi:number)=>void){
  const threshold=collision?.00005:.00105,offset=collision?.5:0;
  const inside=(d:number)=>Math.round(d/.0001)<(collision?0:-10);
  const [a,b]=primitiveBounds(shape),start=a.map(v=>Math.floor(v/step)),end=b.map(v=>Math.ceil(v/step));
  const p:Point3=[0,0,0];
  if(shape.type==='box'){
    const lo=a.map(v=>Math.floor((v+threshold)/step-offset)+1),hi=b.map(v=>Math.ceil((v-threshold)/step-offset)-1);
    if(hi[0]>=lo[0])for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++)put(y,z,lo[0],hi[0]);
    return;
  }
  for(let z=start[2];z<=end[2];z++)for(let y=start[1];y<=end[1];y++){
    p[1]=(y+offset)*step;p[2]=(z+offset)*step;
    if(shape.type==='planes'){
      // A convex boulder can be clipped against its planes once per row.
      let lo=(start[0]+offset-1)*step,hi=(end[0]+offset+1)*step;
      for(const [nx,ny,nz,w] of shape.planes){
        const d=w-threshold-ny*p[1]-nz*p[2];
        if(nx>0)hi=Math.min(hi,d/nx);
        else if(nx<0)lo=Math.max(lo,d/nx);
        else if(d<=0){hi=-Infinity;break;}
        if(hi<=lo)break;
      }
      if(hi<=lo)continue;
      // Degenerate hull triangles can leave the true convex envelope a
      // fraction outside its point bounds. Preserve the edge samples and
      // use the ordinary quantizer for exact half-step ties.
      let left=Math.max(start[0],Math.floor(lo/step-offset)),right=Math.min(end[0],Math.ceil(hi/step-offset));
      for(;left<=right;left++){p[0]=(left+offset)*step;if(inside(primitiveDistance(p,shape)))break;}
      for(;right>=left;right--){p[0]=(right+offset)*step;if(inside(primitiveDistance(p,shape)))break;}
      if(left<=right)put(y,z,left,right);
      continue;
    }
    let from=Infinity;
    if(shape.type==='capsule'){
      const u=shape.b[0]-shape.a[0],v=shape.b[1]-shape.a[1],w=shape.b[2]-shape.a[2];
      const dy=p[1]-shape.a[1],dz=p[2]-shape.a[2],q=v*v+w*w;
      const t=Math.max(0,Math.min(1,(dy*v+dz*w)/Math.max(q,1e-12)));
      const r=Math.max(shape.r0,shape.r1);
      if((dy-v*t)**2+(dz-w*t)**2>=r*r)continue;
      const dr=shape.r1-shape.r0,len2=Math.max(1e-12,u*u+q),yz=dy*v+dz*w;
      for(let x=start[0];x<=end[0];x++){
        const dx=(x+offset)*step-shape.a[0],f=Math.max(0,Math.min(1,(dx*u+yz)/len2));
        const radius=shape.r0+dr*f-threshold;
        const hit=radius>0&&(dx-u*f)**2+(dy-v*f)**2+(dz-w*f)**2<radius*radius;
        if(hit){if(from===Infinity)from=x;}
        else if(from!==Infinity){put(y,z,from,x-1);from=Infinity;}
      }
    }else{
      for(let x=start[0];x<=end[0];x++){
        p[0]=(x+offset)*step;
        if(inside(primitiveDistance(p,shape))){if(from===Infinity)from=x;}
        else if(from!==Infinity){put(y,z,from,x-1);from=Infinity;}
      }
    }
    if(from!==Infinity)put(y,z,from,end[0]);
  }
}

/** Structured clones lose object identity on the way to a worker. Share
 * immutable source runs between instances of the same model or building kit. */
export function solidRuns(source:SolidSource,step:number,collision=false):SolidRuns{
  const key=step+':'+collision+':'+JSON.stringify(source),previous=cache.get(key);
  if(previous){cache.delete(key);cache.set(key,previous);return previous;}
  const offset=collision?.5:0;
  const minY=Math.floor(source.bounds[0][1]/step-offset),minZ=Math.floor(source.bounds[0][2]/step-offset);
  const pitch=Math.ceil(source.bounds[1][1]/step)-minY+2;
  const rows=new Map<number,number[]>();
  const put=(y:number,z:number,lo:number,hi:number)=>{
    const id=(z-minZ)*pitch+y-minY,row=rows.get(id);
    if(!row){rows.set(id,[lo,hi]);return;}
    let i=0;
    while(i<row.length&&lo>row[i+1]+1)i+=2;
    let j=i;
    while(j<row.length&&hi>=row[j]-1){
      lo=Math.min(lo,row[j]);hi=Math.max(hi,row[j+1]);j+=2;
    }
    row.splice(i,j-i,lo,hi);
  };
  for(const s of source.primitives)scan(s,step,collision,put);
  const ids=[...rows.keys()].sort((a,b)=>a-b);
  const sorted=new Int32Array(ids.reduce((n,id)=>n+rows.get(id)!.length/2*3,0));
  let i=0;
  for(const id of ids){
    const row=rows.get(id)!;
    for(let j=0;j<row.length;j+=2){
      sorted[i++]=id;sorted[i++]=row[j];sorted[i++]=row[j+1];
    }
  }
  const value={minY,minZ,pitch,rows:sorted};
  cache.set(key,value);cachedBytes+=sorted.byteLength;
  while(cache.size>32||cachedBytes>16*1024*1024){
    const oldest=cache.keys().next().value!;
    cachedBytes-=cache.get(oldest)!.rows.byteLength;cache.delete(oldest);
  }
  return value;
}
