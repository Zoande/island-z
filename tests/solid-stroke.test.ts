import {describe,it,expect} from 'vitest';
import {BuildStore} from '../server/build-store';
import {DestructionStore} from '../server/destruction-store';
import {recordFor,actionBrush,sameSolidSnapshot,type WorldAction} from '../shared/destruction';
import {solidStroke,replaySolid} from '../shared/solid-stroke';
import {encodeMessage,decodeMessage} from '../shared/network';
import {SparseVolume} from '../shared/volume';
import type {Point3} from '../shared/rocks';
import type {Prop} from '../shared/world';

const config={seed:'working-together',islandSizeMeters:1024};
describe('object cut replication',()=>{
  it('replays a large oak, rock and wooden wall, skipping duplicate events and detecting gaps',()=>{
    const store=new BuildStore(config),e=new DestructionStore(store);
    try{
      for(const kind of ['oak','rock','wall-wood'] as const){
        const {scene}=new BuildStore(config);
        const prop:Prop={kind,variant:kind==='oak'?3:0,rotation:0,scale:1,x:0,y:0,z:0};
        let r=recordFor(kind,prop,scene.rocks);
        for(let i=0;i<2;i++){
          const volume=new SparseVolume(r.source,r.volume,true);
          const ray=volume.ray([i*(kind==='wall-wood'?.38:.04),kind==='rock'?0:.8,3],[0,0,-1],5);
          expect(ray,kind+i).not.toBeNull();
          const brush=actionBrush(r,ray!.point,[0,0,-1],false,i,kind==='rock'?'pickaxe':'axe');
          expect(volume.edit(brush)).toBe(true);
          r={...r,revision:i+1,volume:volume.state};
          const bytes=encodeMessage(solidStroke(r,brush)),wire=decodeMessage(bytes);
          expect(bytes.length).toBeLessThan(800);
          expect(replaySolid({...wire,hash:wire.hash+1},scene)).toBeNull();
          expect(replaySolid({...wire,revision:wire.revision+1},scene)).toBeNull();
          const restored=replaySolid(wire,scene);
          expect(restored).toBeTruthy();
          expect(sameSolidSnapshot(restored!,r)).toBe(true);
          scene.applyRecord(restored!);
          expect(replaySolid(wire,scene)).toBe(restored);
          expect(solidStroke({...r,fragmentOf:'original'},brush)).toBeUndefined();
        }
      }
    }finally{e.dispose();}
  });
  it('accepts two simultaneous tool strokes on different parts of a wall',async()=>{
    const store=new BuildStore(config),scene=store.scene,edits=new DestructionStore(store);
    scene.terrain=()=>({height:0,normal:[0,1,0]});scene.naturalAt=()=>[];
    const solid=scene.add({id:'cut-wall',definitionId:'wall-wood',position:[0,-.05,0],rotation:0,variant:0,normal:[0,1,0],support:{kind:'terrain'}});
    const stroke=(x:number):WorldAction=>({action:'cut',requestId:crypto.randomUUID(),sessionId:crypto.randomUUID(),
      worldKey:store.worldKey,eye:[x,1.3,1.5],feet:[x,0,1.5],direction:[0,0,-1] as Point3,targetId:solid.id,targetRevision:0,tool:'hatchet'});
    try{
      const events=await Promise.all([edits.action(stroke(-.6)),edits.action(stroke(.6))]);
      expect(events.map(r=>r.ok)).toEqual([true,true]);
      expect(scene.edits.get(solid.id)?.revision).toBe(2);
      await edits.flushSupport();
    }finally{edits.dispose();}
  },15000);
});

it('replays a local cut on a moving fragment while retaining its full selection',async()=>{
  const {solidSource,emptyVolume}=await import('../shared/volume');
  const {solidComponents}=await import('../shared/solid-components');
  const {scene}=new BuildStore(config);
  const source=solidSource([{type:'capsule',material:'birch-bark',a:[0,0,0],b:[0,2,0],r0:.16,r1:.11}]);
  const mask=solidComponents(source,emptyVolume())[0].mask;
  const r={id:'log',fragmentOf:'tree',revision:1,source,volume:{...emptyVolume(),mask},
    prop:{kind:'birch',variant:0,x:0,y:0,z:0,scale:1,rotation:0} as Prop,
    fall:{persistent:true,started:1,velocity:[0,-1,0] as Point3,angular:[.4,0,.2] as Point3}};
  scene.applyRecord(r);
  const brush=actionBrush(r,[0,1,.13],[0,0,-1],false,1,'hatchet');
  const v=new SparseVolume(source,r.volume,true);
  expect(v.edit(brush)).toBe(true);
  expect(v.state.mask).toBe(mask);
  const next={...r,revision:2,volume:v.state,pose:{position:[2,1,3] as Point3,rotation:[0,0,0,1] as [number,number,number,number]}};
  const bytes=encodeMessage(solidStroke(next,brush)),wire=decodeMessage(bytes);
  expect(bytes.byteLength).toBeLessThan(1024);
  const after=replaySolid(wire,scene);
  expect(sameSolidSnapshot(next,after!)).toBe(true);
  expect(after!.volume.mask).toBe(mask);
  scene.applyRecord({...r,volume:{...r.volume,mask:{}}});
  expect(replaySolid(wire,scene)).toBeNull();
});
