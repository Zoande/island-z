import {describe,expect,it} from 'vitest';
import {encodeMessage,decodeMessage,packPose,unpackPose,packLook,unpackLook,validLook,type PosePlayer} from '../shared/network';

describe('compact remote players',()=>{
  it('keeps large and negative coordinates, stance and motion without sending personal simulation data',()=>{
    for(const posture of ['stand','crawl','crouch'] as const)for(const grounded of [false,true]){
      const player:PosePlayer={id:'123456789012345678901234567890123456',nickname:'Blåbær 岛',
        state:{feet:[-.24,672.6,49999999.778],velocity:[-1,2,-3],posture,grounded,respawns:42}};
      const rich={...player,state:{...player.state,health:{private:true},home:[6,0,-12]}};
      const bytes=encodeMessage(packPose(rich));
      expect(bytes.length).toBeLessThan(160);
      expect(unpackPose(decodeMessage(bytes))).toEqual(player);
    }
  });
  it('carries facing, swimming, tools and work strokes without growing a pose',()=>{
    for(const yaw of [-10.45,-Math.PI,0,Math.PI,18.643])for(const pitch of [-1.57,-1,0,1.22,1.57]){
      const look=packLook(yaw,pitch);
      expect(validLook(look)).toBe(true);
      const base:PosePlayer={id:'a',nickname:'B',state:{feet:[1,2,3],velocity:[4,0,6],respawns:2,grounded:false,posture:'crouch'}};
      const active:PosePlayer={...base,look,tool:'hoe',swing:3,swimming:true};
      const packet=encodeMessage(packPose(active));
      expect(packet.length).toBe(encodeMessage(packPose(base)).length);
      expect(unpackPose(decodeMessage(packet))).toEqual(active);
      const angles=unpackLook(look);
      expect(Math.cos(yaw-angles.yaw)).toBeGreaterThan(.999999);
      expect(angles.pitch).toBeCloseTo(pitch,2);
    }
    for(const bad of [NaN,Infinity,-1,0,4095,4096.25,2**21,'123456'])expect(validLook(bad)).toBe(false);
  });
  it('handles buffer growth and independently fatal invalid text after codec reuse',()=>{
    const large={text:'深'.repeat(5000),numbers:Array.from({length:2000},(_,i)=>i/3),soil:new Int16Array(9000).fill(-23)};
    expect(decodeMessage(encodeMessage(large))).toEqual(large);
    const broken=encodeMessage('x');broken[broken.length-1]=0xff;
    expect(()=>decodeMessage(broken)).toThrow();
    expect(decodeMessage(encodeMessage('🌴'))).toEqual('🌴');
  });
});
