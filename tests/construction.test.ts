import {describe,expect,it} from 'vitest';
import {BuildScene} from '../shared/build-scene';
import {CHARACTER,Character,idleInput} from '../shared/character';
import {solvePlacement} from '../shared/build-placement';
import {objectDefinition,validBuildObject,type BuildObject,type BuildRequest} from '../shared/object-registry';
import {construction} from '../shared/framing';
import {kitSource} from '../shared/joinery';
import {solidComponents} from '../shared/solid-components';
import {emptyVolume} from '../shared/volume';
import {recipes} from '../shared/inventory';
import {kitGeometry} from '../client/joinery-geometry';
import {mergeGeometry} from '../client/catalogue-geometry';
import type {WorldGenerator} from '../shared/world';
import type {Point3} from '../shared/rocks';

function plain(height=(x:number,z:number)=>0){
  return new BuildScene({config:{seed:'yard',islandSizeMeters:1024},height,props:()=>[],surfaceWater:()=>null}as unknown as WorldGenerator);
}
let n=0;
function aim(definitionId:string,point:Point3=[0,0,0],feet:Point3=[0,0,4],rotation=0):BuildRequest{
  const eye:Point3=[feet[0],feet[1]+CHARACTER.eyeHeight,feet[2]];
  const v=point.map((t,i)=>t-eye[i]);
  return {definitionId,eye,direction:v.map(t=>t/Math.hypot(...v))as Point3,feet,standing:true,
    variant:0,requestId:'building-kit-'+(++n),rotation};
}
function place(s:BuildScene,...args:Parameters<typeof aim>):BuildObject{
  const request=aim(...args),result=solvePlacement(s,request);
  expect(result.valid,args[0]+': '+result.reason).toBe(true);
  expect(validBuildObject(result.object)).toBe(true);
  const peer=solvePlacement(s,{...request,expected:result.object});
  expect(peer).toEqual(result);
  s.add(result.object);
  return result.object;
}
describe('modular construction',()=>{
  it.each(construction)('joins every structural part of $id with a real material contact',({id})=>{
    const d=objectDefinition(id);
    expect(recipes.find(r=>r.output.item===id)?.cost.wood).toBeGreaterThan(0);
    const source=kitSource(id)!;
    expect(source.primitives.length).toBe(d.boxes!.length);
    expect(solidComponents(source,emptyVolume()).length).toBe(1);
    const geometry=mergeGeometry(kitGeometry(id));
    expect(geometry.length).toBeLessThanOrEqual(6);
    for(const g of geometry)expect(g.vertices.every(Number.isFinite)).toBe(true);
  });
  it('sinks all posts into uneven ground, preserves soil and refuses a floating corner',()=>{
    const s=plain(x=>x*.12),deck=place(s,'stilt-deck');
    expect(deck.position[1]).toBeCloseTo(.82,3);
    expect(deck.normal).toEqual([0,1,0]);
    expect(s.standingHeight(0,0,1)).toBeCloseTo(1.02);
    expect(s.grade(0,0,0)).toEqual(0);
    expect(s.raycast([0,.27,2],[0,0,-1],4)).toBeNull();
    expect(solvePlacement(plain(x=>x*.36),aim('stilt-deck')).code).toBe('support');
  });
  it('builds a walk-through porch, sharing corner posts without crossing walls',()=>{
    const s=plain(),deck=place(s,'stilt-deck');
    const feet:Point3=[0,.84,0];
    const bay=place(s,'porch-frame',[0,.84,1.4],feet);
    expect(bay.support).toEqual({kind:'floor',id:deck.id,socket:'front'});
    expect(s.raycast([0,2,0],[0,0,1],4)).toBeNull();
    expect(place(s,'wall-wood',[1.42,.84,0],feet).rotation).toBeCloseTo(Math.PI/2);
    expect(place(s,'porch-rail',[-1.42,.84,0],feet).position[0]).toBeCloseTo(-1.5);
    expect(solvePlacement(s,aim('wall-wood',[0,.84,1.4],feet)).valid).toBe(false);
    const roof=place(s,'roof-wood',[.38,3.21,1.5],[0,0,4]);
    expect(roof.position[1]).toBeCloseTo(3.34);
    expect(roof.position[2]).toBeCloseTo(0);
  });
  it('leaves the middle of a mine support open at full standing height',()=>{
    const s=plain();place(s,'mine-support');
    expect(s.raycast([0,CHARACTER.height,2],[0,0,-1],4)).toBeNull();
    expect(s.raycast([0,2.38,2],[0,0,-1],4)?.solid?.object?.definitionId).toBe('mine-support');
  });
});

