import type {Cove} from './landforms';
import {lerp,noise,smooth} from './noise';
import type {WaterSample} from './water';

export interface SpringRow {
  x:number; z:number; level:number; width:number; depth:number;
  phase:number; flow:[number,number]; slope:number; aeration:number; mouth:number;
}
export interface Cascade {
  lip:SpringRow; pool:SpringRow; run:number; height:number;
}
// Local metres east, north, water elevation, half width, depth. Adjacent
// reaches meet at the same cliff edge at *different* elevations. Only the
// horizontal sections can support swimming beneath a falling sheet.
type Station=[number,number,number,number,number];
const profile:Station[][]=[
  [[-12,239,0,10,2.4],[4,239,0,9,2.1],[12,238,.18,7,1.56],[23,235,.73,5.3,1.21],
    [36,239,1.76,6.6,1.7],[51,237,3.54,4.6,1.12],[64,243,4.69,6.4,1.75],
    [74,246,5.04,8,2.8],[84,246,5.1,8.7,3.2],[88,246,5.1,4.5,2.4]],
  [[88,246,11.35,4.5,1.28],[96,245,12.42,6.6,1.9],[104,243,13,9.3,2.65],
    [113,246,13.16,12.6,4.28],[121,246,13.18,11.2,4.3],[127,246,13.18,5.6,2.5]],
  [[127,246,25.55,5.6,1.55],[135,247,26.21,6.4,1.96],[146,255,27.28,5.4,1.41],
    [158,267,29.52,4.8,1.23],[169,272,30.77,6.7,2.05],[179,270,31.12,8.6,2.8],
    [188,270,31.12,6.6,1.32],[194,270,31.12,4,-1.6]]
];
const first=profile[0][0][0],last=profile.at(-1)!.at(-1)![0];

/** One narrow fault-fed stream. A metre-spaced lookup doubles as the mesh
 * control net, so near and distant tiles, edits and the server agree. */
export class Spring {
  readonly reaches:SpringRow[][]=[];
  readonly falls:Cascade[]=[];
  private readonly intervals:{a:SpringRow;b:SpringRow}[]=[];
  constructor(private readonly c:Cove,seed:number){
    const s=c.scale;
    let phase=0;
    for(const stations of profile){
      const rows:SpringRow[]=[];
      for(let i=1;i<stations.length;i++){
        const a=stations[i-1],b=stations[i];
        for(let u=a[0]+(i===1?0:1);u<=b[0];u++){
          const t=(u-a[0])/(b[0]-a[0]),bend=smooth(0,1,t);
          const z=c.z-s*(lerp(a[1],b[1],bend)+(noise(u*.077,1,seed+2568)-.5)*2.1);
          const level=s*lerp(a[2],b[2],t);
          const width=s*lerp(a[3],b[3],bend)*(.89+.22*noise(u*.13,3,seed+2569));
          const depth=s*lerp(a[4],b[4],bend),p=rows.at(-1);
          if(p)phase-=Math.hypot(s,z-p.z);
          rows.push({x:c.x+s*u,z,level,width,depth,phase,flow:[-1,0],slope:0,aeration:0,mouth:1-smooth(5,20,u)});
        }
      }
      const below=this.reaches.at(-1);
      if(below){
        const lip=rows[0],pool=below.at(-1)!,height=lip.level-pool.level,run=Math.sqrt(3.12*s*height);
        this.falls.push({lip,pool,height,run});
        for(const p of below)p.aeration=1-smooth(run*.24,run*1.56,Math.abs(p.x-lip.x+run));
      }
      for(let j=0;j<rows.length;j++){
        const p=rows[j],a=rows[Math.max(j-1,0)],b=rows[Math.min(j+1,rows.length-1)];
        const len=Math.hypot(b.x-a.x,b.z-a.z);
        p.flow=[(a.x-b.x)/len,(a.z-b.z)/len];
        p.slope=(b.level-a.level)/len;
        if(j)this.intervals.push({a:rows[j-1],b:p});
      }
      this.reaches.push(rows);
    }
  }
  sample(x:number,z:number,ground?:number):WaterSample|null{
    const c=this.c,s=c.scale;
    if(x<c.x+first*s||x>=c.x+last*s||z<c.z-303*s||z>c.z-206*s)return null;
    const u=(x-c.x)/s,slot=Math.floor(u-first+1e-8);
    const interval=this.intervals[slot];
    if(!interval)return null;
    const {a,b}=interval,t=Math.max(0,(x-a.x)/s);
    const distance=Math.abs(z-lerp(a.z,b.z,t)),width=lerp(a.width,b.width,t);
    if(distance>width+14*s)return null;
    const level=lerp(a.level,b.level,t);
    const fit=smooth(first,4,u)*(1-smooth(189,last,u));
    const bank=fit*(1-smooth(width,width+14*s,distance));
    if(bank<=0)return null;
    const ratio=distance/width,depth=lerp(a.depth,b.depth,t);
    // Flare into a shallow gravel shelf. A little extra height at the
    // ribbon edge buries the seam even on the two metre terrain grid.
    let bed=level+lerp(-depth,1.16*s,smooth(.21,.98,ratio))+Math.max(0,distance-width)*.23;
    for(const {lip,run,height} of this.falls){
      if(x<lip.x&&x>lip.x-run){
        const cliff=1-smooth(.03,.81,(lip.x-x)/run);
        const ridge=level+height+lerp(-lip.depth,1.16*s,smooth(.21,.98,distance/lip.width))+Math.max(0,distance-lip.width)*.23;
        bed=lerp(bed,ridge,cliff);
      }
    }
    const flow:[number,number]=[lerp(a.flow[0],b.flow[0],t),lerp(a.flow[1],b.flow[1],t)];
    return {spring:true,level,bank,bed:ground===undefined?bed:lerp(ground,bed,bank),
      shore:Math.max(0,1-ratio),kind:'river',flow};
  }
}
