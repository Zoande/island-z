import {it,expect} from 'vitest';
import {Spring} from '../shared/spring';
import {cascadeMix,synthesize} from '../client/soundscape';
it('synthesizes finite loop and impact samples with silent boundaries and distinct timbres',()=>{
  const keys=new Set<string>();
  for(const name of ['stone','wood','dirt','sand','pack','creak','foot','splash','bell','wind','rain','surf','falls'] as const){
    const wave=synthesize(name,24000);
    expect(wave.every(x=>Number.isFinite(x)&&Math.abs(x)<=1)).toBe(true);
    expect(Math.abs(wave[0])).toBeLessThan(.001);
    expect(Math.abs(wave[wave.length-1])).toBeLessThan(.001);
    expect(wave.some(x=>Math.abs(x)>.05)).toBe(true);
    keys.add(wave.slice(100,115).join(','));
  }
  expect(keys.size).toBe(13);
});

it('pans the plunge zone towards the stream and attenuates with distance',()=>{
  const {falls}=new Spring({x:0,z:0,scale:1},3);
  const {lip,run,pool}=falls[1];
  const here=[lip.x-run,pool.level,lip.z],west=[here[0]-12,here[1],here[2]];
  const near=cascadeMix(falls,here,0),left=cascadeMix(falls,west,Math.PI),right=cascadeMix(falls,west,0);
  expect(near.gain).toBeGreaterThan(left.gain);
  expect(right.pan).toBeGreaterThan(.25);
  expect(right.pan).toBeCloseTo(-left.pan);
  expect(cascadeMix(falls,[-100,0,0],.1)).toEqual({gain:0,pan:0});
});
