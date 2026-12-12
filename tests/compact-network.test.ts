import {describe,expect,it} from 'vitest';
import {encodeMessage,decodeMessage,packPose,unpackPose,type PosePlayer} from '../shared/network';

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
  it('handles buffer growth and independently fatal invalid text after codec reuse',()=>{
    const large={text:'深'.repeat(5000),numbers:Array.from({length:2000},(_,i)=>i/3),soil:new Int16Array(9000).fill(-23)};
    expect(decodeMessage(encodeMessage(large))).toEqual(large);
    const broken=encodeMessage('x');broken[broken.length-1]=0xff;
    expect(()=>decodeMessage(broken)).toThrow();
    expect(decodeMessage(encodeMessage('🌴'))).toEqual('🌴');
  });
});
