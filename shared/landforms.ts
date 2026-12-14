import {galleryFloor} from './vaults';
import {clamp,fbm,hash,lerp,noise,smooth} from './noise';

export interface Cove {x:number;z:number;scale:number}
const sq=(x:number)=>x*x;

export const coveOutcrops:ReadonlyArray<readonly [number,number,number,number,number]>=[
  [-4.7,-5.7,1,.97,.26],[-6.58,-6.8,2,1.08,-.32],[-3.65,-6.76,4,.58,1.08],
  [-8.27,-11.93,7,1.21,.85],[-11.26,-11.28,5,.54,.79],
  [5.82,-5.08,7,.99,1.35],[6.76,-4.12,2,.55,.44],[6.83,-7.42,3,.78,-.77],
  [16.95,-34.2,9,2.38,.13],[14.84,-33.5,4,.93,.80],[13.31,-34.62,1,.94,-.65],
  [-1.13,-26.44,2,.95,.94],[1.22,-28.33,1,.62,.18],[.94,-26.29,11,.69,2.74],
  [2.26,-74.7,9,2.48,1.99],[6.17,-74.91,7,1.62,2.34],[3.75,-77.12,4,.95,1.04],
];

/** Relief for new saves. East is +x, inland at the cove is -z. The starter
 * valley is placed on the seed's own coastline, with real navigable water
 * between the peninsula and the fractured pillars. Every height is continuous
 * and sampled in world space, independently of tile ownership and LOD. */
