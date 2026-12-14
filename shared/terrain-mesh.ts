import {COUNT,GRID,SIDE,LAYER,groundSamples} from './terrain-field';
import type {SolidSource,VolumeMesh,VolumeState} from './volume';

// Six tetrahedra around the (1,0,0) to (0,1,1) diagonal. Each face has
// the same subdivision in both cells, including at negative coordinates.
const tetrahedra:number[][]=[];
for(const a of [-1,SIDE,LAYER])for(const b of [-1,SIDE,LAYER])if(a!==b)
  tetrahedra.push([1,1+a,1+a+b,SIDE+LAYER]);
const cases=Array.from({length:16},(_,mask)=>{
  const inside=[0,1,2,3].filter(i=>mask&(1<<i)),outside=[0,1,2,3].filter(i=>!(mask&(1<<i)));
  if(!inside.length||!outside.length)return [];
  if(inside.length===1)return outside.flatMap(i=>[inside[0],i]);
  if(outside.length===1)return inside.flatMap(i=>[i,outside[0]]);
  const [a,b]=inside,[c,d]=outside;
  return [a,c,b,c,b,d,a,d];
});

// From the lower linear index each tetrahedron edge has one of seven
// offsets. The eighth slot welds edges whose surface lies on the node itself.
// A cell has at most 8 * 17³ slots, so a one-based index fits in 16 bits.
const edgeSlot=new Uint8Array(LAYER+SIDE+1);
[1,SIDE-1,SIDE,LAYER-1,LAYER,LAYER+SIDE-1,LAYER+SIDE].forEach((delta,i)=>edgeSlot[delta]=i+1);
const localX=Uint8Array.from({length:COUNT},(_,i)=>i%SIDE);
const localY=Uint8Array.from({length:COUNT},(_,i)=>Math.floor(i/SIDE)%SIDE);
const localZ=Uint8Array.from({length:COUNT},(_,i)=>Math.floor(i/LAYER));
const offsets=[0,1,SIDE,SIDE+1,LAYER,LAYER+1,LAYER+SIDE,LAYER+SIDE+1];

// Inside/outside at the eight corners determines the topology and winding.
// Compile the six tetrahedra together so each crossing is evaluated just once.
// Sampling edge midpoints here suffices: the winding of a tetrahedral section
// cannot reverse as a crossing slides along its edge.
const patterns=Array.from({length:256},(_,mask)=>{
  const pairs:number[]=[],triangles:number[]=[],cache=new Map<number,number>();
  const midpoint=(n:number,coord:Uint8Array)=>coord[pairs[n*3]]+coord[pairs[n*3+1]];
  function edge(i:number,j:number){
    const key=Math.min(i,j)*8+edgeSlot[Math.abs(i-j)];
    const known=cache.get(key);
    if(known!==undefined)return known;
    const slot=pairs.length/3;
    pairs.push(i,j,key);cache.set(key,slot);
    return slot;
  }
  function triangle(a:number,b:number,c:number){
    const i=pairs[a*3],j=pairs[a*3+1];
    const [dx,dy,dz]=[localX,localY,localZ].map(coord=>coord[j]-coord[i]);
    const [u,v,w]=[localX,localY,localZ].map(coord=>midpoint(b,coord)-midpoint(a,coord));
    const [x,y,z]=[localX,localY,localZ].map(coord=>midpoint(c,coord)-midpoint(a,coord));
    if((v*z-w*y)*dx+(w*x-u*z)*dy+(u*y-v*x)*dz>0)triangles.push(a,b,c);
    else triangles.push(a,c,b);
  }
  for(const tet of tetrahedra){
    const inside=tet.reduce((m,v,i)=>m|(((mask>>offsets.indexOf(v))&1)<<i),0);
    const shape=cases[inside].map(index=>tet[index]);
    if(!shape.length)continue;
    const a=edge(shape[0],shape[1]),b=edge(shape[2],shape[3]),c=edge(shape[4],shape[5]);
    triangle(a,b,c);
    if(shape.length===8)triangle(a,c,edge(shape[6],shape[7]));
  }
  return {pairs,triangles};
});
// Twelve cube edges, six face diagonals, one body diagonal.
const ids=new Uint16Array(19);
const edges=new Uint16Array(COUNT*8);
// Synchronous scratch space is local to this worker. Only exact-sized copies
// of the emitted buffers leave the function (often by transferable message).
let vertices=new Float32Array(2048*16),indices=new Uint32Array(4096*3);

