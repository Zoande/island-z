import type {CharacterState,CharacterInput} from './character';
import {BODY_PARTS,healthyBody} from './health';
import {validInput,type InputStep} from './network';

// Optional wire representation. The physics step, input sequence numbers and
// doubles remain exact. A 30 Hz packet usually has four identical 120 Hz steps.
const stances=[undefined,'stand','crouch','crawl'] as const;
const waters=['ocean','lake','river'] as const;
function flags(i:CharacterInput){
  return +i.jump | +i.sprint<<1 | stances.indexOf(i.stance)<<2 | ((i.slot??-1)+1)<<4;
}
type Run=[seq:number,count:number,flags:number,x:number,z:number,...swim:number[]];
export function packSteps(steps:InputStep[]){
  const runs:Run[]=[];
  for(const {seq,input:i}of steps){
    const previous=runs.at(-1),f=flags(i),v=i.swimVector;
    if(previous&&previous[0]+previous[1]===seq&&previous[2]===f&&previous[3]===i.x&&previous[4]===i.z&&
      previous[5]===v?.[0]&&previous[6]===v?.[1]&&previous[7]===v?.[2])previous[1]++;
    else runs.push([seq,1,f,i.x,i.z,...v??[]]);
  }
  return runs;
}
export function unpackSteps(value:unknown){
  if(!Array.isArray(value)||value.length>24)throw Error('Invalid input runs');
  const steps:InputStep[]=[];
  for(const run of value){
    if(!Array.isArray(run)||(run.length!==5&&run.length!==8))throw Error('Invalid input run');
    const [seq,count,f,x,z]=run;
    if(!Number.isSafeInteger(seq)||!Number.isInteger(count)||count<=0||count>24-steps.length||
      !Number.isInteger(f)||f<0||f>159||seq>Number.MAX_SAFE_INTEGER-(count-1))throw Error('Invalid input range');
    const stance=stances[(f>>2)&3],slot=(f>>4)-1;
    const input:CharacterInput={x,z,jump:!!(f&1),sprint:!!(f&2)};
    if(stance)input.stance=stance;
    if(slot>=0)input.slot=slot;
    if(run.length===8)input.swimVector=[run[5],run[6],run[7]];
    if(!validInput({seq,input}))throw Error('Invalid packed input');
    for(let i=0;i<count;i++)steps.push({seq:seq+i,input});
  }
  return steps;
}

/** State the server accepts from cooperative clients. Injury, survival,
 * posture, home and fall history come exclusively from the server. */
export function packMotion(s:CharacterState){
  const f=+s.grounded | +s.inBush<<1 | +s.ready<<2 | +s.swimming<<3 |
    +s.underwater<<4 | +s.sprinting<<5 | +s.accelerating<<6 | +s.exhausted<<7 |
    +s.swimActive<<8 | +s.jumpHeld<<9 | waters.indexOf(s.waterKind)<<10;
  return [s.feet,s.velocity,f,s.waterLevel,s.respawns,s.accumulator,s.jumpBuffer,s.coyote] as const;
}
export function unpackMotion(value:unknown):CharacterState{
  if(!Array.isArray(value)||value.length!==8||!Number.isInteger(value[2])||value[2]<0||value[2]>=3072)
    throw Error('Invalid motion packet');
  const [feet,velocity,f,waterLevel,respawns,accumulator,jumpBuffer,coyote]=value;
  return {feet,velocity,grounded:!!(f&1),inBush:!!(f&2),ready:!!(f&4),swimming:!!(f&8),
    underwater:!!(f&16),sprinting:!!(f&32),accelerating:!!(f&64),exhausted:!!(f&128),
    swimActive:!!(f&256),jumpHeld:!!(f&512),waterKind:waters[f>>10],
    waterLevel,respawns,accumulator,jumpBuffer,coyote,oxygen:0,oxygenDrainRate:0,stamina:0};
}

// Owner snapshots must restore every private field, even when a region
// baseline stalls and intermediate snapshots are discarded. No delta chain.
export function packOwner(s:CharacterState){
  const body=s.health;
  const healthy=body&&BODY_PARTS.every(p=>body[p].hp===100&&body[p].bleeding==='none'&&Object.keys(body[p]).length===2);
  const stance=stances.indexOf(s.stanceIntent) | stances.indexOf(s.posture)<<2 |
    (s.crawling===undefined?0:s.crawling?2:1)<<4;
  return [packMotion(s),s.oxygen,s.oxygenDrainRate,s.stamina,stance,s.home,
    healthy?true:body,s.drowningTime,s.lastDeathCause,s.fallStartY,s.fallStartX,
    s.fallStartZ,s.trustedFallStartY] as const;
}
export function unpackOwner(value:ReturnType<typeof packOwner>):CharacterState{
  const [motion,oxygen,oxygenDrainRate,stamina,stance,home,body,drowningTime,lastDeathCause,
    fallStartY,fallStartX,fallStartZ,trustedFallStartY]=value;
  return {...unpackMotion(motion),oxygen,oxygenDrainRate,stamina,
    stanceIntent:stances[stance&3],posture:stances[(stance>>2)&3],
    crawling:stance&48?!!(stance&32):undefined,home:home??undefined,health:body===true?healthyBody():body??undefined,
    drowningTime:drowningTime??undefined,lastDeathCause:lastDeathCause??undefined,fallStartY:fallStartY??undefined,
    fallStartX:fallStartX??undefined,fallStartZ:fallStartZ??undefined,trustedFallStartY:trustedFallStartY??undefined};
}
