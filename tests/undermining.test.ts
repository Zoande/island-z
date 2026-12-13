import {it,expect} from 'vitest';
import {BuildStore} from '../server/build-store';
import {DestructionStore} from '../server/destruction-store';
import {terrainRecord} from '../shared/terrain-volume';
import type {WorldCommit} from '../server/journal';
import type {Point3} from '../shared/rocks';

function setup(){
  const builds=new BuildStore({seed:'footing',islandSizeMeters:1024});
  const journal:WorldCommit[]=[];
  const edits=new DestructionStore(builds,{append:async patch=>{journal.push(patch);}});
  const scene=builds.scene;
  scene.naturalAt=()=>[];
  scene.terrain=()=>({height:.37,normal:[0,1,0]});
  scene.terrainRecord=p=>{
    const ground=terrainRecord(p,scene.terrain,()=>[0,1,0,0,0,0,0,0]);
    return scene.edits.get(ground.id)??ground;
  };
  const place=(id:string,x:number,h=.36)=>scene.add({id,definitionId:'torch',variant:0,position:[x,h,.25],
    rotation:0,normal:[0,1,0],support:{kind:'terrain'}});
  const dig=async(x:number)=>{
    const eye:Point3=[x,2,.25],direction:Point3=[0,-1,0];
    const hit=scene.raycast(eye,direction,4,false,true)?.solid;
    expect(hit?.prop.kind).toBe('terrain');
    const result=await edits.action({action:'cut',tool:'shovel',worldKey:builds.worldKey,sessionId:crypto.randomUUID(),
      requestId:crypto.randomUUID(),targetId:hit!.id,targetRevision:hit!.record!.revision,eye,direction,feet:[x,.37,.25]});
    expect(result.ok).toBe(true);
    await edits.flushSupport();
  };
  return {edits,scene,journal,place,dig};
}

it('keeps partially supported objects and releases the last contact after excavation',async()=>{
  const {edits,scene,journal,place,dig}=setup();
  try{
    place('torch',.25);place('unrelated',17,12);
    await dig(.72);
    expect(scene.placed.get('torch')).toBeDefined();
    await dig(.08);
    expect(scene.placed.get('torch')).toBeUndefined();
    expect([...scene.edits.values()].filter(r=>r.fragmentOf==='torch'&&r.fall)).toHaveLength(1);
    expect(scene.placed.get('unrelated')).toBeDefined();
    expect(journal.filter(c=>c.analysis)).toHaveLength(2);
    expect(journal.filter(c=>c.completeSupport)).toHaveLength(2);
    expect(journal.at(-1)?.patch?.removedBuilds).toContain('torch');
  }finally{edits.dispose();}
});

it('does not queue structural work in an empty field',async()=>{
  const {edits,journal,dig}=setup();
  try{
    await dig(-.12);
    expect(journal.filter(c=>c.analysis||c.completeSupport)).toHaveLength(0);
  }finally{edits.dispose();}
});
