import {validChest,type ChestState} from './storage';
import {construction,type BuildModule,type FrameFit} from './framing';
import type {Box as ObjectBox} from './inclined-box';
import {forestVariants} from './species';
import {partsFor} from './joinery';
import {toolIds,toolSpecs,type ToolId} from './tools';
import type {Prop} from './world';
import type {Point3} from './rocks';

export const OBJECT_SCHEMA_VERSION=1;
export type BuiltKind=BuildModule|'sea-chest'|'lantern'|'shelves'|'bench'|'shutters'|'loft-hatch'|'wall-wood'|'wall-stone'|'wall-log'|'wall-brick'|'floor-wood'|'floor-stone'|'roof-wood'|'roof-stone'|'torch'|'torch-wall'|'campfire'|'bed'|'table'|'crafting-desk'|'chair'|'door-wood'|'door-reinforced'|'window';
/** Inventory-only items are not world objects and cannot be placed as props. */
export interface InventoryItemDefinition {readonly id:'crutches'|'bandage'|ToolId;readonly label:string;readonly icon:string;readonly stackLimit:number;readonly offhand:boolean}
const inventoryItemDefinitions:readonly InventoryItemDefinition[]=Object.freeze([
  ...toolIds.map(id=>Object.freeze({id,label:toolSpecs[id].label,icon:id,stackLimit:1,offhand:false})),
  Object.freeze({id:'crutches',label:'Crutches',icon:'crutches',stackLimit:1,offhand:true}),
  Object.freeze({id:'bandage',label:'Bandage',icon:'bandage',stackLimit:100,offhand:false}),
]);
export const inventoryItems:ReadonlyMap<string,InventoryItemDefinition>=new Map(inventoryItemDefinitions.map(item=>[item.id,item]));
export function inventoryItem(id:string):InventoryItemDefinition|undefined{return inventoryItems.get(id);}
export type {Box as ObjectBox} from './inclined-box';
export interface ObjectVariant {kind:Prop['kind'];model:number;scale:number}
export interface ObjectDefinition {
  readonly id:string;readonly label:string;readonly frame?:FrameFit|'hatch';readonly family:'frame'|'rock'|'tree'|'wall'|'fixture'|'floor'|'roof'|'furniture'|'attachment';
  readonly icon:string;readonly variants:readonly ObjectVariant[];
  readonly wall?:{width:number;height:number;depth:number};
  readonly fixture?:{radius:number;height:number};
  readonly light?:{height:number;radius:number;color:readonly[number,number,number];power:number;offset?:readonly[number,number,number]};
  readonly slab?:{width:number;depth:number;height:number};
  readonly boxes?:readonly ObjectBox[];
  readonly openBoxes?:readonly ObjectBox[];
  readonly asset?:'blender';readonly material?:string;
  readonly attachment?:'door'|'window'|'mount';
  readonly supportSamples?:readonly Point3[];
  readonly destruction?:{mode:'voxel'|'whole';hardness:number;repairable:boolean;tree?:boolean};
}
const definitions:ObjectDefinition[]=[
  {id:'rock',label:'Rock',family:'rock',icon:'rock',variants:[1.25,2.7].flatMap(scale=>Array.from({length:12},(_,model)=>({kind:'rock',model,scale})))},
  {id:'tree',label:'Tree',family:'tree',icon:'tree',variants:[...(['oak','birch']as const).flatMap(kind=>Array.from({length:6},(_,model)=>({kind,model,scale:1}))),...Array.from({length:3},(_,model)=>({kind:'palm' as const,model,scale:1})),...forestVariants]},
  {id:'wall-wood',label:'Wood wall',family:'wall',icon:'wood',variants:[{kind:'wall-wood',model:0,scale:1}],wall:{width:3,height:2.5,depth:.22}},
  {id:'wall-stone',label:'Stone wall',family:'wall',icon:'stone',variants:[{kind:'wall-stone',model:0,scale:1}],wall:{width:3,height:2.5,depth:.32}},
  {id:'torch',label:'Torch',family:'fixture',icon:'torch',variants:[{kind:'torch',model:0,scale:1}],fixture:{radius:.14,height:1.65},light:{height:1.83,radius:18,color:[1,.42,.10],power:70}},
];
const one=(kind:BuiltKind):ObjectVariant[]=>[{kind,model:0,scale:1}];
definitions.push(
  {id:'wall-log',label:'Log wall',family:'wall',icon:'wood',variants:one('wall-log'),wall:{width:3,height:2.5,depth:.34},asset:'blender',material:'oak-bark'},
  {id:'wall-brick',label:'Brick wall',family:'wall',icon:'stone',variants:one('wall-brick'),wall:{width:3,height:2.5,depth:.26},material:'brick'},
  ...(['floor','roof']as const).flatMap(family=>(['wood','stone']as const).map(material=>({id:`${family}-${material}`,label:`${material==='wood'?'Timber':'Stone'} ${family}`,family,icon:family,variants:one(`${family}-${material}`),slab:{width:3,depth:3,height:.20},material:`wall-${material}`}))),
  {id:'torch-wall',label:'Wall torch',family:'attachment',icon:'torch',variants:one('torch-wall'),attachment:'mount',supportSamples:[[-.12,.15,-.02],[.12,.15,-.02],[-.12,.70,-.02],[.12,.70,-.02]],boxes:[{center:[0,.42,.12],size:[.30,.84,.28]}],light:{height:.90,radius:18,color:[1,.42,.10],power:70,offset:[0,0,.12]}},
  {id:'campfire',label:'Campfire',family:'fixture',icon:'fire',variants:one('campfire'),fixture:{radius:.68,height:.35},asset:'blender',light:{height:.55,radius:15,color:[1,.37,.08],power:90}},
  ...(['bed','table','crafting-desk','chair'] as const).map(id=>({
    id,label:({bed:'Linen bed',table:'Trestle table','crafting-desk':'Crafting desk',chair:'Spindle chair'})[id],
    family:'furniture' as const,icon:id==='crafting-desk'?'table':id,variants:one(id),material:'wall-wood',
    boxes:partsFor(id)!.filter(p=>!p.detail).map(({center,size})=>({center,size})),
  })),
  ...(['door-wood','door-reinforced']as const).map(id=>({id,label:id==='door-wood'?'Timber door':'Braced door',family:'attachment' as const,icon:'door',variants:one(id),attachment:'door' as const,boxes:[{center:[0,1.14,0]as Point3,size:[1.10,2.28,.08]as Point3}],asset:'blender' as const})),
  {id:'window',label:'Window',family:'attachment',icon:'window',variants:one('window'),attachment:'window',supportSamples:[[-.65,.2,0],[-.65,.8,0],[.65,.2,0],[.65,.8,0],[0,0,0],[0,1.05,0]],boxes:[{center:[-.60,.525,0],size:[.10,1.05,.14]},{center:[.60,.525,0],size:[.10,1.05,.14]},{center:[0,.05,0],size:[1.3,.10,.14]},{center:[0,1,0],size:[1.3,.10,.14]},{center:[0,.525,0],size:[.045,.95,.07]}],asset:'blender'},
);
function kitBoxes(id:string){
  return partsFor(id)!.filter(p=>!p.detail).map(({center,size,incline})=>({center,size,incline}));
}
definitions.push(
  ...(['sea-chest','shelves','bench','lantern']as const).map(id=>({
    id,label:({'sea-chest':'Ironbound chest',shelves:'Cupboard',bench:'Timber bench',lantern:'Storm lantern'})[id],
    icon:id,family:'furniture' as const,variants:one(id),material:'wall-wood',boxes:kitBoxes(id),
    ...(id==='lantern'?{openBoxes:kitBoxes('lantern-open'),
      light:{height:.213,radius:10,color:[1,.61,.255]as const,power:33}}:{}),
  })),
  {id:'shutters',label:'Folding shutters',icon:'shutters',family:'attachment',attachment:'window',
    variants:one('shutters'),boxes:kitBoxes('shutters'),openBoxes:kitBoxes('shutters-open'),
    supportSamples:[[-.65,.17,0],[-.65,.89,0],[.65,.17,0],[.65,.89,0]]},
  {id:'loft-hatch',label:'Sliding loft hatch',icon:'loft-hatch',family:'floor',frame:'hatch',
    variants:one('loft-hatch'),boxes:kitBoxes('loft-hatch'),openBoxes:kitBoxes('loft-hatch-open'),
    slab:{width:3,depth:3,height:.2}},
);
for(const {id,label,fit} of construction){
  const deck=fit==='deck',roof=fit==='ridge'||fit==='shed';
  definitions.push({id,label,icon:id,family:deck?'floor':roof?'roof':'frame',variants:one(id),material:'wall-wood',frame:fit,
    slab:deck||roof?{width:3,depth:3,height:.20}:undefined,
    boxes:kitBoxes(id),
  });
}
for(const d of definitions){const voxel=['frame','rock','tree','wall','roof'].includes(d.family);Object.assign(d,{destruction:{mode:voxel?'voxel':'whole',hardness:d.family==='rock'||d.id.includes('stone')?2.5:d.id.includes('brick')?2:1,repairable:!d.openBoxes&&['frame','wall','roof','floor','furniture'].includes(d.family),tree:d.family==='tree'}});}
/** Stable save/network IDs. New object types register dimensions, assets and rules here. */
function freezeBoxes(boxes?:readonly ObjectBox[]){
  return boxes&&Object.freeze(boxes.map(b=>Object.freeze({
    incline:b.incline&&Object.freeze(b.incline),
    center:Object.freeze(b.center)as unknown as Point3,size:Object.freeze(b.size)as unknown as Point3,
  })));
}
export const objectRegistry:ReadonlyMap<string,ObjectDefinition>=new Map(definitions.map(d=>[d.id,Object.freeze({
  ...d,variants:Object.freeze(d.variants.map(v=>Object.freeze(v))),wall:d.wall&&Object.freeze(d.wall),
  slab:d.slab&&Object.freeze(d.slab),boxes:freezeBoxes(d.boxes),openBoxes:freezeBoxes(d.openBoxes),
  fixture:d.fixture&&Object.freeze(d.fixture),light:d.light&&Object.freeze({...d.light,
    color:Object.freeze(d.light.color),offset:d.light.offset&&Object.freeze(d.light.offset)}),
})]));
export function canToggle(d:ObjectDefinition){return d.attachment==='door'||!!d.openBoxes;}
export const hotbarSlots:readonly(readonly string[]|null)[]=Object.freeze([
  ['rock'],['tree'],['wall-wood','wall-stone','wall-log','wall-brick'],['floor-wood','floor-stone','loft-hatch',...construction.filter(d=>!['ridge','shed','gable'].includes(d.fit)).map(d=>d.id)],['roof-wood','roof-stone','roof-cedar','roof-lean','gable-vent'],['torch','torch-wall','campfire'],['bed','table','crafting-desk','chair','sea-chest','lantern','shelves','bench'],['door-wood','door-reinforced','window','shutters'],null,
].map(group=>group&&Object.freeze(group)));
export function catalogueChoices(slot:number):{definitionId:string;variant:number}[]{return (hotbarSlots[slot]??[]).flatMap(definitionId=>objectDefinition(definitionId).variants.map((_,variant)=>({definitionId,variant})));}
export function objectDefinition(id:string):ObjectDefinition {const definition=objectRegistry.get(id);if(!definition)throw new Error(`Unknown object type: ${id}`);return definition;}
export type SnapSocket='left'|'right'|'top'|'front'|'back'|'opening'|'mount';
export type BuildSupport={kind:'terrain'}|{kind:'rock';id:string}|{kind:'wall'|'floor'|'roof'|'furniture';id:string;socket:SnapSocket};
export interface BuildObject {
  id:string;definitionId:string;variant:number;position:Point3;rotation:number;normal:Point3;support:BuildSupport;
  state?:{open:boolean};
  storage?:ChestState;
}
export interface BuildRequest {
  worldKey?:string;
  requestId:string;definitionId:string;variant:number;rotation:number;
  eye:Point3;direction:Point3;feet:Point3;standing:boolean;
  /** Additional tilt around the deterministic placement axis; floor-only, radians. */
  tilt?:number;
  expected?:{position:Point3;rotation:number;support:BuildSupport;normal?:Point3};
}
export type BuildResult={ok:true;object:BuildObject;revision:number}|{ok:false;error:string;code:string};
export const BUILD_REACH=10,BUILD_CELL=512,SNAP_DISTANCE=.8;
export function buildProp(object:BuildObject):Prop {
  const v=objectDefinition(object.definitionId).variants[object.variant];
  if(!v)throw new Error('Unknown object variant');
  let [x,y,z]=object.position,rotation=object.rotation;
  if(objectDefinition(object.definitionId).attachment==='door'&&object.state?.open){x+=-.55*Math.cos(rotation)+.55*Math.sin(rotation);z+=.55*Math.sin(rotation)+.55*Math.cos(rotation);rotation+=Math.PI/2;}
  return {kind:v.kind,x,y,z,rotation,normal:object.normal,scale:v.scale,variant:object.state?.open&&objectDefinition(object.definitionId).openBoxes?1:v.model};
}
export function buildCell(x:number,z:number):string {return `${Math.floor(x/BUILD_CELL)}:${Math.floor(z/BUILD_CELL)}`;}
export function validBuildObject(value:unknown):value is BuildObject {
  const o=value as BuildObject;if(!o||typeof o.id!=='string'||o.id.length>100||typeof o.definitionId!=='string')return false;
  const definition=objectRegistry.get(o.definitionId);
  const vector=(v:unknown)=>Array.isArray(v)&&v.length===3&&v.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<1e9);
  return !!definition&&Number.isInteger(o.variant)&&!!definition.variants[o.variant]&&vector(o.position)&&vector(o.normal)
    &&Math.abs(Math.hypot(...o.normal)-1)<.001&&Number.isFinite(o.rotation)&&!!o.support
    &&(definition.family!=='floor'||o.normal[1]>=(definition.frame?.99999:.5))
    &&(o.storage===undefined||o.definitionId==='sea-chest'&&validChest(o.storage))
    &&(o.state===undefined||!!o.state&&typeof o.state.open==='boolean'&&canToggle(definition))
    &&(o.support.kind==='terrain'||o.support.kind==='rock'&&typeof o.support.id==='string'||['wall','floor','roof','furniture'].includes(o.support.kind)&&'id'in o.support&&typeof o.support.id==='string'&&'socket'in o.support&&['left','right','top','front','back','opening','mount'].includes(o.support.socket));
}
export interface DoorRequest {action:'door';requestId:string;worldKey?:string;objectId:string;open:boolean;eye:Point3;direction:Point3}
