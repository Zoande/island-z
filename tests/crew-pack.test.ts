import {describe,expect,it} from 'vitest';
import {CrewEncoder,readCrew} from '../shared/crew-pack';
import {encodeMessage,decodeMessage,packLook,packPose,unpackPose,type PlayerPose} from '../shared/network';

const throughSocket=<T>(value:T):T=>decodeMessage(encodeMessage(value));
function position(i:number,t=0):PlayerPose{
  return packPose({
    id:'island-survivor-'+i,nickname:'Álva 星 '+i,
    state:{feet:[-899999.998+i+t,.003-t*.312,49999999.778-t*.25],velocity:[-t*.374,.07,.45],
      grounded:t===0,posture:t<.4?'stand':'crawl',respawns:i},
    swimming:t>.4,tool:'shovel',swing:t?3:1,look:packLook(.8+t*.05,-.3)
  });
}

describe('nearby player snapshots',()=>{
  it('resolves two lost frames, a reordered spatial query and a return to the anchor without drift',()=>{
    const stream=new CrewEncoder();
    const start=[position(0),position(1)],key=throughSocket(stream.pack(start));
    expect(readCrew(key.roster,key.motion)).toEqual(start);
    stream.pack([position(1,.1),position(0,.1)]);
    stream.pack([position(0,.35),position(1)]);
    const update=throughSocket(stream.pack([position(1),position(0,1.127)]));
    expect(update.roster).toBeUndefined();
    const [walker,still]=readCrew(key.roster,update.motion);
    expect(still).toEqual(start[1]);
    const a=unpackPose(walker),b=unpackPose(position(0,1.127));
    expect({...a,state:undefined}).toEqual({...b,state:undefined});
    expect(a.state.posture).toBe('crawl');expect(a.state.grounded).toBe(false);
    for(let k=0;k<3;k++){
      expect(Math.abs(a.state.feet[k]-b.state.feet[k])).toBeLessThan(.001);
      expect(Math.abs(a.state.velocity[k]-b.state.velocity[k])).toBeLessThan(.002);
    }
    const back=throughSocket(stream.pack(start));
    expect(back.motion.rows).toHaveLength(0);
    expect(readCrew(key.roster,back.motion)).toEqual(start);
  });
  it('refreshes for membership, teleports, respawns and seats, rejecting stale and malformed rows',()=>{
    const stream=new CrewEncoder();
    const seated=position(2);seated[6]=[4,5,6,.86,1];
    const revived=position(2);revived[5]++;
    let generation=0;
    for(const poses of [[],[position(1)],[position(2)],[position(2,100)], [seated],[revived],[]]){
      const {roster,motion}=throughSocket(stream.pack(poses));
      expect(roster?.generation).toBe(++generation);
      expect(readCrew(roster,motion)).toEqual(poses);
      expect(()=>readCrew(roster,{...motion,roster:generation-1})).toThrow();
      expect(()=>readCrew(roster,{...motion,rows:new Int16Array(2)})).toThrow();
    }
    const {roster,motion}=stream.pack([position(1),position(2)]);
    const duplicate=new Int16Array(18);
    expect(()=>readCrew(roster,{...motion,rows:duplicate})).toThrow();
    duplicate[0]=4;
    expect(()=>readCrew(roster,{...motion,rows:duplicate})).toThrow();
  });
  it('fits a moving crowd of 31 in one small packet and spends no rows on unchanged peers',()=>{
    const stream=new CrewEncoder(),crowd=Array.from({length:31},(_,i)=>position(i));
    stream.pack(crowd);
    expect(encodeMessage(stream.pack(crowd).motion).length).toBeLessThan(64);
    const motion=stream.pack(crowd.map((_,i)=>position(i,.5))).motion;
    expect(encodeMessage(motion).length).toBeLessThan(630);
  });
});
