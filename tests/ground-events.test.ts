import {describe,it,expect} from 'vitest';
import {groundRecipients} from '../server/ground-events';
import {terrainRecord} from '../shared/terrain-volume';

describe('region-filtered shared ground events',()=>{
  it('groups matching views and preserves the exact subset on both sides of a streaming seam',()=>{
    const records=[-2,-1,0,1].map(x=>terrainRecord([x,3,4],()=>({height:4,normal:[0,1,0]}),()=>[]));
    const peers=new Map<string,{cells:Set<string>}>();
    for(const [name,...cells] of [
      ['left','-1:0'],['right','0:0'],['both','-1:0','0:0'],['other','0:0','8:0'],
      ['neither','-3:0'],['loading'],['both2','0:0','-1:0'],
    ])peers.set(name,{cells:new Set(cells)});
    expect(Array.from(groundRecipients(records,peers))).toEqual([
      {connections:['left'],solids:records.slice(0,3)},
      {connections:['right','other'],solids:records.slice(1)},
      {connections:['both','both2'],solids:records},
    ]);
  });
});

it('selects one owner per ground tile while serving legacy area subscriptions',()=>{
  const records=[-1,0,1,63,64].map(x=>terrainRecord([x,3,4],()=>({height:4,normal:[0,1,0]}),()=>[]));
  const cells=new Set(['0:0','-1:0']);
  const peers=new Map<string,{cells:Set<string>;fields?:Set<string>}>([
    ['legacy',{cells}],['near',{cells,fields:new Set(['0:0'])}],
    ['other',{cells,fields:new Set(['1:0'])}],['distant',{cells,fields:new Set()}]
  ]);
  expect([...groundRecipients(records,peers)]).toEqual([
    {connections:['legacy'],solids:records},
    {connections:['near'],solids:records.slice(1,4)},
    {connections:['other'],solids:records.slice(4)}
  ]);
});
