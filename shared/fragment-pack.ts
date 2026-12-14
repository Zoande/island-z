import type {VolumeState} from './volume';
import type {SolidRecord} from './destruction';

type Mask=NonNullable<VolumeState['mask']>;
interface PackedVolume extends Omit<VolumeState,'mask'> {selection:Int16Array}
export type PackedFragment=Omit<SolidRecord,'volume'>&{volume:PackedVolume};
const packed=new WeakMap<Mask,Int16Array>();

/** One detached piece can occupy thousands of native bricks. Send a signed
 * brick address and a 16-bit change bitmap, followed by pairs of words only
 * where the 32-bit mask changes. Reused for all observers of this revision. */
export function packFragment(record:SolidRecord):SolidRecord|PackedFragment{
  const {mask,...volume}=record.volume;
  if(!mask)return record;
  let selection=packed.get(mask);
  if(!selection){
    const keys=Object.keys(mask),data=new Int16Array(keys.length*36);
    let at=0;
    for(const key of keys){
      const xyz=key.split(':').map(Number),bits=mask[key];
      if(bits.length!==16||xyz.length!==3||xyz.some(v=>!Number.isInteger(v)||v< -32768||v>32767))return record;
      data[at++]=xyz[0];data[at++]=xyz[1];data[at++]=xyz[2];
      const changes=at++;
      let last=-1;
      for(let i=0;i<16;i++){
        const next=bits[i]|0;
        if(next===last)continue;
        data[changes]|=1<<i;
        data[at++]=next;data[at++]=next>>>16;
        last=next;
      }
    }
    selection=data.slice(0,at);
    packed.set(mask,selection);
  }
  return {...record,volume:{...volume,selection}};
}

export function unpackFragment(record:SolidRecord|PackedFragment):SolidRecord{
  if(!('selection' in record.volume))return record as SolidRecord;
  const {selection,...volume}=record.volume,mask:Mask={};
  if(!(selection instanceof Int16Array))throw Error('Missing solid selection');
  let at=0;
  while(at<selection.length){
    const x=selection[at++],y=selection[at++],z=selection[at++],changes=selection[at++];
    const key=x+':'+y+':'+z;
    if(mask[key])throw Error('Duplicate solid selection');
    const words=mask[key]=new Array<number>(16);
    let last=-1;
    for(let i=0;i<16;i++){
      if(changes&(1<<i))last=(selection[at++]&65535)|(selection[at++]<<16);
      words[i]=last;
    }
  }
  if(at!==selection.length)throw Error('Truncated solid selection');
  return {...record,volume:{...volume,mask}};
}
