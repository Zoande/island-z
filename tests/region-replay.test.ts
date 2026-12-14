import {expect,it} from 'vitest';
import {RegionReplay} from '../client/region-replay';
const motion=(tick:number,...ids:string[])=>({type:'motion' as const,tick,time:tick/30,states:ids.map(id=>({id,revision:tick}))});

it('retains the last motion of each piece on both sides of each world edit',()=>{
  const queue=new RegionReplay();
  const cut={type:'world' as const,patch:{revision:1}};
  for(let n=0;n<2000;n++)expect(queue.push(motion(n,'cedar',...(n%2?[]:['stump'])),250)).toBe(true);
  queue.push(cut,400);
  queue.push(motion(2001,'cedar'),150);
  queue.push(motion(2002,'cedar'),150);
  expect(queue.pending).toBe(3);
  expect(queue.shift()).toEqual({...motion(1999,'cedar'),states:[{id:'cedar',revision:1999},{id:'stump',revision:1998}]});
  expect(queue.shift()).toBe(cut);
  expect(queue.shift()).toEqual(motion(2002,'cedar'));
  expect(queue.shift()).toBeUndefined();
  queue.push(motion(2010,'birch'),100);
  expect(queue.shift()).toEqual(motion(2010,'birch'));
});

it('allows a large crew to keep digging during a slow load, within a byte and entry budget',()=>{
  const queue=new RegionReplay(),cut={type:'world' as const};
  for(let i=0;i<32*3*60;i++)expect(queue.push(cut,600)).toBe(true);
  expect(queue.push(cut,16*1024*1024)).toBe(false);
  for(let i=0;i<32*3*60;i++)expect(queue.shift()).toBe(cut);
  expect(queue.push(cut,16*1024*1024)).toBe(true);
  expect(queue.push(cut,1)).toBe(false);
  queue.shift();
  for(let i=0;i<8192;i++)queue.push(cut,1);
  expect(queue.push(cut,1)).toBe(false);
});
