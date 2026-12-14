import type {RestPose} from '../shared/rest';
import type {ToolId} from '../shared/tools';
export type RemotePosture='stand'|'crouch'|'crawl';
export interface RemotePlayer {id:string;nickname:string;feet:[number,number,number];posture?:RemotePosture;respawns?:number;velocity?:[number,number,number];grounded?:boolean;yaw?:number;pitch?:number;swimming?:boolean;swing?:number;tool?:ToolId;rest?:RestPose}
interface Frame {time:number;arrived:number;players:RemotePlayer[]}
const MAX_EXTRAPOLATION_MS=100;

/** Buffers server-timed player snapshots and increases its delay when arrivals jitter. */
export class RemotePlayerTimeline {
  private frames:Frame[]=[];
  private jitter=0;
  private previous?:Frame;
  private playback?:number;
  private lastSampleAt?:number;
  reset(){this.frames=[];this.previous=undefined;this.jitter=0;this.playback=undefined;this.lastSampleAt=undefined;}
  get delayMs(){return Math.max(100,Math.min(250,100+this.jitter*2));}
  push(time:number,arrived:number,players:RemotePlayer[]){
    const frame={time,arrived,players};
    const last=this.frames[this.frames.length-1];
    if(last&&time<last.time)return;
    if(this.previous){
      const transitChange=Math.abs((arrived-this.previous.arrived)-(time-this.previous.time));
      this.jitter=this.jitter*.8+transitChange*.2;
    }
    this.previous=frame;
    if(last&&time===last.time)this.frames[this.frames.length-1]=frame;
    else this.frames.push(frame);
    while(this.frames.length>20)this.frames.shift();
  }
  sample(now:number):RemotePlayer[]{
    if(!this.frames.length)return [];
    const latest=this.frames[this.frames.length-1],desired=Math.min(latest.time+MAX_EXTRAPOLATION_MS,latest.time+Math.max(0,now-latest.arrived)-this.delayMs);
    if(this.playback===undefined)this.playback=desired;
    else this.playback+=Math.min(Math.max(0,desired-this.playback),Math.max(0,now-(this.lastSampleAt??now))*1.25);
    this.lastSampleAt=now;
    const target=this.playback;
    let from=this.frames[0],to=latest;
    if(target>latest.time)from=this.frames[Math.max(0,this.frames.length-2)];
    for(let i=1;i<this.frames.length;i++)if(this.frames[i].time>=target){from=this.frames[i-1];to=this.frames[i];break;}
    const amount=Math.max(0,Math.min(1,(target-from.time)/Math.max(1,to.time-from.time)));
    const byId=new Map(from.players.map(p=>[p.id,p]));
    return to.players.map(player=>{
      const found=byId.get(player.id),prior=found??player;
      const displacement=Math.hypot(...player.feet.map((value,i)=>value-prior.feet[i]));
      if(!found||player.respawns!==undefined&&prior.respawns!==undefined&&player.respawns!==prior.respawns||displacement>16)return player;
      if(target>latest.time&&player.velocity){
        const ahead=Math.min(MAX_EXTRAPOLATION_MS,target-latest.time)/1000;
        return {...player,feet:player.feet.map((value,i)=>value+(i===1&&player.grounded?0:player.velocity![i])*ahead) as [number,number,number]};
      }
      const result={...player,feet:player.feet.map((value,i)=>prior.feet[i]+(value-prior.feet[i])*amount) as [number,number,number]};
      if(prior.yaw!==undefined&&player.yaw!==undefined){
        const angle=player.yaw-prior.yaw;
        result.yaw=prior.yaw+Math.atan2(Math.sin(angle),Math.cos(angle))*amount;
        result.pitch=(prior.pitch??0)*(1-amount)+(player.pitch??0)*amount;
      }
      return result;
    });
  }
}
