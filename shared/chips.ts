import type {SolidRecord} from './destruction';
import type {SolidComponent} from './solid-components';
import {checksum} from './solid-stroke';
import {SparseVolume,VOXEL_SIZE,type VolumeState} from './volume';

// A handful of chips should never turn a wall into a masked fragment or
// replicate its entire history once per splinter. Larger pieces still fall.
export function isChip(component:SolidComponent,scale:number){
  const [a,b]=component.bounds;
  return component.count<=64&&component.count*scale**3<=64&&
    b.every((v,k)=>(v-a[k]+VOXEL_SIZE)*scale<=.28);
}

interface ChipDelta {id:string;revision:number;x:number;z:number;samples:Int16Array;hash:number}
const changes=new WeakMap<VolumeState,{id:string;revision:number;samples:Int16Array}>();

export function discardChips(record:SolidRecord,pieces:SolidComponent[]){
  if(record.volume.mask||record.volume.clips?.length||record.fall||record.fragmentOf||
     !pieces.length||!pieces.every(p=>isChip(p,record.prop.scale)))return;
  const samples:number[]=[];
  for(const piece of pieces)for(const [key,words]of Object.entries(piece.mask)){
    const [x,y,z]=key.split(':').map(n=>Number(n)*8);
    for(let i=0;i<words.length;i++)for(let bits=words[i];bits;bits&=bits-1){
      const k=i*32+31-Math.clz32(bits&-bits);
      samples.push(x+(k&7),y+((k>>3)&7),z+(k>>6));
    }
  }
  if(!samples.length||samples.length>3*4096||samples.some(n=>n< -32768||n>32767))return;
  const coords=Int16Array.from(samples);
  const v=new SparseVolume(record.source,record.volume,true);
  v.discard(coords);
  changes.set(v.state,{id:record.id,revision:record.revision+1,samples:coords});
  return v.state;
}

// The save always contains the complete revised volume. This optional
// transport shortcut is available only on the live support update.
export function chipDelta(record:SolidRecord):ChipDelta|undefined{
  const change=changes.get(record.volume);
  if(!change||record.removed||change.id!==record.id||change.revision!==record.revision)return;
  return {...change,x:record.prop.x,z:record.prop.z,hash:checksum(record.volume)};
}

export function replayChips(delta:ChipDelta,old?:SolidRecord):SolidRecord|null{
  if(!old||old.id!==delta.id)return null;
  if(old.revision>=delta.revision)return old;
  if(old.revision!==delta.revision-1||old.removed||old.volume.mask||old.volume.clips?.length||
    !(delta.samples instanceof Int16Array)||delta.samples.length%3||delta.samples.length>3*4096)return null;
  const v=new SparseVolume(old.source,old.volume,true);
  v.discard(delta.samples);
  if(checksum(v.state)!==delta.hash)return null;
  return {...old,revision:delta.revision,volume:v.state};
}
