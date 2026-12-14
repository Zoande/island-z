import type {Spring} from './spring';
import type {Cove} from './landforms';
import type {Prop,SurfaceSample} from './world';
import {clamp,hash,lerp,noise,smooth} from './noise';

// Inlet coordinates are metres east and inland on a full-size island. The
// roofs are ordinary mineable rocks. Positions stay fixed through LOD swaps,
// digging, loading from a journal and changing the direction of approach.
type Bed=[east:number,inland:number,y:number,variant:12|13|14|15,scale:number,yaw:number,nx?:number,nz?:number];
const beds:Bed[]=[
  // The keyhole. The low, wave-cut edges converge at a shear seam.
  [-17.2,157.4,-3.45,14,6.1,.23,-.12,.04],
  [-20.3,154.5,-4.12,15,5.55,-.39,-.07,-.12],
  [-18.16,161.4,-4.21,15,5.7,1.05,.08,.23],
  [-13.95,156.1,3.72,15,3.28,.61,-.34,-.02],
  [-16.7,155.8,7.44,13,4.52,.23,-.13,-.09],
  [-15.5,158.6,8.7,15,3.45,1.21,.17,-.14],
  [-18.8,159.1,7.47,14,3.7,-.4,-.23,-.04],
  [-19.2,158.4,11.24,15,2.4,.53,-.18,.21],
  [-1.34,157.96,-2.14,14,5.29,-.48,.21,.03],
  [1.71,155.3,-1.87,15,4.85,.26,-.12,.09],
  [-1.4,153.3,-1.51,15,3.98,.04,.18,-.21],
  [-3.96,157.7,4.62,13,3.63,-.24,.57,-.06],
  [-3.1,159.4,5.33,15,3.49,.38,.26,.09],
  [-2.7,157.5,7.14,13,4.35,-.32,.3,.04],
  [-8.97,157.2,7.46,12,4.42,.09,.127,.09],
  [-10.05,156.4,9.23,13,4.86,-.05,-.015,.075],
  [-11.5,158.72,10.38,15,2.14,-.38,.26,.16],
  [-6.15,157.55,9.21,13,2.84,.85,.19,.04],
  [-22.4,149.4,-4.55,14,3.7,.15,-.26,.17],
  [-.96,163.17,-1.96,15,3.76,-.38,.1,-.04],

  // A shallow gallery in the eastern wall of the cove. Displaced beds
  // shelter the passage. The middle widens into a vaulted chamber.
  [70.04,180.88,11.83,14,3.9,.34,-.13,.14],
  [70.88,193.23,11.86,15,4.82,.79,-.08,-.09],
  [66.85,193.87,10.81,15,3.3,-.17,.23,-.18],
  [68.32,179.1,10.27,15,4.05,.45,.06,.12],
  [71.76,186.83,17.92,12,4.22,1.65,-.13,.06],
  [74.9,187.31,18.43,12,4.21,1.48,-.17,-.1],
  [76.3,180.34,12.42,15,4.96,-.13,.06,.14],
  [76.84,194.07,12.99,15,4.76,.46,.12,-.14],
  [79.7,187.44,19.1,12,4.87,1.5,-.05,.17],
  [82.51,179.46,13.4,15,4.8,.22,-.13,.04],
  [81.12,194.41,13.3,15,4.51,.39,.08,-.18],
  [85.32,187.08,19.34,12,5.3,1.69,-.1,-.11],
  [86.32,195.33,14.2,15,4.07,1.19,.1,.06],
  [87.43,180.82,13.56,14,4.45,1.91,-.22,.16],
  [90.45,187.52,18.48,12,4.83,1.55,-.23,.14],
  [94.83,188.13,18.94,12,4.17,1.71,-.25,-.08],
  [90.15,193.79,14.8,15,4.48,-.33,.16,-.21],
  [95.37,180.33,16.3,13,5.14,1.25,-.17,-.19],
  // Talus, broken lips and a pair of taller ribs announcing the entrance.
  [69.78,181.99,17.35,13,3.31,.27,.11,.12],
  [71.3,180.4,18.43,15,3.03,-.01,-.18,.25],
  [74.76,192.65,17.87,14,4.48,.46,-.19,-.24],
  [78.49,192.38,20.07,13,4.24,-.26,-.29,.21],
  [86.75,189.5,21.04,12,4.65,.24,-.24,.07],
  [87.33,183.17,20.8,13,4.45,.17,.07,-.09],
  [65.3,182.27,10.82,13,2.72,.24,.31,.05],
  [69.52,191.62,13,13,1.56,1.67,-.03,.22],
  [84.73,183.52,13.58,15,1.67,.46,.06,-.17],
  [74.32,190.27,12.95,13,1.96,.14,-.07,-.29],
  [79.67,184.15,13.05,15,1.33,.68,.26,.23],
  [82.49,190.81,13.43,13,2.38,-.16,.11,-.38],
  [85.47,190.38,13.44,15,1.39,.14,.12,-.19],
  [77.53,189.89,17.29,13,1.89,.52,.08,-.32],
  [75.12,184.32,16.76,15,1.76,-.22,.11,.08],
];

