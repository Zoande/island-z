import {columnHeight,groundSample,groundSamples} from './terrain-field';
import {solidRuns} from './solid-runs';
import {isTimber,timberCollision} from './timber';
import {SparseVolume,primitiveBounds,primitiveDistance,VOXEL_SIZE,type SolidSource,type VolumeState} from './volume';
import type {Point3} from './rocks';
export interface CollisionBox {round?:boolean;center:Point3;half:Point3;rotation?:[number,number,number,number]}
interface Span {x:number;y:number;z:number;nx:number;ny:number;nz:number}
type Runs=Map<string,Span[]>;
function addSpan(runs:Runs,x:number,y:number,z:number,nx:number){
  const k=x+':'+nx+':'+z,r=runs.get(k)??[];
  r.push({x,y,z,nx,ny:1,nz:1});runs.set(k,r);
}

/** For the 5 cm rigid-body grid, each box centre is exactly a native material
 * sample. Read edits only where a row crosses a changed brick. */
function objectRows(source:SolidSource,state:VolumeState,step:number,ratio:number){
  const runs:Runs=new Map();
  const {minY,minZ,pitch,rows}=solidRuns(source,step,true);
  const offset=ratio/2;
  for(let i=0;i<rows.length;i+=3){
    const y=rows[i]%pitch+minY,z=Math.floor(rows[i]/pitch)+minZ;
    const sy=y*ratio+offset,sz=z*ratio+offset;
    const suffix=':'+(sy>>3)+':'+(sz>>3);
    const base=(sz&7)*64+(sy&7)*8;
    let from=rows[i+1],x=from;
    const last=rows[i+2];
    while(x<=last){
      const bx=(x*ratio+offset)>>3,key=bx+suffix,brick=state.bricks[key],mask=state.mask?.[key];
      const end=Math.min(last+1,Math.ceil((bx*8+8-offset)/ratio));
      if(!brick&&!state.mask&&!state.clips?.length){x=end;continue;}
      for(;x<end;x++){
        const sx=x*ratio+offset,index=base+(sx&7);
        if((!brick||brick[index]<0)&&(!state.mask||(mask?.[index>>>5]??0)&(1<<(index&31)))&&
          !state.clips?.some(c=>Math.round(((sx*c.normal[0]+sy*c.normal[1]+sz*c.normal[2])*VOXEL_SIZE-c.offset)/.0001)>=0))continue;
        if(from<x)addSpan(runs,from,y,z,x-from);
        from=x+1;
      }
    }
    if(from<=last)addSpan(runs,from,y,z,last+1-from);
  }
  return runs;
}

// The movement and world workers cook identical 10 cm boxes. Every voxel
// centre is also a native 25 mm sample. Visit each column once, then coalesce
// consecutive bits directly instead of hashing and sorting every solid sample.
const pitch=.1, side=10;
const probes=Array.from({length:side},(_,k)=>(4*k+2)*VOXEL_SIZE);
function groundRows(source:SolidSource,state:VolumeState){
  const field=source.primitives[0];
  if(field.type!=='heightfield'||!field.terrain)throw Error('Missing ground surface');
  const runs:Runs=new Map(),values=groundSamples(source,state);
  const mask=new Uint16Array(side);
  const p:Point3=[0,0,0];
  for(let z=0;z<side;z++){
    mask.fill(0);p[2]=probes[z];
    for(let x=0;x<side;x++){
      const h=columnHeight(field,(x+.5)*pitch,(z+.5)*pitch);
      p[0]=probes[x];
      for(let y=0;y<side&&(y+.5)*pitch<=h;y++){
        p[1]=probes[y];
        if(groundSample(values,p)<0)mask[y]|=1<<x;
      }
    }
    for(let y=0;y<side;y++){
      let row=mask[y];
      while(row){
        const x=31-Math.clz32(row&-row);
        const end=(~row)>>>x;
        const nx=31-Math.clz32(end&-end);
        addSpan(runs,x,y,z,nx);
        row&=~(((1<<nx)-1)<<x);
      }
    }
  }
  return runs;
}

/** Greedy row/column coalescing preserves voids in the compound collider. */
export function collisionBoxes(source:SolidSource,state:VolumeState,step=.05):CollisionBox[]{
  if(state.soil&&step===pitch)return coalesce(groundRows(source,state),step);
  if(isTimber(source))return timberCollision(source,state);
  const ratio=step/VOXEL_SIZE;
  if(Number.isInteger(ratio)&&ratio>0&&ratio%2===0&&!source.primitives.some(p=>p.type==='heightfield'))
    return coalesce(objectRows(source,state,step,ratio),step);
  const volume=new SparseVolume(source,state),rows=new Map<string,Set<number>>();
  for(const primitive of source.primitives){const terrain=primitive.type==='heightfield'&&primitive.terrain,[a,b]=terrain?source.bounds:primitiveBounds(primitive),lo=a.map(v=>Math.floor(v/step)),hi=b.map(v=>Math.ceil(v/step)-(terrain?1:0));for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++)for(let x=lo[0];x<=hi[0];x++){
    const p:Point3=[(x+.5)*step,(y+.5)*step,(z+.5)*step];if(primitiveDistance(p,primitive)>0)continue;const q=p.map(v=>Math.round(v/VOXEL_SIZE));if(volume.sample(q[0],q[1],q[2])>=0)continue;const key=`${y}:${z}`,row=rows.get(key)??new Set<number>();row.add(x);rows.set(key,row);
  }}
  const runs=new Map<string,{x:number;y:number;z:number;nx:number;ny:number;nz:number}[]>();
  for(const [key,row]of rows){const [y,z]=key.split(':').map(Number),sorted=[...row].sort((a,b)=>a-b);for(let i=0;i<sorted.length;){const x=sorted[i];let j=i+1;while(j<sorted.length&&sorted[j]===sorted[j-1]+1)j++;const nx=j-i,k=`${x}:${nx}:${z}`,r=runs.get(k)??[];r.push({x,y,z,nx,ny:1,nz:1});runs.set(k,r);i=j;}}
  return coalesce(runs,step);
}
function coalesce(runs:Runs,step:number):CollisionBox[]{
  const columns:Span[][]=[];for(const row of runs.values()){row.sort((a,b)=>a.y-b.y);const merged:typeof row=[];for(const r of row){const last=merged.at(-1);if(last&&last.y+last.ny===r.y)last.ny++;else merged.push({...r});}columns.push(merged);}
  const spans=new Map<string,NonNullable<ReturnType<typeof runs.get>>>();for(const row of columns)for(const r of row??[]){const key=`${r.x}:${r.nx}:${r.y}:${r.ny}`,list=spans.get(key)??[];list.push(r);spans.set(key,list);}
  const result:CollisionBox[]=[];for(const list of spans.values()){list.sort((a,b)=>a.z-b.z);let current:typeof list[number]|undefined;const emit=()=>{if(current)result.push({center:[(current.x+current.nx/2)*step,(current.y+current.ny/2)*step,(current.z+current.nz/2)*step],half:[current.nx*step/2,current.ny*step/2,current.nz*step/2]});};for(const r of list){if(current&&current.z+current.nz===r.z)current.nz++;else{emit();current={...r};}}emit();}return result;
}
