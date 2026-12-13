import {quat,vec3} from 'gl-matrix';
import {outfitIndex,type Joint} from './survivor-geometry';
import type {RemotePlayer} from './remote-player-timeline';
import {swingInterval} from '../shared/tools';
import type {Point3} from '../shared/rocks';

type Animator={time:number;stride:number;walk:number;swing:number;strike:number;row:number;feet:Point3;respawns?:number};
const clamp=(n:number,lo=0,hi=1)=>Math.max(lo,Math.min(hi,n));
const tau=2*Math.PI;
const turn=(base:quat,x:number,z=0)=>{
  const q=quat.rotateX(quat.create(),base,x);
  return z?quat.rotateZ(q,q,z):q;
};
// Always subtract the eye in double precision before constructing a GPU matrix.
function follow(base:vec3,q:quat,x:number,y:number,z:number){
  const v=vec3.transformQuat(vec3.create(),[x,y,z],q);
  return vec3.add(v,base,v);
}
export type PosePart=(joint:Joint,instance:Float32Array)=>void;

/** Articulated limbs, each instanced once per mesh across all nearby players.
 * Gait phase follows interpolated travel rather than wall time. A delayed or
 * frozen snapshot therefore can't keep running on the spot. */
export class SurvivorAnimation {
  private players=new Map<string,Animator>();
  private transform=new Float32Array(11);
  prune(present:ReadonlySet<string>){
    for(const id of this.players.keys())if(!present.has(id))this.players.delete(id);
  }
  pose(p:RemotePlayer,eye:ArrayLike<number>,now:number,far:boolean,draw:PosePart){
    let a=this.players.get(p.id);
    const counter=p.swing??0;
    if(!a||p.respawns!==a.respawns||now<a.time||now-a.time>.7){
      const row=outfitIndex(p.id);
      a={time:now,stride:row*2.7,walk:0,swing:counter,strike:-Infinity,row,feet:[...p.feet],respawns:p.respawns};
      this.players.set(p.id,a);
    }
    const dt=now-a.time;
    const dx=p.feet[0]-a.feet[0],dz=p.feet[2]-a.feet[2];
    const distance=Math.min(Math.hypot(dx,dz),dt*12);
    const speed=Math.hypot(p.velocity?.[0]??0,p.velocity?.[2]??0);
    const seated=p.rest?.kind==='sit',lying=p.rest?.kind==='lie';
    const yaw=p.rest?.yaw??p.yaw??(speed>.05?Math.atan2(p.velocity![0],-p.velocity![2]):0);
    const backwards=dx*Math.sin(yaw)-dz*Math.cos(yaw)<0;
    const crawling=p.posture==='crawl',crouching=p.posture==='crouch',swim=!!p.swimming;
    a.stride=(a.stride+distance*(backwards?-1:1)*(crawling?4.6:crouching?3.7:Math.max(1.75,3.8-speed*.26)))%tau;
    a.walk+=(clamp(distance/Math.max(.001,dt)/(crawling?1:crouching?1.7:4))-a.walk)*(1-Math.exp(-dt*17));
    if(a.swing!==counter){a.swing=counter;a.strike=now;}
    a.time=now;a.feet[0]=p.feet[0];a.feet[1]=p.feet[1];a.feet[2]=p.feet[2];
    const {row,walk,stride}=a;
    const part=(key:Joint,v:vec3,q:quat,scale=1)=>{
      const m=this.transform;
      m[0]=v[0];m[1]=v[1];m[2]=v[2];m[3]=scale;
      m[4]=q[0];m[5]=q[1];m[6]=q[2];m[7]=q[3];m[8]=row;m[9]=0;m[10]=1;
      draw(key,m);
    };
    const f=clamp((now-a.strike)*1000/swingInterval(p.tool));
    const swing=Math.sin(Math.PI*f);
    const airborne=p.grounded===false&&!swim;
    const phase=Math.sin(stride)*walk,run=clamp((speed-4)/5);
    const breath=Math.sin(now*2.8+row)*.009;
    const root=quat.setAxisAngle(quat.create(),[0,1,0],-yaw);
    const h=p.rest?0:swim?1.11:crawling?.452:crouching?.61:1.024-phase*phase*(.094+.061*run);
    const anchor=p.rest?.position??p.feet;
    const hips=vec3.fromValues(anchor[0]-eye[0],anchor[1]-eye[1]+h,anchor[2]-eye[2]);
    const lean=seated?.049:lying?1.404:swim?-1.14:crawling?-1.29:crouching?-.841:-.034-walk*(.09+.15*run);
    const spine=turn(root,lean+breath-.14*swing,-.045*phase);
    quat.rotateY(spine,spine,.164*phase-.28*swing);
    const neck=follow(hips,spine,0,.72,0);
    const head=turn(root,lying?1.044:clamp((p.pitch??0)*.62,-.51,.64)+(crawling||swim?-.58:crouching?-.25:0)+breath);
    if(seated&&p.yaw!==undefined){
      const offset=p.yaw-yaw;
      quat.rotateY(head,head,-clamp(Math.atan2(Math.sin(offset),Math.cos(offset)),-.98,.98));
    }
    part(p.rest?'rest-coat':'coat',hips,spine);
    part('head',neck,head);
    for(const side of [-1,1]){
      const leg=phase*side;
      const lift=walk*Math.max(0,side*Math.cos(stride)*(backwards?-1:1));
      let thighAngle:number,shinAngle:number,footAngle=0;
      if(seated){thighAngle=1.375;shinAngle=.172;}
      else if(lying){thighAngle=1.95;shinAngle=1.206;footAngle=1.62;}
      else if(swim){thighAngle=-1.24+.32*leg;shinAngle=-1.49+.26*leg;footAngle=-1.95;}
      else if(crawling){
        thighAngle=.835+leg*.091;
        shinAngle=-1.79+.046*leg-lift*.122;
        footAngle=-1.93;
      }else if(airborne){
        thighAngle=.62+.398*side;shinAngle=-.58+side*.22;footAngle=-.41;
      }else{
        // Solve the hip/knee triangle to plant the stance foot at ground
        // height. The opposing ankle lifts through the forward stride.
        const reach=crouching?leg*.215-.095:leg*(.396+.111*run);
        const drop=h-.1-lift*(crouching?.087:.146+run*.12);
        const d=Math.min(.93,Math.hypot(reach,drop));
        const incline=Math.atan2(reach,drop);
        thighAngle=incline+Math.acos(clamp((d*d+.48**2-.45**2)/(.96*d),-1,1));
        shinAngle=incline-Math.acos(clamp((d*d+.45**2-.48**2)/(.9*d),-1,1));
        footAngle=lift*(.41*leg-.065);
      }
      const hip=follow(hips,root,side*.132,0,0);
      const thigh=turn(root,thighAngle,side*.026),shin=turn(root,shinAngle);
      const knee=follow(hip,thigh,0,-.48,0);
      part('leg',hip,thigh);
      part('shin',knee,shin);
      part('boot',follow(knee,shin,0,-.45,0),turn(root,footAngle));
      const working=side===1&&!!p.tool&&!swim&&!p.rest;
      let armAngle=-leg*.571-.156,forearmAngle=.224-leg*.5,spread=.126;
      if(seated){armAngle=.29;forearmAngle=1.25;spread=.106;}
      else if(lying){armAngle=-1.42;forearmAngle=-1.21;spread=.103;}
      else if(swim){
        armAngle=1.03+Math.sin(stride+side*1.57)*.911;
        forearmAngle=1.4+leg*.638;spread=.86;
      }else if(crawling){
        armAngle=-.415-.29*leg;forearmAngle=1.151-.13*leg;spread=.25;
      }else if(working){
        armAngle=.16+.18*leg+swing*1.26;
        forearmAngle=1.06+.087*leg+swing*.913;spread=.23;
      }else if(crouching){armAngle=.31-.42*leg;forearmAngle=1.073-.32*leg;}
      else if(airborne){armAngle=.391;forearmAngle=1.013;spread=.673;}
      else if(side===1){armAngle+=swing*.61;forearmAngle+=swing*.975;}
      const shoulder=follow(hips,spine,.259*side,.527,0);
      const upper=turn(root,armAngle,side*spread),forearm=turn(root,forearmAngle,-side*.079);
      const elbow=follow(shoulder,upper,0,-.38,0);
      part('arm',shoulder,upper);
      part('sleeve',elbow,forearm);
      if(working&&p.tool&&!far){
        const hand=follow(elbow,forearm,0,-.414,0);
        const tool=turn(root,-.79+Math.sin(tau*f)*swing*1.18-.64*swing,.22);
        quat.rotateY(tool,tool,-Math.PI/2);
        part(p.tool,hand,tool,1.22);
      }
    }
  }
}