// East and cross-stream offsets from each lip. Heavy tilted ribs meet
// shallower, broken shelves at the waterline. Leave the chute and the
// centre of both pools clear of colliders even when the stream meanders.
const ledges:Bed[][]=[
  [
    [-2.7,-6.8,5,14,4.59,.48,-.17,.09],[-3.4,-9.6,6.35,15,4.02,-.52,.23,-.16],
    [-1.6,-6.35,11.31,13,3.21,.53,-.01,-.12],[-.72,-9.62,13.07,15,3.48,.78,.26,.05],
    [-4.6,-5.27,4.18,13,1.81,-.66,-.16,.19],[-6.58,-7.3,4.73,15,1.74,.19,.05,.22],
    [-1.47,6.36,7.3,15,4.15,-.71,-.02,.04],[-3.64,8.3,4.23,14,4.12,-.36,-.19,.02],
    [-5.64,6.75,4.28,12,2.38,.36,-.28,-.05],[-8.26,6.14,3.62,15,1.58,.11,-.01,.22],
    [-8.98,7.43,5.3,15,1.42,.19,.05,.31],[-3.23,12,7.15,15,5.53,.39,.2,-.12],
    [-.4,6.11,11.12,12,3,.6,.05,.2],[-12.6,-7.25,4.71,13,1.94,.5,.21,-.37],
    [-15.85,4.6,4.3,15,1.29,-.48,.1,.25],
  ],
  [
    [-3.61,-8.66,13.27,14,6.05,.14,-.24,.15],[-1.28,-8.18,21.14,15,5.3,.14,.12,-.01],
    [-3.84,-11.65,17.92,15,4.61,.69,-.02,.18],[-.76,-12.88,24.88,14,4.65,.23,.09,-.2],
    [-1.11,-6.68,25.79,13,2.93,1.2,.146,.11],[-3.46,-5.32,14.2,14,3.04,.68,.03,-.08],
    [-7.13,-9.46,12.12,15,3.68,.54,-.22,.04],[-8.3,-7.8,11.33,13,2.23,-.09,.04,-.2],
    [-10.84,-11.2,13.08,13,3.26,.63,-.25,.04],[-13.84,-9.34,12.1,15,1.42,.38,.04,.12],
    [-14.45,-11.67,14.18,14,2.88,-.09,-.26,.24],[-20.74,-9.74,16.51,13,2.9,.13,-.05,.23],
    [-1.88,6.85,19.86,14,5.57,.79,.06,.025],[-2.85,10.02,16.93,15,6.16,-.19,-.12,.13],
    [-3.53,7.04,13.78,15,4.12,1.41,.03,.13],[-5.66,10.92,14.52,12,4.05,.81,-.31,-.27],
    [-7.27,6.61,11.63,15,2.52,1.29,.21,.08],[-.63,11.53,24.12,15,4.73,.33,-.15,-.16],
    [-1.62,7.35,24.35,12,3.23,.87,-.07,-.24],[-7.91,12.29,14.98,14,4.84,1.47,-.22,.04],
    [-12.24,11.88,13.49,15,2.28,.6,-.26,.19],[-13.64,10.46,12.59,13,1.67,.32,-.27,.05],
    [-14.78,11.39,13.6,14,.82,1.16,.14,-.05],[-19.26,9.04,11.84,15,1.28,.68,.09,.04],
  ],
];
export function waterfallBeds(stream:Spring,scale:number):Prop[]{
  return stream.falls.flatMap(({lip},i)=>ledges[i].map(([u,v,y,variant,size,rotation,nx=0,nz=0]):Prop=>{
    const len=Math.hypot(nx,1,nz);
    return {kind:'rock',variant,x:lip.x+u*scale,y:y*scale,z:lip.z+v*scale,scale:size*scale,rotation,
      normal:[nx/len,1/len,nz/len]};
  }));
}

