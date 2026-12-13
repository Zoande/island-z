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
  piece?:{selection:number;pose?:SolidRecord['pose'];fall?:SolidRecord['fall']};
}

const selections=new WeakMap<object,number>();
function selectionHash(volume:VolumeState){
  const mask=volume.mask;
  let hash=selections.get(mask??volume);
  if(hash===undefined){
    hash=2166136261;
    if(mask)for(const key of Object.keys(mask).sort()){
      for(let i=0;i<key.length;i++)hash=Math.imul(hash^key.charCodeAt(i),16777619);
      for(const bits of mask[key])hash=Math.imul(hash^bits,16777619);
    }
    if(mask)selections.set(mask,hash);
  }
  for(const char of JSON.stringify(volume.clips??[]))hash=Math.imul(hash^char.charCodeAt(0),16777619);
  return hash;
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
  if(record.removed||record.prop.kind==='terrain'||record.fragmentOf&&!record.fall)return;
  // A felling or impact always sends its new piece selections first. Later
  // work on a fallen log can replay the brush in the log's own coordinates.
  const piece=record.volume.mask||record.volume.clips?.length||record.fall?
    {selection:selectionHash(record.volume),pose:record.pose,fall:record.fall}:undefined;
  if(piece&&record.revision<2)return;
  return {id:record.id,prop:record.prop,revision:record.revision,brush,piece,hash:checksum(record.volume),built:record.object?true:undefined};
}

/** Missing assets, a lost baseline or divergent contents trigger a bounded
 * regional refresh. Never install a partial change or grant resources here. */
export function replaySolid(stroke:SolidStroke,scene:BuildScene):SolidRecord|null{
  const {id,revision,prop}=stroke,old=scene.edits.get(id);
  if(old&&old.revision>=revision)return old;
  if((old?.revision??0)!==revision-1)return null;
  if(stroke.piece&&(!old||selectionHash(old.volume)!==stroke.piece.selection))return null;
  const object=old?.object??scene.placed.get(id)?.object;
  if(stroke.built&&!object)return null;
  if(!old&&isTree(prop)&&!treeSolidAssets.has(prop.kind+'-'+prop.variant))return null;
  const record=old??recordFor(id,prop,scene.rocks,object);
  const volume=new SparseVolume(record.source,record.volume,true);
  if(!volume.edit(stroke.brush)||checksum(volume.state)!==stroke.hash)return null;
  return {...record,revision,volume:volume.state,...(stroke.piece?{pose:stroke.piece.pose,fall:stroke.piece.fall}:{})};
}
