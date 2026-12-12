import {quat,vec3} from 'gl-matrix';
import {swingInterval,type WorkTool} from '../shared/tools';
import type {Point3} from '../shared/rocks';
import type {Resource} from '../shared/inventory';
import type {PlayerCamera} from './camera';

type Chip={material:Resource;start:number;life:number;origin:Point3;v:Point3;size:number;spin:number};
export const chipLimit=48;
const damp=(t:number)=>t*t*(3-2*t);
const clamp=(t:number)=>Math.max(0,Math.min(1,t));

/** Camera-relative tool pose and short-lived world-space fragments. Effects
 * never enter terrain, collision, saves or the network queue. */
export class WorkEffects {
  tool:WorkTool='hands';
  private previous:WorkTool='hands';
  private equipped=-Infinity;
  private swing=-Infinity;
  private fragments:Chip[]=[];
  private transforms=new Map<Resource,Float32Array>();
  private counts=new Map<Resource,number>();
  private transform=new Float32Array(11);
  onAction?:(kind:'creak'|'bell'|'pack')=>void;
  onSound?:(material:Resource,seed:number,repair:boolean)=>void;

  strike(point:Point3,direction:Point3,material:Resource,seed:number,repair=false,now=performance.now()){
    this.swing=now;
    this.onSound?.(material,seed,repair);
    let s=seed|0;
    const random=()=>((s=Math.imul(s,1664525)+1013904223)|0)>>>0;
    const unit=()=>random()/4294967296;
    const origin=point.map((v,i)=>v-direction[i]*.05) as Point3;
    const amount=repair?5:this.tool==='hands'?7:material==='sand'?18:13;
    for(let i=0;i<amount;i++){
      const a=unit()*2*Math.PI,speed=.45+unit()*1.45;
      const v:Point3=[Math.cos(a)*speed-direction[0]*.85,unit()*1.9+.38-direction[1]*.8,Math.sin(a)*speed-direction[2]*.85];
      this.fragments.push({origin,material,start:now,life:.23+unit()*.32,v,spin:(unit()-.5)*36,size:(.009+unit()*.032)*(material==='sand'?.6:1)});
    }
    if(this.fragments.length>chipLimit)this.fragments.splice(0,this.fragments.length-chipLimit);
  }
  chips(now:number,camera:ArrayLike<number>){
    this.counts.clear();
    let alive=0;
    for(const chip of this.fragments){
      const t=(now-chip.start)*.001;
      if(t>=chip.life)continue;
      this.fragments[alive++]=chip;
      const m=chip.material;
      if(!this.transforms.has(m))this.transforms.set(m,new Float32Array(11*chipLimit));
      const n=this.counts.get(m)??0;
      const q=quat.fromEuler(quat.create(),t*chip.spin*54,t*chip.spin*32,t*chip.spin*27);
      const {origin:p,v}=chip;
      this.transforms.get(m)!.set([p[0]+v[0]*t-camera[0],p[1]+v[1]*t-6.2*t*t-camera[1],p[2]+v[2]*t-camera[2],
        chip.size*clamp((chip.life-t)/.11),q[0],q[1],q[2],q[3],1,0,1],11*n);
      this.counts.set(m,n+1);
    }
    this.fragments.length=alive;
    return Array.from(this.counts,([material,count])=>({material,count,instances:this.transforms.get(material)!.subarray(0,count*11)}));
  }
  pose(camera:Pick<PlayerCamera,'yaw'|'pitch'|'character'>,aspect:number,now:number) {
    const tool=this.tool;
    if(tool!==this.previous){this.previous=tool;this.equipped=now;}
    if(tool==='hands')return;
    const lift=damp(clamp((now-this.equipped)/220));
    const t=clamp((now-this.swing)/swingInterval(tool));
    const chop=tool==='axe'||tool==='hatchet';
    const thrust=t<.18?damp(t/.18):1-damp(clamp((t-.18)/.77));
    const recoil=Math.sin(t*Math.PI*2)*Math.sin(t*Math.PI);
    const v=camera.character.velocity,motion=Math.min(1,Math.hypot(v[0],v[2])*.23);
    const sway=.003*Math.sin(now*.0021)+.012*motion*Math.sin(now*.012);
    const bob=.004*Math.cos(now*.0029)+.013*motion*Math.sin(now*.024);
    const pivot=vec3.fromValues((.255+sway-.138*thrust)*Math.min(1,aspect*.64),
      -.181+bob-(1-lift)*.33+.076*thrust-.035*recoil,-.407-.19*thrust);
    // Rotate the rigid tool from the wrist, then transform from view to world.
    const view=quat.rotateY(quat.create(),quat.create(),-camera.yaw);
    quat.rotateX(view,view,camera.pitch);
    vec3.transformQuat(pivot,pivot,view);
    const local=quat.fromEuler(quat.create(),
      (tool==='shovel'?-58:-51)-25*thrust-8*recoil,
      (chop?8:-11)+(chop?26:9)*thrust,
      -17+(chop?36:20)*thrust+120*sway);
    const q=quat.multiply(quat.create(),view,local);
    this.transform.set([pivot[0],pivot[1],pivot[2],1,q[0],q[1],q[2],q[3],1,0,1]);
    return this.transform;
  }
}