export class IslandRelief {
  readonly cove:Cove;
  readonly shelf:number;
  readonly landing:[number,number];
  private readonly shoulders:{x:number;z:number;w:number;h:number;depth:number}[];
  constructor(readonly seed:number,size:number,baseCoast:(x:number,z:number)=>number){
    const x=size*.08,scale=clamp(size/4200,.028,1);
    let lo=0,hi=size*.5;
    for(let i=0;i<32;i++){
      const m=(lo+hi)*.5;
      if(baseCoast(x,m)>0)lo=m;else hi=m;
    }
    const z=(lo+hi)*.5;
    this.cove={x,z,scale};this.shelf=clamp(size/12288,.08,1.35);
    this.landing=[x,z-64*scale];
    // Multiple overlapping glacial shoulders, with a continuous saddle
    // between peaks and the river plain at their foot.
    this.shoulders=Array.from({length:8},(_,i)=>({
      x:(i-3.1)*285+hash(i,1,seed+2311)*107,z:1220+hash(i,2,seed+2312)*440,
      w:330+hash(i,3,seed+2313)*240,h:360+hash(i,4,seed+2314)*260,
      depth:530+hash(i,5,seed+2315)*326
    }));
  }
  /** Unobstructed passage for the flooded arch and gallery. */
  nearVault(x:number,z:number,margin=0){
    const c=this.cove;
    if(c.scale<=.7||Math.abs(x-c.x)>110+margin)return false;
    const u=(x-c.x)/c.scale,v=(c.z-z)/c.scale;
    return Math.max(Math.abs(u-82)-17,Math.abs(v-187)-7)<margin||
      Math.max(Math.abs(u+10)-14,Math.abs(v-157)-7)<margin;
  }
  /** A worn trail follows the rim of the cove from the landing. Coordinates
   * are independent of tile residency and shared by planting and rendering. */
  trailDistance(x:number,z:number){
    const c=this.cove;
    if(c.scale<.70||Math.abs(x-c.x)>96)return Infinity;
    const t=(c.z-z)/c.scale-64;
    if(t< -32||t>328)return Infinity;
    const u=.115*t+1.9*Math.sin(.149*t)+1.4*Math.sin(.044*t)+24*smooth(38,97,t)-18*smooth(157,226,t);
    return Math.hypot((x-c.x)-u*c.scale,Math.max(0,-25-t,t-322));
  }
  /** Signed metres from the folded outer shore. */
  coast(x:number,z:number,old:number):number{
    const c=this.cove,s=this.shelf,dx=x-c.x,dz=c.z-z;
    const local=Math.max(Math.abs(dx),Math.abs(dz-90*c.scale));
    if(Math.abs(old)>475*s && local>540*c.scale)return old;
    const seed=this.seed;
    let d=old;
    if(Math.abs(old)<475*s){
      const warp=noise(x/(250*s),z/(250*s),seed+2261);
      const shelf=fbm(x/(112*s),z/(112*s),seed+2262,3);
      d+=((warp-.5)*122+(shelf-.5)*55)*s*(1-smooth(285*s,475*s,Math.abs(old)));
      if(old<0){
        const skerry=(shelf-.59)*245*s-Math.abs(old+124*s)*.20;
        d=Math.max(d,lerp(old,skerry,smooth(0,68*s,-old)*(1-smooth(210*s,415*s,-old))));
      }
    }
    if(local>540*c.scale)return d;
    const u=dx/c.scale,v=dz/c.scale;
    const bend=-29*Math.exp(-sq((v-58)/55))+27*Math.exp(-sq((v-228)/70));
    const ruffle=(noise(u*.029,v*.029,seed+2231)-.5)*7.5;
    const inlet=(Math.hypot((u+135-bend)/135,(v-112)/245)-1)*135;
    let foreland=Math.min(v*.88+u*.16-5,inlet)+ruffle;
    // Keep room for a first shelter on small coasts. Preserve the full-size
    // shoreline and the channel behind the landing.
    if(c.scale>=.16&&c.scale<.64){
      const landing=(8+11*c.scale)-Math.hypot(dx,(v-64)*c.scale);
      foreland=Math.max(foreland,landing/c.scale);
    }
    const coast=lerp(Math.max(foreland,this.stack(u,v)),foreland,smooth(38,70,Math.hypot(u+54,v-196)));
    return lerp(coast*c.scale,d,smooth(342,540,local/c.scale));
  }
  /** The fault runs all the way through at sea level. */
  stack(u:number,v:number):number {
    if(u< -124||u>16||v<126||v>266)return -80;
    const seam=u+54+.13*(v-196);
    const toe=1-Math.hypot((seam-.25*(v-196))/37,(v-196)/23)
      +.15*(noise(u*.075,v*.071,this.seed+2216)-.5);
    return Math.max(-80,Math.min(toe*24,(Math.abs(seam)-4.5)*3.7));
  }
  offshore(x:number,z:number,offshore:number,original:number):number{
    const c=this.cove,s=this.shelf;
    if(offshore>130*s)return original;
    const shallow=1-smooth(24*s,130*s,offshore);
    const step=.14+.095*noise(x/(42*s),z/(42*s),this.seed+2319);
    const cove=1-smooth(340,480,Math.max(Math.abs(x-c.x),Math.abs(z-c.z))/c.scale);
    // Keep an inlet between low-tide shoals, deep enough to swim.
    return lerp(original,-offshore*step*(1+cove*.22),shallow);
  }
  height(x:number,z:number,inland:number,base:number):number{
    const c=this.cove,s=this.shelf,seed=this.seed;
    const u=(x-c.x)/c.scale,v=(c.z-z)/c.scale;
    let h=base;
    if(inland<650*s){
      const rock=smooth(.56,.78,fbm(x/(790*s),z/(790*s),seed+2282,3));
      const b=(noise(x/(58*s),z/(58*s),seed+2275)-.5);
      const dune=Math.max(0,1.7+b*2.9)*s*smooth(0,32*s,inland)*(1-smooth(54*s,163*s,inland));
      const cliff=rock*s*(26+11*b+19*noise(x/(143*s),z/(143*s),seed+2276))*smooth(1,34*s,inland);
      h+=(dune+cliff)*(1-smooth(120*s,650*s,inland));
    }
    const local=Math.max(Math.abs(u),Math.abs(v-95));
    if(local<500){
      const shore=inland/c.scale;
      const stacks=this.stack(u,v);
      const rough=noise(u*.036,v*.036,seed+2317)-.5;
      const upland=smooth(7,70,shore);
      const heath=2.2*(1-Math.exp(-shore*.062))
        +upland*(6+rough*2.5+4*noise(u/72,v/74,seed+2229));
      const cliff=smooth(30,165,Math.abs(u-5))*smooth(2,70,shore)*(23+rough*5+12*noise(u/84,v/93,seed+2279));
      let coveland=heath+cliff;
      if(stacks>0){
        const seam=u+54+.13*(v-196);
        const rock=Math.abs(noise(u*.17,v*.073,seed+2217)-.5);
        // Uneven beds of fractured basalt. Layering follows the tilt of the
        // formation and a low apron, so the two sides share a fault line.
        const stratum=Math.sin(.86*stacks+.23*u-.14*v);
        const peak=1.19+rough*.38+.76*rock+.13*stratum;
        const shoulder=3.5*smooth(1.7,3.8,stacks)*(1-smooth(5.2,8.4,stacks));
        const pillar=smooth(4,11,stacks)*smooth(0,8,Math.abs(seam)-4.5);
        coveland=(stacks*peak+shoulder+pillar*5)*(seam<0?1:.79);
      }
      if(c.scale>.7&&u>52&&u<100&&Math.abs(v-187)<10)coveland=galleryFloor(u,v,coveland);
      h=lerp(coveland*c.scale,h,smooth(320,500,local));
      if(c.scale>=.16){
        const radius=4.9+2.35*c.scale;
        const distance=Math.hypot(.93*u,v-64)*c.scale;
        if(distance<radius*3.1){
          const shoulder=1-smooth(radius,3.1*radius,distance);
          const roll=.082*Math.sin(u*c.scale*.40)+.038*Math.sin(v*c.scale*.65);
          const bench=(5.9+.011*(v-64)+.013*u)*c.scale+roll;
          h=lerp(h,bench,shoulder*smooth(0,2.4+5.1*c.scale,inland));
        }
      }
    }
    if(v>330&&v<2590&&Math.abs(u)<1670)h+=this.massif(u,v)*(.23+.45*smooth(.28,.92,c.scale))*c.scale*smooth(0,70,inland/c.scale);
    // Fold ridges and branching scree into the higher mountain faces.
    if(h>110*s){
      const ridge=1-Math.abs(2*fbm(x/(229*s),z/(229*s),seed+2331,3)-1);
      const flank=1-Math.abs(2*noise(x/(71*s),z/(71*s),seed+2335)-1);
      const fold=(ridge-.57)*42+(flank-.5)*8;
      h+=fold*s*smooth(110*s,690*s,h);
    }
    return h;
  }
  private massif(u:number,v:number){
    const warp=(fbm(u/292,v/325,this.seed+2221,3)-.5)*134;
    let peak=0;
    for(const p of this.shoulders){
      const dx=(u+warp-p.x)/p.w,dz=(v+warp*.56-p.z)/p.depth;
      const d=Math.hypot(dx,dz);
      if(d<1.6){
        const k=Math.max(0,1-d*.64);
        const h=p.h*k*k*(.83+.17*k);
        // Smooth maximum along the saddles.
        peak=Math.max(peak,h)+Math.max(0,23-Math.abs(peak-h))**2/92;
      }
    }
    const flutes=Math.abs(fbm((u+warp*.65)/162,v/473,this.seed+2223,3)*2-1);
    const ribs=Math.abs(noise((u+v*.25)/69,v/130,this.seed+2226)*2-1);
    return peak*(1.055-flutes*.28-ribs*.055)*smooth(330,690,v)*(1-smooth(2130,2590,v))*(1-smooth(1190,1670,Math.abs(u)));
  }
}
