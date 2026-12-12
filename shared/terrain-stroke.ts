import type {SolidRecord} from './destruction';
import type {Point3} from './rocks';
import {brushDistance,brushRegion,SparseVolume,type EditBrush} from './volume';
import {terrainId} from './terrain-volume';
import {GRID,SIDE,LAYER,groundBase,groundSamples,packGround,terrainQuantize} from './terrain-field';

/** Centre is in world coordinates. No cell-local transforms or random state
 * are needed to replay a strike on another machine. */
export interface TerrainStroke {brush:EditBrush; fill?:boolean}
export interface GroundDelta extends TerrainStroke {cells:Int16Array}
export type GroundLookup=(origin:Point3)=>SolidRecord;

export function terrainStroke(brush:EditBrush,point:Point3,fill=false):TerrainStroke {
  const {noiseOrigin,...shape}=brush;
  const center=noiseOrigin?shape.center.map((v,k)=>v+noiseOrigin[k]):point;
  return {brush:{...shape,center:center.map(v=>Math.round(v*10000)/10000) as Point3},fill};
}

/** Older worlds used fine (25 mm) sparse object bricks for terrain. Sample
 * those on the new grid lazily, without changing untouched journal entries. */
function editableSamples(r:SolidRecord){
  if(r.volume.soil||!Object.keys(r.volume.bricks).length)return groundSamples(r.source,r.volume).slice();
  const v=new SparseVolume(r.source,r.volume,true),samples=new Int16Array(SIDE*LAYER);
  for(let z=0;z<SIDE;z++)for(let y=0;y<SIDE;y++)for(let x=0;x<SIDE;x++){
    samples[z*LAYER+y*SIDE+x]=terrainQuantize(v.distance([x/GRID,y/GRID,z/GRID]));
  }
  return samples;
}

/** Stamp onto one integer world lattice. Evaluate the tool once per point,
 * including at corners shared between eight cells. Only boundary samples
 * cross ownership planes. Inputs are immutable until the whole batch commits. */
export function excavate(stroke:TerrainStroke,lookup:GroundLookup,include?:(id:string)=>boolean) {
  const {brush,fill}=stroke;
  const [a,b]=brushRegion(brush);
  const lo=a.map(v=>Math.floor(v*GRID)-1),hi=b.map(v=>Math.ceil(v*GRID)+1);
  if(!hi.every((v,k)=>Number.isSafeInteger(v)&&v>=lo[k]&&v-lo[k]<=GRID*3))throw Error('Oversized ground brush');
  type Cell={record:SolidRecord; values:Int16Array; changed:boolean};
  const cells=new Map<number,Cell|null>();
  const first=lo.map(v=>Math.floor(v/GRID)-1);
  let removed=0,added=0;
  function edit(cx:number,cy:number,cz:number,x:number,y:number,z:number,d:number){
    const key=(cx-first[0])+8*(cy-first[1])+64*(cz-first[2]);
    let cell=cells.get(key);
    if(cell===undefined){
      const p:Point3=[cx,cy,cz];
      if(include&&!include(terrainId(p)))cell=null;
      else {
        const record=lookup(p);
        cell={record,values:editableSamples(record),changed:false};
      }
      cells.set(key,cell);
    }
    if(!cell)return;
    const i=x+y*SIDE+z*LAYER,old=cell.values[i];
    const value=fill?Math.max(groundBase(cell.record.source)[i],Math.min(old,d)):Math.max(old,-d);
    if(value===old)return;
    if(x<GRID&&y<GRID&&z<GRID){
      if(old<0&&value>=0)removed++;
      if(old>=0&&value<0)added++;
    }
    cell.changed=true;
    cell.values[i]=value;
  }
  for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++)for(let x=lo[0];x<=hi[0];x++){
    const distance=brushDistance([x/GRID,y/GRID,z/GRID],brush);
    if(distance>1.5/GRID)continue;
    const d=terrainQuantize(distance),cx=Math.floor(x/GRID),cy=Math.floor(y/GRID),cz=Math.floor(z/GRID);
    const i=x-cx*GRID,j=y-cy*GRID,k=z-cz*GRID;
    for(let dz=0;dz<=(k===0?1:0);dz++)for(let dy=0;dy<=(j===0?1:0);dy++)for(let dx=0;dx<=(i===0?1:0);dx++){
      edit(cx-dx,cy-dy,cz-dz,i+dx*GRID,j+dy*GRID,k+dz*GRID,d);
    }
  }
  const records:SolidRecord[]=[];
  for(const entry of cells.values())if(entry?.changed){
    const r=entry.record;
    records.push({...r,revision:r.revision+1,volume:{version:1,bricks:{},soil:packGround(r.source,entry.values)}});
  }
  return {records,removed,added};
}

