import {isTree,recordFor,treeSolidAssets,type SolidRecord} from './destruction';
import {SparseVolume,type EditBrush,type VolumeState} from './volume';
import type {BuildScene} from './build-scene';
import type {Prop} from './world';

/** A cut has no dependence on any other object. Fills, splitting, repairs and
 * placement retain their authoritative results, since they depend on contacts. */
export interface SolidStroke {
  id:string;
  prop:Prop;
  brush:EditBrush;
  revision:number;
  hash:number;
  built?:boolean;
}

function checksum(volume:VolumeState){
  let h=2166136261;
  for(const key of Object.keys(volume.bricks).sort()){
    for(let i=0;i<key.length;i++)h=Math.imul(h^key.charCodeAt(i),16777619);
    for(const d of volume.bricks[key])h=Math.imul(h^d,16777619);
  }
  return h;
}

export function solidStroke(record:SolidRecord,brush:EditBrush):SolidStroke|undefined {
  if(record.removed||record.fragmentOf||record.volume.mask||record.volume.clips?.length||record.fall||record.prop.kind==='terrain')return;
  return {id:record.id,prop:record.prop,revision:record.revision,brush,hash:checksum(record.volume),built:record.object?true:undefined};
}

/** Missing assets, a lost baseline or divergent contents trigger a bounded
 * regional refresh. Never install a partial change or grant resources here. */
export function replaySolid(stroke:SolidStroke,scene:BuildScene):SolidRecord|null{
  const {id,revision,prop}=stroke,old=scene.edits.get(id);
  if(old&&old.revision>=revision)return old;
  if((old?.revision??0)!==revision-1)return null;
  const object=old?.object??scene.placed.get(id)?.object;
  if(stroke.built&&!object)return null;
  if(!old&&isTree(prop)&&!treeSolidAssets.has(prop.kind+'-'+prop.variant))return null;
  const record=old??recordFor(id,prop,scene.rocks,object);
  const volume=new SparseVolume(record.source,record.volume,true);
  if(!volume.edit(stroke.brush)||checksum(volume.state)!==stroke.hash)return null;
  return {...record,revision,volume:volume.state};
}
