import {it,expect} from 'vitest';
import {synthesize} from '../client/soundscape';
it('synthesizes finite loop and impact samples with silent boundaries and distinct timbres',()=>{
  const keys=new Set<string>();
  for(const name of ['stone','wood','dirt','sand','pack','creak','foot','splash','bell','wind','rain','surf'] as const){
    const wave=synthesize(name,24000);
    expect(wave.every(x=>Number.isFinite(x)&&Math.abs(x)<=1)).toBe(true);
    expect(Math.abs(wave[0])).toBeLessThan(.001);
    expect(Math.abs(wave[wave.length-1])).toBeLessThan(.001);
    expect(wave.some(x=>Math.abs(x)>.05)).toBe(true);
    keys.add(wave.slice(100,115).join(','));
  }
  expect(keys.size).toBe(12);
});
