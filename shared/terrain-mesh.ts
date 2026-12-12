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

/** Extract the exact zero set used for capsule floor selection and aiming.
 * Sharing vertices by lattice edge avoids duplicate material and normal work.
 * The output already ends at the cell planes, so no triangle clipping pass. */
export function groundMesh(source:SolidSource,state:VolumeState):VolumeMesh[] {
  const values=groundSamples(source,state),vertices:number[]=[],indices:number[]=[];
  const edges=new Map<number,number>();
  const vertex=(i:number,j:number)=>{
    const a=values[i],b=values[j],t=a/(a-b);
    const key=b===0?j:Math.min(i,j)*COUNT+Math.max(i,j)+COUNT;
    const old=edges.get(key);
    if(old!==undefined)return old;
    const id=vertices.length/16;
    edges.set(key,id);
    const x=i%SIDE,y=Math.floor(i/SIDE)%SIDE,z=Math.floor(i/LAYER);
    const u=j%SIDE,v=Math.floor(j/SIDE)%SIDE,w=Math.floor(j/LAYER);
    const px=(x+t*(u-x))/GRID,py=(y+t*(v-y))/GRID,pz=(z+t*(w-z))/GRID;
    const gradient=(index:number,p:number,s:number)=>p===0?2*(values[index+s]-values[index]):
      p===GRID?2*(values[index]-values[index-s]):values[index+s]-values[index-s];
    let nx=gradient(i,x,1)*(1-t)+gradient(j,u,1)*t;
    let ny=gradient(i,y,SIDE)*(1-t)+gradient(j,v,SIDE)*t;
    let nz=gradient(i,z,LAYER)*(1-t)+gradient(j,w,LAYER)*t;
    if(nx===0&&ny===0&&nz===0){nx=u-x;ny=v-y;nz=w-z;}
    const norm=1/Math.hypot(nx,ny,nz);
    vertices.push(px,py,pz,nx*norm,ny*norm,nz*norm,px,pz,0,0,0,0,0,0,0,0);
    return id;
  };
  function face(i:number,j:number,k:number,dx:number,dy:number,dz:number){
    if(i===j||j===k||k===i)return;
    const a=i*16,b=j*16,c=k*16;
    const ax=vertices[b]-vertices[a],ay=vertices[b+1]-vertices[a+1],az=vertices[b+2]-vertices[a+2];
    const bx=vertices[c]-vertices[a],by=vertices[c+1]-vertices[a+1],bz=vertices[c+2]-vertices[a+2];
    if((ay*bz-az*by)*dx+(az*bx-ax*bz)*dy+(ax*by-ay*bx)*dz>0)indices.push(i,j,k);
    else indices.push(i,k,j);
  }
  for(let z=0;z<GRID;z++)for(let y=0;y<GRID;y++)for(let x=0;x<GRID;x++){
    const o=x+y*SIDE+z*LAYER,s=values[o]<0;
    if((values[o+1]<0)===s&&(values[o+SIDE]<0)===s&&(values[o+SIDE+1]<0)===s&&
      (values[o+LAYER]<0)===s&&(values[o+LAYER+1]<0)===s&&(values[o+LAYER+SIDE]<0)===s&&
      (values[o+LAYER+SIDE+1]<0)===s)continue;
    for(const tet of tetrahedra){
      const shape=cases[+(values[o+tet[0]]<0)+2*(+(values[o+tet[1]]<0))+4*(+(values[o+tet[2]]<0))+8*(+(values[o+tet[3]]<0))];
      if(!shape.length)continue;
      const i=o+tet[shape[0]],j=o+tet[shape[1]];
      const dx=j%SIDE-i%SIDE,dy=Math.floor(j/SIDE)%SIDE-Math.floor(i/SIDE)%SIDE,dz=Math.floor(j/LAYER)-Math.floor(i/LAYER);
      const a=vertex(i,j),b=vertex(o+tet[shape[2]],o+tet[shape[3]]),c=vertex(o+tet[shape[4]],o+tet[shape[5]]);
      face(a,b,c,dx,dy,dz);
      if(shape.length===8)face(a,c,vertex(o+tet[shape[6]],o+tet[shape[7]]),dx,dy,dz);
    }
  }
  return indices.length?[{vertices:new Float32Array(vertices),indices:new Uint32Array(indices),material:'terrain'}]:[];
}
