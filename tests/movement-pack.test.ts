import {describe,it,expect} from 'vitest';
import {Character,characterInput,CHARACTER} from '../shared/character';
import {decodeMessage,encodeMessage,validCharacterState} from '../shared/network';
import {packSteps,unpackSteps,packMotion,unpackMotion,packOwner,unpackOwner} from '../shared/movement-pack';

const c=()=>new Character({surface:()=>({height:0,normal:[0,1,0]}),colliders:()=>[]});
const wire=(v:unknown)=>decodeMessage(encodeMessage(v));
const move={...characterInput(new Set(['KeyW','KeyD','ShiftLeft']),.412,.845),slot:8,stance:'crouch' as const};
describe('lossless movement packets',()=>{
  it('coalesces repeated input while retaining sequence gaps, swimming, slot and stance changes',()=>{
    const steps=Array.from({length:24},(_,i)=>({seq:150+i+(i>12?1:0),input:i<8?move:i<17?{...move,jump:true}:{x:0,z:0,sprint:false,jump:false}}));
    expect(packSteps(steps)).toHaveLength(4);
    expect(unpackSteps(wire(packSteps(steps)))).toEqual(steps);
    expect(encodeMessage(packSteps(steps.slice(0,4))).length).toBeLessThan(encodeMessage(steps.slice(0,4)).length/6);
  });
  it('bounds expansion before allocating and checks every component',()=>{
    for(const runs of [[[3,-1,0,0,1]],[[1,24,0,0,1],[2,1,0,0,1]],[[1,20000000,0,0,1]],
      [[Number.MAX_SAFE_INTEGER,2,0,0,0]],[[1,1,160,1,0]],[[1,2,5,0,0,3,-.25,1]],[[1,1,0,0,0,1]],[[2,1,0,Infinity,0]]])
      expect(()=>unpackSteps(runs)).toThrow();
    expect(()=>unpackMotion([[],[],3072,0,0,0,0,0])).toThrow();
  });
  it('reconstructs independent owner snapshots with private survival and injury state',()=>{
    const actor=c();actor.spawn(-900.234,0,1234.1);
    const start=actor.capture();
    expect(encodeMessage(packOwner(start)).length).toBeLessThan(encodeMessage(start).length/3);
    expect(unpackOwner(wire(packOwner(start)))).toEqual(start);
    actor.damage('leftLeg',19,'heavy');
    actor.update(CHARACTER.timestep,move);
    const state={...actor.capture(),swimActive:true,swimming:true,waterKind:'river' as const,waterLevel:2.1,underwater:true,
      jumpHeld:true,exhausted:true,fallStartY:343,trustedFallStartY:24.73,fallStartX:0,fallStartZ:-245,lastDeathCause:'drowning'};
    expect(unpackOwner(wire(packOwner(state)))).toEqual(state);
    const motion=unpackMotion(wire(packMotion(state)));
    expect(validCharacterState(motion)).toBe(true);
    expect(motion.health).toBeUndefined();
    expect(motion.home).toBeUndefined();
    expect(motion.feet).toEqual(state.feet);
    const packet=encodeMessage({type:'inputs',steps:packSteps(Array.from({length:4},(_,i)=>({seq:i+1,input:move}))),state:packMotion(state),stateSeq:4});
    expect(packet.length).toBeLessThan(280);
  });
});
