import {hash,lerp,smooth} from './noise';

export interface Weather {
  cloud:number; rain:number; wind:number; mist:number;
  label:'Clear'|'Scattered cloud'|'Overcast'|'Sea mist'|'Showers'|'Squall';
}
const frontSeconds=14*60;
const fronts=[
  // cloud cover, rain, wind strength, suspended moisture
  [.21,0,.52,.08],[.39,0,.78,.13],[.53,0,.94,.18],
  [.71,0,.96,.29],[.77,.5,1.28,.6],[.96,1,1.85,.79],[.5,0,.34,.92],
] as const;
function front(seed:number,i:number){
  if(i===0)return fronts[1];
  const r=hash(i,0,seed+941);
  return fronts[r<.18?0:r<.46?1:r<.64?2:r<.76?3:r<.88?4:r<.94?5:6];
}

/** Clients reconstruct the same continuous front from the server clock.
 * No cloud positions, rain drops or wind updates cross the network. */
export function weather(seed:number,ageSeconds:number):Weather{
  const time=Math.max(0,ageSeconds)/frontSeconds;
  const i=Math.floor(time),a=front(seed,i),b=front(seed,i+1),t=smooth(.4,1,time-i);
  const cloud=lerp(a[0],b[0],t),rain=lerp(a[1],b[1],t),wind=lerp(a[2],b[2],t),mist=lerp(a[3],b[3],t);
  const label=rain>.76?'Squall':rain>.12?'Showers':mist>.52?'Sea mist':cloud>.6?'Overcast':cloud>.29?'Scattered cloud':'Clear';
  return {cloud,rain,wind,mist,label};
}
