import {describe,it,expect} from 'vitest';
import {BuildStore} from '../server/build-store';
import {DestructionStore} from '../server/destruction-store';
import {slabGeometry} from '../client/catalogue-geometry';
import {kitGeometry} from '../client/joinery-geometry';
import {partsFor,kitSource} from '../shared/joinery';
import {recordFor,toolMode,volumeRay,worldPoint,type WorldAction} from '../shared/destruction';
import {solidComponents} from '../shared/solid-components';
import {emptyVolume,SparseVolume,meshVolumeRegion} from '../shared/volume';
import {solidStroke,replaySolid} from '../shared/solid-stroke';
import type {Point3} from '../shared/rocks';

describe('carveable joinery',()=>{
  it('joins real boards and pins with usable gaps and outward-facing bevels',()=>{
    for(const id of ['table','chair','bed','crafting-desk']){
      const source=kitSource(id)!;
      expect(source.primitives.length).toBeGreaterThan(15);
      expect(solidComponents(source,emptyVolume()),id).toHaveLength(1);
      const geometry=kitGeometry(id),parts=partsFor(id)!;
      for(const [i,g]of geometry.entries()){
        const {center,size}=parts[i],v=g.vertices;
        expect(g.material).toBe(parts[i].material);
        expect(v.every(Number.isFinite)).toBe(true);
        for(let j=0;j<v.length;j+=16){
          for(let k=0;k<3;k++)if(Math.abs(v[j+k]-center[k])>size[k]*.5+.0001)throw Error(id+' part '+i+' exceeds bounds');
        }
        if(parts[i].soft||parts[i].axis!==undefined)continue;
        for(let j=0;j<g.indices.length;j+=3){
          const a=g.indices[j]*16,b=g.indices[j+1]*16,c=g.indices[j+2]*16;
          const u=[0,1,2].map(k=>v[b+k]-v[a+k]),w=[0,1,2].map(k=>v[c+k]-v[a+k]);
          const facing=(u[1]*w[2]-u[2]*w[1])*v[a+3]+(u[2]*w[0]-u[0]*w[2])*v[a+4]+(u[0]*w[1]-u[1]*w[0])*v[a+5];
          if(!(facing>0))throw Error(id+' part '+i+' has a reversed face');
        }
      }
    }
    const chair=new SparseVolume(kitSource('chair')!);
    expect(chair.distance([0,.09,0])).toBeGreaterThan(.1);
    expect(chair.distance([.22,.09,.22])).toBeLessThan(0);
  });

  it('keeps the deck and stonework within the modular grid and bounds material draws',()=>{
    for(const id of ['floor-wood','floor-stone','roof-wood','roof-stone']){
      const groups=slabGeometry(id);
      expect(groups.length).toBeLessThanOrEqual(3);
      for(const {vertices:v,indices}of groups){
        expect(v.every(Number.isFinite)).toBe(true);
        expect(indices.every(i=>i<v.length/16)).toBe(true);
        for(let i=0;i<v.length;i+=16)if(Math.abs(v[i])>1.5||Math.abs(v[i+2])>1.5||v[i+1]<-.0001||v[i+1]>.201)throw Error(id+' exceeds grid');
      }
    }
  });

  it('cuts one table leg through the server, mirrors it at a peer, repairs, and still dismantles by hand',async()=>{
    const config={seed:'furniture-test',islandSizeMeters:1024};
    const store=new BuildStore(config),peer=new BuildStore(config);
    const edits=new DestructionStore(store);
    const object={id:'table-1',variant:0,definitionId:'table',position:[0,-.015,0] as Point3,
      rotation:0,normal:[0,1,0] as Point3,support:{kind:'terrain' as const}};
    const scene=store.scene;scene.terrain=()=>({height:0,normal:[0,1,0]});scene.naturalAt=()=>[];
    const solid=scene.add(object);peer.scene.add(object);
    const r=recordFor(object.id,solid.prop,scene.rocks,object);
    const origin=worldPoint(r,[.65,.425,2]),direction:Point3=[0,0,-1];
    const act=(action:WorldAction['action'],tool:WorldAction['tool'],eye=origin)=>
      edits.action({action,tool,requestId:crypto.randomUUID(),sessionId:crypto.randomUUID(),targetId:r.id,
        targetRevision:scene.edits.get(r.id)?.revision??0,worldKey:store.worldKey,eye,direction,feet:[eye[0],eye[1]-1.9,eye[2]]});
    try{
      expect(toolMode(r.prop,'hatchet')).toBe('voxel');
      expect(toolMode(r.prop,'hands')).toBe('whole');
      const hit=volumeRay(r,origin,direction,4)!;
      const result=await act('cut','hatchet');
      if(!result.ok)throw Error(result.error);
      const cut=result.patch.solids[0],remote=replaySolid(solidStroke(cut,result.patch.stroke!)!,peer.scene)!;
      for(const changed of [cut,remote]){
        expect(volumeRay(changed,origin,direction,4)!.distance).toBeGreaterThan(hit.distance+.08);
        expect(new SparseVolume(changed.source,changed.volume).distance([-.65,.425,.30])).toBeLessThan(0);
      }
      const patch=meshVolumeRegion(cut.source,cut.volume,[[.54,.18,.18],[.79,.74,.43]]);
      expect(patch.some(g=>g.material==='wood-interior')).toBe(true);
      await edits.flushSupport();
      expect(scene.placed.get(r.id)).toBeDefined();
      const fix=await act('repair','hammer');
      expect(fix.ok).toBe(true);
      expect(volumeRay(scene.edits.get(r.id)!,origin,direction,4)!.distance).toBeCloseTo(hit.distance,2);
      const remove=await act('dismantle','hands',worldPoint(r,[0,.78,2]));
      expect(remove.ok).toBe(true);expect(scene.placed.get(r.id)).toBeUndefined();
    }finally{edits.dispose();}
  });
});
