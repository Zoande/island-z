import {describe,it,expect} from 'vitest';
import {BuildStore} from '../server/build-store';
import {DestructionStore} from '../server/destruction-store';
import {naturalId,sameSolidSnapshot,worldPoint,type WorldAction} from '../shared/destruction';
import {resourceYield} from '../shared/inventory';
import {encodeMessage,decodeMessage} from '../shared/network';
import {replaySolid,solidStroke} from '../shared/solid-stroke';
import {windfalls,windfallPatches} from '../shared/windfall';
import {windfallGeometry} from '../client/tree-geometry';
import {WorldGenerator,type Prop} from '../shared/world';
import {CLASSIC_GENERATOR_VERSION} from '../shared/config';

const config={seed:'island-z',islandSizeMeters:4096};

describe('windfall and driftwood',()=>{
  it('has a single owner for each trunk and mushroom across chunk boundaries',()=>{
    const w=new WorldGenerator(config),[x,z]=w.landing(),a:Prop[]=[],b:Prop[]=[],c:Prop[]=[],classic:Prop[]=[];
    const x0=x-115.6,z0=z-134;
    windfallPatches(w,x0,z0,256,true,a);
    for(let i=0;i<4;i++)for(let j=0;j<4;j++)windfallPatches(w,x0+i*64,z0+j*64,64,true,b);
    windfallPatches(w,x0,z0,256,false,c);
    windfallPatches(new WorldGenerator({...config,generatorVersion:CLASSIC_GENERATOR_VERSION}),x0,z0,256,true,classic);
    const order=(x:Prop,y:Prop)=>x.x-y.x;
    expect(c.length).toBeGreaterThan(3);
    expect(new Set(c.map(naturalId)).size).toBe(c.length);
    expect(a.sort(order)).toEqual(b.sort(order));
    expect(c.sort(order)).toEqual(a.filter(p=>p.kind==='windfall'));
    expect(a.some(p=>p.kind==='grass'&&p.variant===25)).toBe(true);
    expect(classic).toEqual([]);
  });
  it('drops small branches and end grain at distance, with finite normals at both levels',()=>{
    for(const i of windfalls.keys()){
      const near=windfallGeometry(i,false),far=windfallGeometry(i,true);
      expect(near.length).toBe(2);expect(far.length).toBe(1);
      expect(near[0].indices.length).toBeGreaterThan(far[0].indices.length);
      for(const m of [...near,...far]){
        expect(m.vertices.every(Number.isFinite)).toBe(true);
        expect(m.indices.every(k=>k>=0&&k<m.vertices.length/16)).toBe(true);
      }
    }
  });
  it('shares an axe cut on a real pitched log, including a saved reload',async()=>{
    const store=new BuildStore(config),server=new DestructionStore(store);
    const client=new BuildStore(config),restored=new DestructionStore(new BuildStore(config));
    try{
      const [x,z]=store.scene.world.landing();
      const log=store.scene.naturalAt(x,z,24).find(o=>o.prop.kind==='windfall'&&o.prop.variant===0)!;
      expect(log.colliders).toHaveLength(3);
      expect(log.colliders.every(c=>c.floorPlane)).toBe(true);
      expect(resourceYield(log.prop)?.item).toBe('wood');
      const [a,y,b]=worldPoint(log,[-.5,0,0]);
      const action:WorldAction={action:'cut',requestId:crypto.randomUUID(),sessionId:crypto.randomUUID(),
        worldKey:store.worldKey,eye:[a,y+1.81,b],feet:[a,y,b],direction:[0,-1,0],targetId:log.id,targetRevision:0,tool:'axe'};
      const reply=await server.action(action);
      if(!reply.ok)throw Error(reply.error);
      const event=reply.patch,record=event.solids.find(s=>s.id===log.id)!;
      const bytes=encodeMessage(solidStroke(record,event.stroke!));
      expect(bytes.byteLength).toBeLessThan(800);
      const received=replaySolid(decodeMessage(bytes),client.scene)!;
      expect(sameSolidSnapshot(received,record)).toBe(true);
      await server.idle();
      for(const commit of server.checkpoint())restored.restore(decodeMessage(encodeMessage(commit)));
      const saved=restored.builds.scene.edits.get(log.id)!;
      expect(saved.removed).toBeFalsy();
      expect(saved.fall).toBeUndefined();
      expect(sameSolidSnapshot(saved,record)).toBe(true);
    }finally{server.dispose();restored.dispose();}
  },20000);
});
