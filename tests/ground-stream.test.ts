import {expect,it} from 'vitest';
import {GroundIndex} from '../server/ground-stream';
import {decodeMessage} from '../shared/network';
import type {SavedGround} from '../shared/terrain-stroke';

it('paces a dense area around live replacements, removals and a concurrent append',()=>{
  const index=new GroundIndex(),data=new Map<string,SavedGround>();
  function add(i:number){
    const key=i<500?'a':'b';
    data.set(String(i),[i,0,0,1,new Int16Array([0,1,i])]);
    index.add(key,String(i));
  }
  for(let i=0;i<630;i++)add(i);
  const fields:SavedGround[]=[],read=(id:string)=>data.get(id);
  let page=index.read(['a','empty','b'],read);
  const append=()=>{
    expect(page.pages.length).toBeLessThanOrEqual(2);
    for(const bytes of page.pages)fields.push(...decodeMessage(bytes.subarray(4)));
  };
  append();
  expect(fields).toHaveLength(192);
  data.delete('23');
  data.delete('270');
  data.get('388')![3]=3;
  index.add('a','new');
  data.set('new',[730,0,0,1,new Int16Array()]);
  while(page.next){
    page=index.read(['a','empty','b'],read,page.next);
    append();
  }
  expect(fields.map(f=>f[0])).toEqual(Array.from({length:630},(_,i)=>i).filter(i=>i!==270));
  expect(fields.find(f=>f[0]===388)?.[3]).toBe(3);
});
