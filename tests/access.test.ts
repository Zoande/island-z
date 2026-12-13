import {expect,it} from 'vitest';
import {BuildScene} from '../shared/build-scene';
import {Character,idleInput} from '../shared/character';
import {doorChange} from '../shared/door-interaction';
import {solvePlacement} from '../shared/build-placement';
import {buildProp,validBuildObject,type BuildObject,type DoorRequest} from '../shared/object-registry';
import {sourceFor} from '../shared/destruction';
import {SparseVolume} from '../shared/volume';
import type {Point3} from '../shared/rocks';
import type {WorldGenerator} from '../shared/world';

const yard=()=>new BuildScene({config:{seed:'openings',islandSizeMeters:1024},height:()=>0,props:()=>[],surfaceWater:()=>null}as unknown as WorldGenerator);
function base(definitionId:string,position:Point3):BuildObject{
  return {id:crypto.randomUUID(),definitionId,position,rotation:0,normal:[0,1,0],support:{kind:'terrain'},variant:0};
}
function toggle(o:BuildObject,eye:Point3,direction:Point3):DoorRequest{
  return {objectId:o.id,eye,direction,action:'door',open:!o.state?.open,requestId:crypto.randomUUID()};
}

it('folds a shutter pair into the jambs, saves its state and restores the aperture on close',()=>{
  const s=yard(),wall=base('wall-wood',[0,0,0]);s.add(wall);
  const p=solvePlacement(s,{requestId:crypto.randomUUID(),definitionId:'shutters',variant:0,rotation:0,
    eye:[0,1.968,2],feet:[0,0,2],standing:true,direction:[0,0,-1]});
  expect(p.valid,p.reason).toBe(true);
  s.add(p.object);
  const change=doorChange(s,toggle(p.object,[0,1.64,2],[0,0,-1]));
  if(!change.ok)throw Error(change.error);
  const restored=JSON.parse(JSON.stringify(change.object));
  expect(validBuildObject(restored)).toBe(true);
  const peer=yard();peer.add(wall);peer.add(restored);
  expect(peer.raycast([0,1.64,1],[0,0,-1],2)).toBeNull();
  const field=new SparseVolume(sourceFor(buildProp(restored),peer.rocks));
  expect(field.distance([0,.5,0])).toBeGreaterThan(.34);
  const close=doorChange(peer,toggle(restored,[.52,1.64,2],[0,0,-1]));
  if(!close.ok)throw Error(close.error);
  peer.add(close.object);
  expect(peer.raycast([.05,1.64,1],[0,0,-1],2)?.solid?.id).toBe(restored.id);
  expect(validBuildObject({...wall,state:{open:true}})).toBe(false);
});
it('slides open a hatch above the floor, permits descent and protects a second player from closing it',()=>{
  const s=yard(),wall=base('wall-wood',[0,0,-1.5]);s.add(wall);
  const p=solvePlacement(s,{requestId:crypto.randomUUID(),definitionId:'loft-hatch',variant:0,rotation:0,
    eye:[0,1.968,.8],feet:[0,0,.8],standing:true,direction:[0,0,-1]});
  expect(p.valid,p.reason).toBe(true);
  s.add(p.object);
  const c=new Character({surface:(x,z)=>s.terrain(x,z),colliders:(x,z)=>s.colliders(x,z)});
  c.spawn(0,2.7,0);c.update(.06,idleInput);
  expect(c.feet[1]).toBeCloseTo(2.696);
  const change=doorChange(s,toggle(p.object,[0,1.8,0],[0,1,0]));
  if(!change.ok)throw Error(change.error);s.add(change.object);
  expect(s.raycast([0,1,0],[0,1,0],3)).toBeNull();
  for(let i=0;i<60;i++)c.update(1/60,idleInput);
  expect(c.feet[1]).toBeCloseTo(0);
  const close=toggle(change.object,[.7,1.8,0],[0,1,0]);
  expect(doorChange(s,close,[[0,1,0]])).toMatchObject({ok:false,code:'blocked'});
  expect(doorChange(s,close)).toMatchObject({ok:true});
  expect(s.grade(0,0,0)).toEqual(0);
});
it('sweeps the actual hinge path against nearby players between both endpoints',()=>{
  const s=yard(),wall=base('wall-brick',[0,0,0]);s.add(wall);
  const door=base('door-wood',[0,0,0]);
  door.support={kind:'wall',id:wall.id,socket:'opening'};
  s.add(door);
  const request=toggle(door,[0,1.8,2],[0,0,-1]);
  expect(doorChange(s,request).ok).toBe(true);
  expect(doorChange(s,request,[[.17,0,.72]])).toMatchObject({ok:false,code:'blocked'});
});

it.each([0,Math.PI/2])('climbs through a sliding hatch at yaw %f and steps back down in replay',yaw=>{
  const s=yard(),hatch=base('loft-hatch',[0,2.5,0]);
  hatch.rotation=yaw;hatch.state={open:false};s.add(hatch);
  const c=Math.cos(yaw),a=Math.sin(yaw);
  const placed=solvePlacement(s,{requestId:crypto.randomUUID(),definitionId:'ladder',variant:0,rotation:0,
    eye:[0,1.968,0],feet:[0,0,0],standing:true,direction:[0,1,0]});
  expect(placed.valid,placed.reason).toBe(true);
  s.add(placed.object);
  const make=()=>new Character({surface:(x,z)=>s.terrain(x,z),colliders:(x,z)=>s.colliders(x,z)});
  const player=make();
  player.spawn(0,0,0);
  const grip={...idleInput,jump:true};
  for(let i=0;i<80;i++)player.update(1/120,grip);
  expect(player.feet[1]).toBeLessThan(.45);
  const change=doorChange(s,toggle(hatch,[0,1.96,0],[0,1,0]));
  if(!change.ok)throw Error(change.error);
  s.add(change.object);
  for(let i=0;i<59;i++)player.update(1/120,grip);
  expect(player.feet[1]).toBeGreaterThan(1.4);
  const replay=make();replay.restore(player.capture());
  for(let i=0;i<130;i++){
    player.update(1/120,grip);replay.update(1/120,grip);
  }
  expect(player.feet[1]).toBeCloseTo(2.7);
  expect(player.grounded).toBe(true);
  expect(replay.capture()).toEqual(player.capture());
  player.spawn(-.30*a,2.7,-.30*c);
  for(let i=0;i<170;i++)player.update(1/120,{...grip,sprint:true});
  expect(player.feet[1]).toBeCloseTo(0);
  expect(player.grounded).toBe(true);
});
