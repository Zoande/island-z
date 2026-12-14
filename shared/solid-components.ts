import {VOXEL_SIZE,type SolidSource,type VolumeState} from './volume';
import {solidRuns} from './solid-runs';
import type {Point3} from './rocks';

export interface SolidComponent {mask:Record<string,number[]>;points:Point3[];bounds:[Point3,Point3];count:number}
type Brick={samples?:Int16Array;bits?:number[]};
type Piece={part:SolidComponent;bricks:Map<number,number[]>;seen:number;next:number;low:number};

/** Native six-neighbour connectivity. One node is a whole contiguous row of
 * solid material. Intersections with adjacent rows are exactly the same edges
 * as a voxel flood. Even a single remaining sample can carry the load. */
export function solidComponents(source:SolidSource,state:VolumeState,step=VOXEL_SIZE):SolidComponent[]{
  const ratio=Math.round(step/VOXEL_SIZE);
  if(ratio<1||Math.abs(ratio*VOXEL_SIZE-step)>1e-8)throw Error('Support spacing must follow the material lattice');
  const {minY,minZ,pitch,rows}=solidRuns(source,step);
  const xWidth=Math.ceil((source.bounds[1][0]-source.bounds[0][0])/VOXEL_SIZE/8)+4;
  const yWidth=Math.ceil((source.bounds[1][1]-source.bounds[0][1])/VOXEL_SIZE/8)+4;
  const brickId=(x:number,y:number,z:number)=>(z*yWidth+y)*xWidth+x;
  const changed=new Map<number,Brick>(),changedRows=new Set<number>();
  for(const key of new Set([...Object.keys(state.bricks),...Object.keys(state.mask??{})])){
    const [x,y,z]=key.split(':').map(Number);
    changed.set(brickId(x,y,z),{samples:state.bricks[key],bits:state.mask?.[key]});
    changedRows.add(z*yWidth+y);
  }
  const row:number[]=[],left:number[]=[],right:number[]=[],parent:number[]=[];
  const root=(i:number)=>{
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  };
  // Both cursors only advance. No dense XYZ volume or per-voxel hash table.
  let previousY=0,previousZ=0;
  const connect=(i:number,neighbour:number,first:number)=>{
    while(first<i&&(row[first]<neighbour||row[first]===neighbour&&right[first]<left[i]))first++;
    for(let j=first;j<i&&row[j]===neighbour&&left[j]<=right[i];j++){
      const a=root(i),b=root(j);
      if(a!==b)parent[Math.max(a,b)]=Math.min(a,b);
    }
    return first;
  };
  const emit=(key:number,a:number,b:number)=>{
    const i=parent.length;
    parent.push(i);row.push(key);left.push(a);right.push(b);
    previousY=connect(i,key-1,previousY);previousZ=connect(i,key-pitch,previousZ);
  };
  outer:for(let i=0;i<rows.length;i+=3){
    const key=rows[i],y=key%pitch+minY,z=Math.floor(key/pitch)+minZ;
    let a=rows[i+1],b=rows[i+2];
    for(const c of state.clips??[]){
      const [nx,ny,nz]=c.normal,d=c.offset-.00105-y*step*ny-z*step*nz;
      if(nx>0)b=Math.min(b,Math.ceil(d/(nx*step))-1);
      else if(nx<0)a=Math.max(a,Math.floor(d/(nx*step))+1);
      else if(d<=0)continue outer;
      if(b<a)continue outer;
    }
    const sy=y*ratio,sz=z*ratio,by=sy>>3,bz=sz>>3;
    if(!changedRows.has(bz*yWidth+by)){
      if(!state.mask)emit(key,a,b);
      continue;
    }
    let from=a;
    const base=(sz&7)*64+(sy&7)*8;
    for(let x=a;x<=b;){
      const bx=(x*ratio)>>3,tile=changed.get(brickId(bx,by,bz)),end=Math.min(b+1,Math.ceil((bx*8+8)/ratio));
      if(!tile&&!state.mask){x=end;continue;}
      if(state.mask&&!tile?.bits){
        if(from<x)emit(key,from,x-1);
        from=x=end;continue;
      }
      for(;x<end;x++){
        const index=base+((x*ratio)&7);
        if((!tile?.samples||tile.samples[index]<-10)&&(!tile?.bits||tile.bits[index>>>5]&(1<<(index&31))))continue;
        if(from<x)emit(key,from,x-1);
        from=x+1;
      }
    }
    if(from<=b)emit(key,from,b);
  }
  const pieces=new Map<number,Piece>();
  for(let i=0;i<row.length;i++){
    const id=parent[i]=root(i),y=(row[i]%pitch+minY)*step,z=(Math.floor(row[i]/pitch)+minZ)*step;
    const a=left[i]*step,b=right[i]*step;
    let piece=pieces.get(id);
    if(!piece){
      piece={part:{mask:{},points:[],bounds:[[a,y,z],[b,y,z]],count:0},bricks:new Map(),seen:0,next:0,low:0};
      pieces.set(id,piece);
    }
    const {part}=piece,[lo,hi]=part.bounds;
    lo[0]=Math.min(lo[0],a);lo[1]=Math.min(lo[1],y);lo[2]=Math.min(lo[2],z);
    hi[0]=Math.max(hi[0],b);hi[1]=Math.max(hi[1],y);hi[2]=Math.max(hi[2],z);
    part.count+=right[i]-left[i]+1;
  }
  for(let i=0;i<row.length;i++){
    const y=row[i]%pitch+minY,z=Math.floor(row[i]/pitch)+minZ;
    const piece=pieces.get(parent[i])!,{part,bricks}=piece;
    const count=right[i]-left[i]+1,stride=Math.ceil(part.count/2000);
    // Include contact at the component's lowest layer even for giant crowns.
    if(y*step===part.bounds[0][1]&&piece.low++<64){
      part.points.push([left[i]*step,y*step,z*step],[right[i]*step,y*step,z*step]);
    }
    while(piece.next<piece.seen+count){
      part.points.push([(left[i]+piece.next-piece.seen)*step,y*step,z*step]);
      piece.next+=stride;
    }
    piece.seen+=count;
    // Fill an entire native 8-sample X line by ORing a byte into its brick.
    for(let dz=0;dz<ratio;dz++)for(let dy=0;dy<ratio;dy++){
      const sy=y*ratio+dy,sz=z*ratio+dz,by=sy>>3,bz=sz>>3;
      const base=(sz&7)*64+(sy&7)*8,last=(right[i]+1)*ratio-1;
      for(let x=left[i]*ratio;x<=last;){
        const bx=x>>3,key=brickId(bx,by,bz),end=Math.min(last,bx*8+7);
        let bits=bricks.get(key);
        if(!bits){
          bits=new Array<number>(16).fill(0);
          bricks.set(key,bits);part.mask[bx+':'+by+':'+bz]=bits;
        }
        bits[base>>>5]|=((1<<(end-x+1))-1)<<((base&31)+(x&7));
        x=end+1;
      }
    }
  }
  return [...pieces.values()].map(p=>p.part).sort((a,b)=>b.count-a.count);
}

export function maskContains(component:SolidComponent,p:Point3){
  const q=p.map(v=>Math.round(v/VOXEL_SIZE)),b=q.map(v=>Math.floor(v/8));
  const index=(q[2]-b[2]*8)*64+(q[1]-b[1]*8)*8+q[0]-b[0]*8;
  return !!(component.mask[b.join(':')]?.[index>>>5]&(1<<(index&31)));
}