export function vaults(c:Cove):Prop[]{
  if(c.scale<=.7)return [];
  return beds.map(([east,inland,y,variant,size,rotation,nx=0,nz=0])=>{
    const len=Math.hypot(nx,1,nz),s=c.scale;
    return {kind:'rock',variant,x:c.x+s*east,y:y*s,z:c.z-inland*s,scale:size*s,rotation,
      normal:[nx/len,1/len,nz/len]};
  });
}

/** Taper the approach and the back wall smoothly into the native height
 * field. Keep a gentle grade so the gallery is walkable on 2 m triangles. */
export function galleryFloor(u:number,v:number,h:number){
  const lip=smooth(52,70,u)*(1-smooth(92,100,u));
  const du=u-83,mid=187+.58*Math.sin(du*.26);
  const width=3.12+1.6*clamp(1-du*du/87,0,1);
  const floor=12.95+.026*(u-68)+.12*Math.sin(u*.39)+.05*Math.cos(v*.8);
  return lerp(h,floor,lip*(1-smooth(width,width+3.45,Math.abs(v-mid))));
}

/** Daylight runs out at the lip. Damp seams collect in the middle and
 * scree banks build against either side of the gallery. Preserve the same
 * layer weights in the original terrain and in any subsequently dug face. */
export function galleryMaterials(c:Cove,x:number,z:number,seed:number,w:SurfaceSample['weights']){
  const u=(x-c.x)/c.scale,v=(c.z-z)/c.scale;
  if(u<56||u>99||Math.abs(v-187)>9)return;
  const age=smooth(56,69,u)*(1-smooth(93,99,u))*(1-smooth(4.5,9,Math.abs(v-187)));
  if(age<.001)return;
  const pocket=noise(u*.24,v*.42,seed+207);
  const channel=1-smooth(.6,2.4,Math.abs(v-187+1.15*Math.sin(.53*u)+pocket));
  const stone=.24+.34*smooth(1.7,5.5,Math.abs(v-187))+.11*pocket;
  const mud=.065+.19*channel;
  const moss=Math.min(1-stone-mud,.14*(1-smooth(69,83,u))*(.5+.5*pocket));
  for(let i=0;i<8;i++)w[i]*=1-age;
  w[3]+=age*stone;w[4]+=age*mud;w[5]+=age*(1-stone-mud-moss);w[6]+=age*moss;
}
export function galleryDebris(c:Cove,seed:number,x0:number,z0:number,extent:number,
    sample:(x:number,z:number)=>SurfaceSample,props:Prop[]){
  if(c.scale<=.7||x0+extent<c.x+61*c.scale||x0>c.x+96*c.scale||
     z0+extent<c.z-194*c.scale||z0>c.z-180*c.scale)return;
  for(let i=0;i<126;i++){
    const r=(j:number)=>hash(i,j,seed+2793);
    const u=61+32*r(0),d=(.25+3.99*Math.sqrt(r(1)))*(i%2?1:-1);
    const x=c.x+c.scale*u,z=c.z-c.scale*(187+d);
    if(x<x0||x>=x0+extent||z<z0||z>=z0+extent)continue;
    const s=sample(x,z);
    if(s.normal[1]<.69)continue;
    const green=u<74&&r(3)>.32,mushroom=u>71&&u<82&&r(3)<.24;
    const variant=green?r(4)<.42?13:15:mushroom?r(4)<.28?25:26:[0,1,2,4][i%4];
    const scale=green||mushroom?.58+r(5)*.81:.034+r(5)**2*(Math.abs(d)>1.85?.295:.097);
    props.push({kind:green||mushroom?'grass':'pebble',x,y:s.height-.025,z,variant,scale,rotation:r(6)*Math.PI*2,normal:s.normal});
  }
}
