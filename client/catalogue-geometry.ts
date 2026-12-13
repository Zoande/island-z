import {kitGeometry,dressedBoard} from './joinery-geometry';
import type {GeometryData} from './geometry';
import {objectDefinition} from '../shared/object-registry';
import {torchGeometry} from './torch-geometry';
/** Merge static GLB pieces by their shared material before instancing. */
export function mergeGeometry(parts:GeometryData[]):GeometryData[]{
  const groups=new Map<string,GeometryData[]>();for(const p of parts){let g=groups.get(p.material);if(!g){g=[];groups.set(p.material,g);}g.push(p);}
  return [...groups].map(([material,group])=>{const vertices=new Float32Array(group.reduce((n,p)=>n+p.vertices.length,0)),indices=new Uint32Array(group.reduce((n,p)=>n+p.indices.length,0));let v=0,i=0;for(const p of group){vertices.set(p.vertices,v);for(const index of p.indices)indices[i++]=index+v/16;v+=p.vertices.length;}return {material,vertices,indices};});
}
/** Overlapping tongue closes the gaps at grazing angles. No light leaks, even
 * when a board crosses a seam between two floor pieces. */
export function slabGeometry(id:string):GeometryData[]{
  const d=objectDefinition(id),{width:w,depth:l,height:h}=d.slab!,wood=d.material==='wall-wood';
  const base=h*(wood?.62:.53),material=wood?'wood-oiled':'wall-stone';
  const parts:GeometryData[]=[boxGeometry([0,base/2,0],[w,base,l],material)];
  if(wood){
    const count=14,step=w/count;
    for(let i=0;i<count;i++){
      const x=-w/2+step*(i+.5);
      const split=i%4===0?-.92:i%4===3?.67:0;
      const ends=split?[-l/2,split,l/2]:[-l/2,l/2];
      for(let j=1;j<ends.length;j++){
        const a=ends[j-1],b=ends[j],z=(a+b)*.5;
        parts.push(dressedBoard({
          center:[x,(h+base)/2-.005,z],size:[step-.003,h-base+.01,b-a-.003],
          bevel:.0045,material:'deck-cedar'
        },i*5+j));
        for(const end of [a+.058,b-.058]){
          // Recessed square nails, carried in a single instanced iron batch.
          const pin=boxGeometry([x+(end<z?-.047:.047),h-.004,end],[.014,.009,.014],'iron');
          parts.push(pin);
        }
      }
    }
  }else{
    for(let row=0;row<5;row++){
      const step=w/4,offset=row%2?step*.5:0;
      for(let column=0;column<(offset?5:4);column++){
        const a=Math.max(0,column*step-offset),b=Math.min(w,(column+1)*step-offset);
        parts.push(dressedBoard({center:[(a+b-w)/2,(h+base)/2-.005,l*((row+.5)/5-.5)],
          size:[b-a-.007,h-base+.01,l/5-.007],material:'wall-stone',bevel:.013},row*5+column));
      }
    }
  }
  return mergeGeometry(parts);
}
export function craftingDeskGeometry():GeometryData[]{return mergeGeometry(kitGeometry('crafting-desk'));}
export function boxGeometry(center:number[],size:number[],material:string):GeometryData {
  const vertices:number[]=[],indices:number[]=[];
  const faces=[[[0,0,1],[[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]]],[[0,0,-1],[[1,-1,-1],[-1,-1,-1],[-1,1,-1],[1,1,-1]]],[[1,0,0],[[1,-1,1],[1,-1,-1],[1,1,-1],[1,1,1]]],[[-1,0,0],[[-1,-1,-1],[-1,-1,1],[-1,1,1],[-1,1,-1]]],[[0,1,0],[[-1,1,1],[1,1,1],[1,1,-1],[-1,1,-1]]],[[0,-1,0],[[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,1]]]];
  for(const [normal,points]of faces){const at=vertices.length/16,n=normal as number[],u=n[0]?size[2]:size[0],v=n[1]?size[2]:size[1];for(let i=0;i<4;i++){const p=points[i] as number[];vertices.push(...p.map((v,j)=>center[j]+v*size[j]/2),...n,i===1||i===2?u:0,i>1?0:v,0,0,0,0,0,0,0,0);}indices.push(at,at+1,at+2,at,at+2,at+3);}
  return {vertices:new Float32Array(vertices),indices:new Uint32Array(indices),material};
}
export function wallTorchGeometry():GeometryData[]{return mergeGeometry([...torchGeometry().map(p=>{const vertices=p.vertices.slice();for(let i=0;i<vertices.length;i+=16){vertices[i+1]=(vertices[i+1]+.14)*.45;vertices[i+2]+=.12;vertices[i+4]/=.45;const length=Math.hypot(vertices[i+3],vertices[i+4],vertices[i+5]);for(let j=3;j<6;j++)vertices[i+j]/=length;}return {...p,vertices};}),boxGeometry([0,.3,.02],[.18,.5,.05],'torch-head')]);}
export function campfireFlames():GeometryData[] {return torchGeometry().filter(p=>p.material==='torch-flame').map(p=>{const vertices=p.vertices.slice();for(let i=0;i<vertices.length;i+=16){vertices[i]*=1.8;vertices[i+1]=(vertices[i+1]-1.6)*1.6+.20;vertices[i+2]*=1.8;}return {...p,vertices};});}
