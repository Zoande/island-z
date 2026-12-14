import type {SolidSource, VolumeState} from './volume';
import type {Point3} from './rocks';

/**
 * One metre of ground owns 16³ samples. The positive faces are a read-through
 * copy of the neighbour's zero planes so cells stream and mesh independently.
 * Journal and region records store only changed runs. No brick is allocated
 * for untouched ground. Distances are in tenths of a millimetre.
 */
export const GRID = 16, SIDE = GRID+1, LAYER = SIDE*SIDE, COUNT = LAYER*SIDE;
export const terrainQuantize = (v:number) => Math.max(-32767,Math.min(32767,Math.round(v*10000)));

const cachedBase = new WeakMap<SolidSource,Int16Array>();
const cachedEdits = new WeakMap<Int16Array,Int16Array>();

type TerrainField=Extract<SolidSource['primitives'][number],{type:'heightfield'}>;
/** Coordinates are local to the 1 m cell and inside the field's sample halo. */
export function columnHeight(field:TerrainField,x:number,z:number){
  const {grid,spacing,heights,bounds}=field,n=grid+1;
  const u=(x-bounds[0][0])/spacing,v=(z-bounds[0][2])/spacing;
  const i=Math.floor(u),j=Math.floor(v),offset=j*n+i,f=u-i,g=v-j;
  const a=heights[offset],b=heights[offset+1],c=heights[offset+n],d=heights[offset+n+1];
  return f+g<=1?a+(b-a)*f+(c-a)*g:b*(1-g)+d*(f+g-1)+c*(1-f);
}

/** Sample columns once, respecting the diagonal of the canonical terrain triangles.
 * Vertical distances reproduce that plane exactly under linear interpolation.
 * The sign is negative inside solid material. */
export function groundBase(source:SolidSource):Int16Array {
  const cached=cachedBase.get(source);
  if(cached)return cached;
  const field=source.primitives[0];
  if(field.type!=='heightfield'||!field.terrain)throw Error('Missing ground surface');
  const values=new Int16Array(COUNT);
  for(let z=0;z<SIDE;z++)for(let x=0;x<SIDE;x++){
    const h=columnHeight(field,x/GRID,z/GRID);
    for(let y=0;y<SIDE;y++)values[x+y*SIDE+z*LAYER]=terrainQuantize(y/GRID-h);
  }
  cachedBase.set(source,values);
  return values;
}

/** Skip unchanged ranges. A fully excavated cell has bounded size even after
 * thousands of edits. Adjacent runs separated by <=2 samples share a header. */
export function packGround(source:SolidSource,values:Int16Array):Int16Array {
  const base=groundBase(source),out:number[]=[];
  for(let i=0;i<COUNT;){
    if(values[i]===base[i]){i++;continue;}
    const start=i;
    let end=++i;
    while(i<COUNT&&i-end<=2){if(values[i]!==base[i])end=i+1;i++;}
    out.push(start,end-start);
    for(let k=start;k<end;k++)out.push(values[k]);
  }
  const compact=new Int16Array(out);
  cachedEdits.set(compact,values);
  return compact;
}

export function groundSamples(source:SolidSource,state:VolumeState):Int16Array {
  if(!state.soil)return groundBase(source);
  const old=cachedEdits.get(state.soil);
  if(old)return old;
  const values=groundBase(source).slice(), runs=state.soil;
  for(let i=0;i<runs.length;){
    const from=runs[i++],length=runs[i++];
    if(!(from>=0&&length>0&&from+length<=COUNT&&i+length<=runs.length))throw Error('Invalid terrain sample run');
    values.set(runs.subarray(i,i+length),from);
    i+=length;
  }
  cachedEdits.set(runs,values);
  return values;
}

/** Freudenthal subdivision with reversed X axis so every triangle agrees with
 * the base heightfield. Ray queries use the exact same tetrahedra as the mesh. */
export function groundSample(values:Int16Array,p:Point3):number {
  const x=Math.min(GRID,Math.max(0,p[0]*GRID)),y=Math.min(GRID,Math.max(0,p[1]*GRID)),z=Math.min(GRID,Math.max(0,p[2]*GRID));
  const i=Math.min(GRID-1,Math.floor(x)),j=Math.min(GRID-1,Math.floor(y)),k=Math.min(GRID-1,Math.floor(z));
  let a=1-(x-i),b=y-j,c=z-k,da=-1,db=SIDE,dc=LAYER;
  if(a<b){[a,b]=[b,a];[da,db]=[db,da];}
  if(b<c){[b,c]=[c,b];[db,dc]=[dc,db];}
  if(a<b){[a,b]=[b,a];[da,db]=[db,da];}
  const index=i+1+j*SIDE+k*LAYER;
  return ((1-a)*values[index]+(a-b)*values[index+da]+(b-c)*values[index+da+db]+c*values[index+da+db+dc])*.0001;
}