/** Extract the exact zero set used for capsule floor selection and aiming.
 * Sharing vertices by lattice edge avoids duplicate material and normal work.
 * The output already ends at the cell planes, so no triangle clipping pass. */
export function groundMesh(source:SolidSource,state:VolumeState):VolumeMesh[] {
  const values=groundSamples(source,state);
  let length=0,corners=0;
  edges.fill(0);
  const gradient=(index:number,p:number,s:number)=>p===0?2*(values[index+s]-values[index]):
    p===GRID?2*(values[index]-values[index-s]):values[index+s]-values[index-s];
  const vertex=(i:number,j:number,key:number)=>{
    const a=values[i],b=values[j];
    if(b===0)key=j*8;
    const old=edges[key];
    if(old)return old-1;
    const t=a/(a-b),id=length/16;
    edges[key]=id+1;
    const x=localX[i],y=localY[i],z=localZ[i],u=localX[j],v=localY[j],w=localZ[j];
    const px=(x+t*(u-x))/GRID,py=(y+t*(v-y))/GRID,pz=(z+t*(w-z))/GRID;
    let nx=gradient(i,x,1)*(1-t)+gradient(j,u,1)*t;
    let ny=gradient(i,y,SIDE)*(1-t)+gradient(j,v,SIDE)*t;
    let nz=gradient(i,z,LAYER)*(1-t)+gradient(j,w,LAYER)*t;
    if(nx===0&&ny===0&&nz===0){nx=u-x;ny=v-y;nz=w-z;}
    const norm=1/Math.sqrt(nx*nx+ny*ny+nz*nz);
    if(length===vertices.length){
      const grown=new Float32Array(vertices.length*2);
      grown.set(vertices);vertices=grown;
    }
    vertices[length]=px;vertices[length+1]=py;vertices[length+2]=pz;
    vertices[length+3]=nx*norm;vertices[length+4]=ny*norm;vertices[length+5]=nz*norm;
    vertices[length+6]=px;vertices[length+7]=pz;
    // The last eight values are initially zero, filled by shadeTerrainMeshes.
    length+=16;
    return id;
  };
  for(let z=0;z<GRID;z++)for(let y=0;y<GRID;y++)for(let x=0;x<GRID;x++){
    const o=x+y*SIDE+z*LAYER;
    const mask=+(values[o]<0)+2*(+(values[o+1]<0))+4*(+(values[o+SIDE]<0))+8*(+(values[o+SIDE+1]<0))+
      16*(+(values[o+LAYER]<0))+32*(+(values[o+LAYER+1]<0))+64*(+(values[o+LAYER+SIDE]<0))+128*(+(values[o+LAYER+SIDE+1]<0));
    if(mask===0||mask===255)continue;
    const {pairs,triangles}=patterns[mask];
    for(let n=0;n<pairs.length;n+=3)ids[n/3]=vertex(o+pairs[n],o+pairs[n+1],o*8+pairs[n+2]);
    if(corners+triangles.length>indices.length){
      const grown=new Uint32Array(indices.length*2);
      grown.set(indices);indices=grown;
    }
    for(let n=0;n<triangles.length;n+=3){
      const i=ids[triangles[n]],j=ids[triangles[n+1]],k=ids[triangles[n+2]];
      if(i===j||j===k||k===i)continue;
      indices[corners++]=i;indices[corners++]=j;indices[corners++]=k;
    }
  }
  return corners?[{vertices:vertices.slice(0,length),indices:indices.slice(0,corners),material:'terrain'}]:[];
}
