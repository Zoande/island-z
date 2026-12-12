import {describe,expect,it} from 'vitest';
import {actionBrush,localPoint,recordFor} from '../shared/destruction';
import {brushDistance} from '../shared/volume';
import {excavate,groundDelta,replayGround,terrainStroke} from '../shared/terrain-stroke';
import {terrainRecord} from '../shared/terrain-volume';
import {addItems,countItem,craftRecipe,emptyInventory,validateInventory} from '../shared/inventory';
import {groundBrush,terraceHeight,toolIds,workTool,type WorkTool} from '../shared/tools';
import type {Point3} from '../shared/rocks';

const ground=(p:Point3)=>terrainRecord(p,()=>({height:.8,normal:[0,1,0]}),()=>[0,1,0,0,0,0,0,0]);
const base:Point3=[0,.8,0];
const hit=(tool:WorkTool)=>terrainStroke(actionBrush(ground(base),base,[0,-1,0],false,125,tool),base);
describe('craftable tools',()=>{
  it('crafts each tool, validates the equipped identity and keeps tools unstacked',()=>{
    for(const id of toolIds){
      const bag=addItems(addItems(emptyInventory(),'wood',20)!,'stone',20)!;
      const used=craftRecipe(bag,id)!;
      expect(validateInventory(used)).toBe(true);
      expect(countItem(used,id)).toBe(1);
      const slot=used.slots.find(s=>s?.item===id)!;
      expect(workTool(slot.item)).toBe(id);
      slot.count++;
      expect(validateInventory(used)).toBe(false);
    }
    expect(workTool('constructor')).toBe('hands');
    expect(workTool('wood')).toBe('hands');
  });
  it('scoops a wide bowl, mines a deep channel and scrapes a small handful',()=>{
    const shovel=hit('shovel').brush,pick=hit('pickaxe').brush;
    expect(brushDistance([.35,.72,0],shovel)).toBeLessThan(0);
    expect(brushDistance([.35,.72,0],pick)).toBeGreaterThan(0);
    expect(brushDistance([0,.25,0],shovel)).toBeGreaterThan(0);
    expect(brushDistance([0,.25,0],pick)).toBeLessThan(0);
    expect(brushDistance([.13,.25,0],pick)).toBeGreaterThan(0);
    const volume=excavate(hit('hands'),ground).removed;
    expect(volume).toBeGreaterThan(0);
    expect(excavate(hit('shovel'),ground).removed).toBeGreaterThan(volume*8);
  });
  it('holds a repeatable terrace elevation over uneven ground',()=>{
    const plane=terraceHeight(.785);
    for(const y of [.785,.825,.9]){
      const brush=groundBrush('hoe',[0,y,0],[.6,-.8,0],5,[0,0,0],false,plane);
      expect(brushDistance([.21,plane,0],brush)).toBeCloseTo(0,6);
      expect(brushDistance([.21,plane+.02,0],brush)).toBeLessThan(0);
    }
  });
  it('keeps the axe blade horizontal across differently rotated pieces',()=>{
    const point:Point3=[.4,1.3,-.48];
    for(const rotation of [0,.5,1.3,3.8]){
      const board=recordFor('wall',{kind:'wall-wood',x:0,y:0,z:0,scale:1,rotation,variant:0},[]);
      const axe=actionBrush(board,point,[0,0,1],false,10,'axe');
      expect(brushDistance(localPoint(board,[.53,1.30,-.4]),axe)).toBeLessThan(0);
      expect(brushDistance(localPoint(board,[.4,1.43,-.4]),axe)).toBeGreaterThan(0);
      expect(brushDistance(localPoint(board,[.4,1.36,-.28]),axe)).toBeGreaterThan(0);
    }
  });
  it('replays every profile across a four-way seam',()=>{
    for(const tool of [...toolIds,'hands'] as WorkTool[]){
      const stroke=hit(tool),{records,removed}=excavate(stroke,ground);
      expect(removed).toBeGreaterThan(0);
      const replayed=replayGround(groundDelta(stroke,records),ground);
      expect(replayed).toEqual(records);
    }
  });
});