describe('roof joinery',()=>{
  it.each([true,false])('fits an end gable with roof first = %s',roofFirst=>{
    const s=plain(),feet:Point3=[0,.84,0];place(s,'stilt-deck');
    place(s,'wall-wood',[0,.84,1.45],feet);
    place(s,'wall-wood',[1.45,.84,0],feet);
    const roof=()=>place(s,'roof-cedar',[0,2.4,1.5],feet);
    const gable=()=>place(s,'gable-vent',[1.5,2,0],feet);
    if(roofFirst){roof();gable();}else{gable();roof();}
    expect(s.raycast([0,3.8,0],[1,0,0],4)?.solid?.object?.definitionId).toBe('gable-vent');
    expect(s.raycast([0,3.8,0],[-1,0,0],4)).toBeNull();
    const high=s.raycast([.61,2.6,.24],[0,1,0],4)!.point[1];
    const low=s.raycast([.61,2.6,1.11],[0,1,0],4)!.point[1];
    expect(high-low).toBeCloseTo(.87*.63,4);
    expect(solvePlacement(s,aim('gable-vent',[1.5,1.87,0],feet)).valid).toBe(false);
  });
  it('extends the ridge from its end, keeps the slope continuous and cannot stack on a roof',()=>{
    const s=plain(),feet:Point3=[0,.84,0];
    place(s,'stilt-deck');
    place(s,'wall-wood',[0,.84,1.45],feet);
    const a=place(s,'roof-cedar',[0,2.4,1.5],feet);
    const b=place(s,'roof-cedar',[1.48,4.35,0],[3,0,0]);
    expect(b.support).toEqual({kind:'roof',id:a.id,socket:'right'});
    expect(b.position[0]).toBeCloseTo(3);
    expect(solvePlacement(s,aim('chair',[.7,4.6,.3],[0,4.62,0])).valid).toBe(false);
  });
});

describe('walkable stair flights',()=>{
  it.each([false,true])('walks up and down without jumping on a full storey = %s',tall=>{
    const s=plain();
    const h=tall?2.7:.84;
    if(tall)s.add({id:'landing',definitionId:'floor-wood',position:[0,h-.2,0],
      variant:0,rotation:0,normal:[0,1,0],support:{kind:'terrain'}});
    else place(s,'stilt-deck');
    const item=tall?'stairs':'porch-steps';
    place(s,item,[0,h,1.426],[0,h,0]);
    const player=new Character({surface:(x,z)=>s.terrain(x,z),colliders:(x,z)=>s.colliders(x,z)});
    const start=tall?5.2:3.6;
    player.spawn(0,0,start);
    let largest=0;
    for(const sign of [-1,1]){
      for(let i=0;i<240&&(sign<0?player.feet[2]>.6:player.feet[2]<start);i++){
        const before=player.feet[1];
        player.update(1/120,{...idleInput,z:sign});
        largest=Math.max(largest,Math.abs(player.feet[1]-before));
      }
      expect(player.feet[1],String(player.feet)).toBeCloseTo(sign<0?h:0,2);
    }
    expect(player.feet[2]).toBeGreaterThanOrEqual(start);
    expect(largest).toBeLessThan(CHARACTER.stepHeight+.002);
  });
  it('rejects a staircase sunk into ground or hanging from a low platform',()=>{
    const s=plain();place(s,'stilt-deck');
    expect(solvePlacement(s,aim('stairs',[0,.84,1.46],[0,.84,0])).code).toBe('support');
  });
});

describe('cabin furniture',()=>{
  it.each(['sea-chest','shelves','bench','lantern','lantern-open'])('fastens every part of %s',id=>{
    const groups=solidComponents(kitSource(id)!,emptyVolume());
    expect(groups.map(g=>g.bounds)).toHaveLength(1);
    expect(mergeGeometry(kitGeometry(id)).length).toBeLessThanOrEqual(7);
  });
  it('sets lit lanterns on work surfaces without leaving their feet over the edge',()=>{
    const s=plain();
    const table=place(s,'table');
    const y=table.position[1]+.82;
    expect(solvePlacement(s,aim('lantern',[.764,y,0],[.70,0,1.3])).valid).toBe(false);
    const lamp=place(s,'lantern',[.21,y,0],[0,0,1.4]);
    expect(lamp.support).toEqual({kind:'furniture',socket:'top',id:table.id});
    expect(lamp.position[1]).toBeCloseTo(y);
    expect(s.placed.get(lamp.id)?.prop.variant).toBe(1);
    s.add({...lamp,state:{open:false}});
    expect(s.placed.get(lamp.id)?.prop.variant).toBe(0);
  });
});
