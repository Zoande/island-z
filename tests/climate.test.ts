import {it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DaylightClock} from '../shared/daylight';
import {PROTOCOL_VERSION} from '../shared/network';
import {weather} from '../shared/climate';
import {worldKey} from '../server/world-version';
import {WorldJournal} from '../server/journal';
import {WorldRuntime} from '../server/world-runtime';

it('keeps joining players under one sky across a restart and an empty checkpoint',async()=>{
  const directory=mkdtempSync(join(tmpdir(),'island-time-'));
  const config={seed:'shared-sun',islandSizeMeters:1024};
  const started=Date.now()/1000-2700;
  try{
    const j=new WorldJournal(directory,worldKey(config));
    try{await j.loadWorld();await j.append({kind:'players',players:[],islandEpoch:started});await j.checkpoint([]);}
    finally{await j.close();}
    const offsets:number[]=[];
    for(const i of [1,2]){
      const host=new WorldRuntime(config,directory,(_,message)=>{if(message.type==='welcome')offsets.push(message.islandAgeAtStart);});
      try{
        await host.initialize();
        await host.join('join'+i,{version:PROTOCOL_VERSION,identity:'climate-player-'+i+'-testing',nickname:'Tern'});
      }finally{await host.close();}
    }
    expect(offsets.length).toBe(2);
    expect(offsets[0]).toBeGreaterThanOrEqual(2700);
    expect(offsets[1]).toBeGreaterThanOrEqual(offsets[0]);
    expect(offsets[1]).toBeLessThan(2730);
  }finally{rmSync(directory,{recursive:true,force:true});}
},30000);

it('supports shared time across system clocks and reversible local overrides',()=>{
  let t=1000;
  const one=new DaylightClock(0),two=new DaylightClock(9999);
  for(const clock of [one,two])clock.followIsland(()=>t);
  expect(one.hour(300)).toBe(two.hour(13000));
  one.setHour(21,300);one.setAutomatic(false,300);
  t+=600;
  expect(one.hour(1700)).toBeCloseTo(21);expect(one.shared).toBe(false);
  expect(two.hour(1700)).not.toBeCloseTo(21);
  one.followIsland(()=>t);expect(one.hour(1700)).toBe(two.hour(16000));
});

it('generates continuous, seed-specific weather without phase jumps',()=>{
  const labels=new Set<string>();
  for(let i=0;i<190;i++){
    const t=i*840,a=weather(4401,t),b=weather(4401,t-.01),c=weather(4401,t+.01);
    labels.add(a.label);
    for(const key of ['rain','cloud','mist','wind'] as const){
      expect(a[key]).toBeGreaterThanOrEqual(0);
      expect(b[key]).toBeCloseTo(c[key],5);
    }
    expect(weather(4401,t)).toEqual(a);
  }
  expect(labels.size).toBe(6);
  expect(weather(122,0).rain).toBe(0);
  expect(Array.from({length:10},(_,i)=>weather(1,i*840).label)).not.toEqual(Array.from({length:10},(_,i)=>weather(2,i*840).label));
});
