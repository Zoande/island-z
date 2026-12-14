import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {deflateRawSync} from 'node:zlib';
import {packFragment,unpackFragment} from '../shared/fragment-pack';
import {encodeMessage,decodeMessage} from '../shared/network';
import {sameSolidVolume,type SolidRecord} from '../shared/destruction';
import {solidSource,emptyVolume} from '../shared/volume';
import {solidComponents} from '../shared/solid-components';

it('packs a large oak selection once across peers and restores every bit',()=>{
  const source=solidSource(JSON.parse(readFileSync('public/models/oak-3-solid.json','utf8')).primitives);
  const component=solidComponents(source,{...emptyVolume(),clips:[{normal:[0,-1,0],offset:-1.55}]})[0];
  const r:SolidRecord={source,volume:{...emptyVolume(),mask:component.mask},revision:1,id:'crown',fragmentOf:'tree',
    prop:{kind:'oak',variant:3,x:0,y:0,z:0,scale:1,rotation:0}};
  const normal=encodeMessage(r),packed=packFragment(r),bytes=encodeMessage(packed);
  const peer=packFragment({...r,revision:2});
  if(!('selection'in packed.volume&&'selection'in peer.volume))throw Error('Missing mask');
  expect(peer.volume.selection).toBe(packed.volume.selection);
  const wire=deflateRawSync(bytes,{level:2});
  console.info('Oak crown bytes',normal.length,bytes.length,wire.length);
  expect(bytes.byteLength).toBeLessThan(normal.byteLength/3);
  expect(wire.byteLength).toBeLessThan(normal.byteLength/7);
  const restored=unpackFragment(decodeMessage(bytes));
  expect(sameSolidVolume(restored,r)).toBe(true);
  expect(restored.volume).not.toHaveProperty('selection');
  expect(unpackFragment(r)).toBe(r);
  expect(()=>unpackFragment({...packed,volume:{...packed.volume,selection:new Int16Array([1,0,2,1])}})).toThrow('Truncated');
});
