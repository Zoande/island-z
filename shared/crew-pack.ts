import type {PlayerPose} from './network';
import type {Point3} from './rocks';

/** A roster is sent reliably on join, leave, a seat change or a long move.
 * Position and velocity changes always refer to it. A congested socket may
 * skip any number of intermediate movement snapshots without losing a step. */
export interface Roster {type:'roster';generation:number;poses:PlayerPose[]}
export interface MotionRows {roster:number;rows:Int16Array}
const positionScale=512,velocityScale=256,stride=9;
const empty=new Int16Array(0);
const compatible=(a:PlayerPose,b:PlayerPose)=>
  a[1]===b[1]&&a[5]===b[5]&&(!a[6]?!b[6]:!!b[6]&&a[6].every((v,k)=>v===b[6]![k]));

export class CrewEncoder {
  private generation=0;
  private baseline=new Map<string,{pose:PlayerPose;slot:number}>();
  private reset(poses:PlayerPose[]){
    this.baseline.clear();
    poses.forEach((pose,slot)=>this.baseline.set(pose[0],{pose,slot}));
    const roster:Roster={type:'roster',generation:++this.generation,poses};
    return {roster,motion:{roster:this.generation,rows:empty}};
  }
  pack(poses:PlayerPose[]):{roster?:Roster;motion:MotionRows}{
    if(!this.generation||poses.length!==this.baseline.size)return this.reset(poses);
    const rows:number[]=[];
    for(const pose of poses){
      const base=this.baseline.get(pose[0]);
      if(!base||!compatible(base.pose,pose))return this.reset(poses);
      const start=rows.length;
      let changed=pose[4]!==base.pose[4];
      rows.push(base.slot,pose[4],pose[4]>>>16);
      for(const field of [2,3] as const)for(let k=0;k<3;k++){
        const d=Math.round((pose[field][k]-base.pose[field][k])*(field===2?positionScale:velocityScale));
        if(d>32767||d< -32768)return this.reset(poses);
        if(d)changed=true;
        rows.push(d);
      }
      if(!changed)rows.length=start;
    }
    return {motion:{roster:this.generation,rows:rows.length?new Int16Array(rows):empty}};
  }
}

function offset(point:Point3,rows:Int16Array,i:number,scale:number):Point3{
  return [point[0]+rows[i]/scale,point[1]+rows[i+1]/scale,point[2]+rows[i+2]/scale];
}
export function readCrew(roster:Roster|undefined,frame:MotionRows):PlayerPose[]{
  const {rows}=frame;
  if(!roster||roster.generation!==frame.roster||!(rows instanceof Int16Array)||rows.length%stride||rows.length>roster.poses.length*stride)
    throw Error('Missing crew snapshot');
  const poses=roster.poses.slice();
  for(let i=0;i<rows.length;i+=stride){
    const index=rows[i]&65535,base=roster.poses[index];
    if(!base||poses[index]!==base)throw Error('Invalid crew index');
    const pose:PlayerPose=[base[0],base[1],offset(base[2],rows,i+3,positionScale),
      offset(base[3],rows,i+6,velocityScale),(rows[i+1]&65535)|(rows[i+2]<<16),base[5]];
    if(base[6])pose[6]=base[6];
    poses[index]=pose;
  }
  return poses;
}
