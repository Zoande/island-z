import {hash,noise,smooth} from './noise';
import {habitat} from './ecology';
import type {SurfaceSample} from './world';

interface Plant {
  name:string;
  height:number;
  spread:number;
  layer:number;
  tint:[number,number,number];
  shape:'tuft'|'stalk'|'flower'|'fern'|'rosette'|'fungus'|'thicket'|'scrub'|'wand';
}
const herb=(name:string,height:number,spread:number,layer:number,shape:Plant['shape']):Plant=>
  ({name,height,spread,layer,shape,tint:[1,1,1]});
const shrub=(name:string,height:number,spread:number,layer:number,shape:Plant['shape'],tint:Plant['tint']):Plant=>
  ({name,height,spread,layer:24+layer,shape,tint});

// The four original grass and shrub indices belong to classic islands.
export const groundCover=[
  herb('Golden rye',.69,1.63,0,'tuft'),
  herb('Marram',.71,1.42,1,'tuft'),
  herb('Red fescue',.58,1.52,2,'tuft'),
  herb('Bentgrass',.39,1.65,3,'tuft'),
  herb('Alpine sedge',.31,1.09,4,'tuft'),
  herb('Wild oats',.89,1.42,5,'tuft'),
  herb('River reed',1.22,1.24,6,'stalk'),
  herb('Cattail',1.64,.98,7,'stalk'),
  herb('Bracken',.75,.93,8,'fern'),
  herb('Sword fern',.58,.72,9,'fern'),
  herb('Sorrel',.33,.55,10,'rosette'),
  herb('Clubmoss',.21,.82,11,'rosette'),
  herb('Oxeye daisy',.48,.85,12,'flower'),
  herb('Field poppy',.55,.91,13,'flower'),
  herb('Blue lupine',.84,.76,14,'flower'),
  herb('Buttercup',.30,.72,15,'flower'),
  herb('Sea thrift',.34,.73,16,'flower'),
  herb('Fireweed',1.07,.83,17,'flower'),
  herb('White clover',.19,.76,18,'flower'),
  herb('Bull thistle',.84,.64,19,'flower'),
  herb('Heather',.45,.84,20,'flower'),
  herb('Fly agaric',.22,.31,21,'fungus'),
  herb('Penny bun',.17,.29,22,'fungus'),
  herb('Harebell',.41,.63,23,'flower'),
];
export const understorey=[
  shrub('Rhododendron',2.08,1.66,0,'thicket',[.96,1,.89]),
  shrub('Bilberry',.93,1.17,1,'scrub',[.87,1,.88]),
  shrub('Wild rose',1.65,1.13,2,'thicket',[1.24,1,.90]),
  shrub('Sea buckthorn',1.72,1.32,3,'scrub',[1.03,1,.9]),
  shrub('Wild plum',2.81,1.47,4,'wand',[.94,1,.78]),
  shrub('Huckleberry',1.47,1.22,5,'thicket',[1,.98,.89]),
  shrub('Gorse',1.31,1.54,6,'scrub',[1,1,.88]),
  shrub('Salal',1.18,1.05,7,'scrub',[.93,1,.93]),
  shrub('Wild azalea',1.41,.92,0,'wand',[1.37,.81,.65]),
  shrub('Bog blueberry',.71,.96,1,'scrub',[.76,.94,1.11]),
  shrub('Briar rose',1.09,1.48,2,'scrub',[1.05,.82,1.02]),
  shrub('Wax myrtle',2.72,1.24,3,'wand',[.68,.74,.66]),
  shrub('Blackthorn',2.02,1.64,4,'thicket',[.72,.83,1.14]),
  shrub('Autumn currant',1.08,1.14,5,'wand',[1.45,.66,.42]),
  shrub('Scotch broom',1.91,.99,6,'wand',[1.34,1.14,.66]),
  shrub('Bearberry',.65,1.07,7,'scrub',[1.21,.81,.73]),
];

export function shrubVariant(x:number,z:number,seed:number,size:number,s:SurfaceSample,inland:number,roll:number){
  const h=habitat(x,z,seed,size,s,inland);
  const choice=(items:number[])=>4+items[Math.min(items.length-1,Math.floor(roll*items.length))];
  if(h.altitude>.54)return choice([9,13,15]);
  if(inland<92)return choice(h.warmth>.59?[11,8,7]:[3,6,10,14]);
  if(s.weights[4]>.18||h.moisture>.68)return choice([0,5,9,11]);
  if(s.forest>.54)return choice([0,1,4,5,7,8,12,13]);
  return choice([2,4,6,10,12,14,15]);
}

/** A broad meadow has a local dominant grass and scattered drifts of blooms.
 * Evaluate this cheap mask only after the slope and water tests. */
export function coverVariant(x:number,z:number,seed:number,size:number,s:SurfaceSample,roll:number):number{
  const patch=noise(x/13,z/13,seed+2656),drift=noise(x/5,z/5,seed+2658);
  const bloom=patch*.6+drift*.4>.61&&roll>.42;
  const [sand,,,stone,mud,gravel,moss,dry]=s.weights;
  if(sand>.26)return 4+(bloom?16:roll>.28?1:2);
  if(mud>.16||gravel>.25&&s.normal[1]>.99)return 4+(bloom?17:patch>.57?7:roll>.51?6:3);
  if(s.height>Math.max(80,Math.min(1.3,size/16384)*560)||stone>.38)
    return 4+(bloom?drift>.54?23:20:patch>.64?11:4);
  if(s.forest>.68||moss>.14){
    if(roll<.042)return 4+(drift<.31?21:22);
    if(bloom)return 4+(drift>.43?17:18);
    return 4+(roll>.74?8:roll>.51?9:patch>.57?10:drift>.5?11:3);
  }
  if(bloom||roll>.93){
    const wild=[12,13,14,15,18,19,23,20];
    const bed=hash(Math.floor(x/21),Math.floor(z/21),seed+2660);
    return 4+wild[Math.floor(bed*wild.length)];
  }
  if(dry>.08||patch>.47)return 4+(roll>.84?5:drift<.30?2:0);
  return 4+(roll>.71?2:3);
}

export function acceptsCover(x:number,z:number,seed:number,s:SurfaceSample,chance:number){
  if(s.normal[1]<.81||s.height<.94||s.weights[3]>.78)return false;
  const density=.58+.42*noise(x/6,z/6,seed+2654);
  const dune=smooth(.94,2.12,s.height);
  return chance<density*(1-.23*s.forest-.58*s.weights[5]-.8*s.weights[3])*dune;
}
