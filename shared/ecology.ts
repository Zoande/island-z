import {clamp,noise,smooth} from './noise';
import type {SurfaceSample} from './world';
import type {TreeKind} from './species';

export interface Habitat {
  warmth:number;
  moisture:number;
  exposure:number;
  altitude:number;
  thicket:number;
  region:'Tidal flats'|'Palm coast'|'Windward bluff'|'Salt meadow'|'Alder fen'|'High crags'|'Subalpine'|'Rain forest'|'Mixed woodland'|'Open heath';
}

/** Windward slopes dry faster, streams retain moisture and snow lines descend
 * on smaller islands. A stand shares a broad patch but individuals intermix. */
export function habitat(x:number,z:number,seed:number,size:number,s:SurfaceSample,inland:number):Habitat{
  const scale=clamp(size/16384,.13,1.3);
  const altitude=clamp(s.height/(1080*scale));
  const large=clamp(size/6500,.29,1.6);
  const rain=noise(x/(485*large)-9,z/(485*large)+23,seed+87);
  const aspect=clamp(-s.normal[0]*.85+s.normal[2]*.42,-.8,.8);
  const exposure=clamp(.39+.42*aspect+.40*altitude+.33*(1-smooth(18,290,inland))
    +(noise(x/147,z/147,seed+2630)-.5)*.49);
  const warmth=clamp(.57-z/size*.73-altitude*.91+(noise(x/872,z/872,seed+2634)-.5)*.42);
  const moisture=clamp(.12+.75*rain+.21*s.forest+.79*s.weights[4]+.35*s.weights[6]-.28*exposure);
  const thicket=noise(x/(85*large),z/(85*large),seed+2641);
  const region=inland<0?'Tidal flats':warmth>.61&&inland<245?'Palm coast':
    altitude>.85?'High crags':altitude>.52?'Subalpine':
    moisture>.65&&s.height<65*scale?'Alder fen':
    inland<175?exposure>.72?'Windward bluff':'Salt meadow':
    s.forest>.54?moisture>.57?'Rain forest':'Mixed woodland':'Open heath';
  return {warmth,moisture,exposure,altitude,thicket,region};
}

/** One shared draw per stand and a finer draw at the root keep species in
 * patches. Never use a tile-local RNG for a tree that can be edited. */
export function forestTree(x:number,z:number,seed:number,size:number,s:SurfaceSample,inland:number,
  chance:number,roll:number):TreeKind|null{
  if(inland<4||s.height<.94||s.normal[1]<.81)return null;
  const h=habitat(x,z,seed,size,s,inland);
  const coastal=1-smooth(25,190,inland);
  const strand=smooth(.98,3.8,s.height);
  const shelter=(1-smooth(.71,.95,h.altitude))*smooth(.81,.95,s.normal[1]);
  const grove=smooth(.28,.65,h.thicket);
  const density=(.024+.081*grove+.62*s.forest*(.68+.32*grove)+.15*coastal*grove);
  if(chance>density*strand*shelter)return null;

  const stand=noise(x/132-16,z/132+2,seed+2653);
  const group=.69*stand+.31*roll;
  if(inland>35 && inland<240 && s.height<15 && s.normal[1]>.97 && h.warmth>.59 && roll<.70)return 'palm';
  if(h.altitude>.51||h.warmth<.15){
    if(h.exposure>.77&&roll<.24)return 'juniper';
    return group<.37?'larch':group>.61?'fir':'spruce';
  }
  if(h.moisture>.68&&s.height<130 || s.weights[4]>.23)
    return group>.60?'alder':group<.37?'willow':'cedar';
  if(inland<135||h.exposure>.77)
    return group<.32?'juniper':group>.74?'birch':'pine';
  if(h.moisture>.57&&h.thicket>.48)return group<.40?'fir':group>.58?'spruce':'cedar';
  if(h.warmth<.31||h.altitude>.33)
    return group<.31?'larch':group<.53?'aspen':group>.73?'spruce':'birch';
  if(stand<.20||stand>.80)return roll<.75?'maple':'aspen';
  if(h.thicket<.28&&roll>.45)return 'pine';
  return group<.32?'aspen':group<.58?'oak':group<.76?'birch':'maple';
}

/** The sheltering trees beside the landing also obey the 11m ownership rule.
 * They have ordinary persistent IDs and can be felled by the first arrivals. */
export const landingGrove:ReadonlyArray<readonly [number,number,TreeKind,number,number,number]>=[
  [-7.65,-9.2,'pine',0,.82,-1.6],
  [9.4,-11,'aspen',0,.91,.35],
  [12,-23,'birch',3,.97,2.1],
  [17,-17,'aspen',1,1.07,1.7],
  [22,-28,'spruce',0,1.15,3.21],
  [13,-43,'pine',0,.88,.62],
  [28,-35,'cedar',0,1.04,-.7],
];