function checksum(record:SolidRecord) {
  let hash=2166136261;
  for(const n of record.volume.soil!)hash=Math.imul(hash^n,16777619);
  return hash;
}
const stride=7;
export function groundDelta(stroke:TerrainStroke,records:SolidRecord[]):GroundDelta{
  const origin=stroke.brush.center.map(Math.floor);
  const cells=new Int16Array(records.length*stride);
  records.forEach((r,index)=>{
    const hash=checksum(r);
    cells.set([r.prop.x-origin[0],r.prop.y-origin[1],r.prop.z-origin[2],
      r.revision,r.revision>>>16,hash,hash>>>16],index*stride);
  });
  return {...stroke,cells};
}

/** A region snapshot can race an event. Skip revisions it already includes.
 * Missing predecessors or mismatched digests require a fresh baseline.
 * Never install a partial result on failure. */
export function replayGround(delta:GroundDelta,lookup:GroundLookup):SolidRecord[]|null {
  const expected=new Map<string,number>(),{cells}=delta;
  if(cells.length%stride)return null;
  const origin=delta.brush.center.map(Math.floor);
  for(let i=0;i<cells.length;i+=stride){
    const p:Point3=[origin[0]+cells[i],origin[1]+cells[i+1],origin[2]+cells[i+2]];
    const revision=((cells[i+3]&65535)|(cells[i+4]<<16))>>>0;
    const current=lookup(p);
    if(current.revision>=revision)continue;
    if(current.revision!==revision-1)return null;
    expected.set(current.id,(cells[i+5]&65535)|(cells[i+6]<<16));
  }
  if(!expected.size)return [];
  const {records}=excavate(delta,lookup,id=>expected.has(id));
  if(records.length!==expected.size||records.some(r=>expected.get(r.id)!==checksum(r)))return null;
  return records;
}

/** Prepare an immutable read set for a worker. Includes a neighbour if the
 * first sample sits exactly on its upper face. */
export function groundInputs(stroke:TerrainStroke,lookup:GroundLookup):SolidRecord[] {
  const [a,b]=brushRegion(stroke.brush);
  const lo=a.map(v=>Math.ceil((Math.floor(v*GRID)-1)/GRID)-1);
  const hi=b.map(v=>Math.floor((Math.ceil(v*GRID)+1)/GRID));
  if(!hi.every((v,k)=>Number.isSafeInteger(v)&&v>=lo[k]&&v-lo[k]<=4))throw Error('Oversized ground brush');
  const records:SolidRecord[]=[];
  for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++)for(let x=lo[0];x<=hi[0];x++)records.push(lookup([x,y,z]));
  return records;
}

export function groundLookup(cells:SolidRecord[]):GroundLookup {
  const map=new Map(cells.map(r=>[r.id,r]));
  return p=>{
    const r=map.get(terrainId(p));
    if(!r)throw Error('Incomplete excavation read set');
    return r;
  };
}

/** Loading a neighbourhood needs the latest changed samples, regardless of how
 * many strokes were recorded. Base fields come from the versioned world seed.
 * Legacy object-brick terrain is sent in full until its first new edit. */
export type SavedGround=[number,number,number,number,Int16Array];
export function compactGround(records:SolidRecord[]){
  const ground:SavedGround[]=[],solids:SolidRecord[]=[];
  for(const record of records){
    const {prop,revision,volume}=record;
    if(prop.kind==='terrain'&&volume.soil&&!record.removed)
      ground.push([prop.x,prop.y,prop.z,revision,volume.soil]);
    else solids.push(record);
  }
  return {ground,solids};
}
export function restoreGround(cells:SavedGround[],lookup:GroundLookup):SolidRecord[]{
  return cells.map(([x,y,z,revision,soil])=>{
    const base=lookup([x,y,z]);
    return {...base,volume:{version:1,bricks:{},soil},revision};
  });
}

/** Recheck a fill under the commit lock. A player may have walked into the
 * hole while its geometry job was running. Only added solid counts. */
export function fillsPlayer(records:SolidRecord[],current:GroundLookup,feet:Point3[]):boolean{
  for(const r of records){
    const {x,y,z}=r.prop;
    const actors=feet.filter(f=>f[0]>=x-.4&&f[0]<=x+1.4&&f[2]>=z-.4&&f[2]<=z+1.4&&f[1]<=y+1.08&&f[1]>=y-2.2);
    if(!actors.length)continue;
    const before=editableSamples(current([x,y,z])),after=groundSamples(r.source,r.volume);
    for(let i=0;i<after.length;i++){
      if(after[i]>=0||before[i]<0)continue;
      const py=y+Math.floor(i/SIDE)%SIDE/GRID,px=x+i%SIDE/GRID,pz=z+Math.floor(i/LAYER)/GRID;
      if(actors.some(([a,b,c])=>py>b-.03&&py<b+2.19&&(px-a)**2+(pz-c)**2<.39**2))return true;
    }
  }
  return false;
}
