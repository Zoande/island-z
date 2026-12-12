import type {Point3} from './rocks';
import type {EditBrush} from './volume';

/** Tool dimensions are metres, cadence is milliseconds per completed stroke.
 * Every client predicts the same blade. Inventory choice is confirmed at use. */
export const toolSpecs={
  shovel:{label:'Field shovel',verb:'Scoop',interval:385,wood:3,stone:1,station:'hand',
    hint:'Scoop a broad bowl in soil or sand. Hold R to pack a hole with dirt or sand.'},
  pickaxe:{label:'Stone pickaxe',verb:'Mine',interval:435,wood:3,stone:4,station:'hand',
    hint:'Make deep, tapered cuts through bedrock. Aim sideways to tunnel.'},
  hatchet:{label:'Flint hatchet',verb:'Carve',interval:260,wood:2,stone:1,station:'hand',
    hint:'Carve small, precise notches in branches, boards and furniture.'},
  axe:{label:'Felling axe',verb:'Chop',interval:480,wood:5,stone:4,station:'hand',
    hint:'Bite a wide wedge into the trunk. Work around the remaining hinge to fell a tree.'},
  hammer:{label:'Stone hammer',verb:'Break',interval:410,wood:2,stone:3,station:'hand',
    hint:'Break broad, chipped sections of masonry. Hold R to rebuild a damaged edge.'},
  hoe:{label:'Garden hoe',verb:'Level',interval:320,wood:3,stone:1,station:'hand',
    hint:'Hold right-click and sweep across high spots to shave a level terrace.'},
} as const;
export type ToolId=keyof typeof toolSpecs;
export type WorkTool=ToolId|'hands';
export const toolIds=Object.keys(toolSpecs) as ToolId[];
export const workTool=(item?:string):WorkTool=>item&&Object.hasOwn(toolSpecs,item)?item as ToolId:'hands';
export const swingInterval=(tool?:WorkTool)=>tool&&tool!=='hands'?toolSpecs[tool].interval:250;
export const terraceHeight=(y:number)=>Math.floor((y-.045)*8)/8;
export function terracePlane(y:number,held?:number){
  return held!==undefined&&Number.isFinite(held)&&held<=y+.04&&held>y-.45?held:terraceHeight(y);
}
export function groundBrush(tool:WorkTool,center:Point3,axis:Point3,seed:number,origin:Point3,fill=false,plane?:number):EditBrush{
  const base={center,axis,seed,noiseOrigin:origin};
  if(fill){
    // Point back out of the contacted surface into the missing material.
    return {...base,axis:axis.map(v=>-v) as Point3,radius:.35,depth:.34,profile:'scoop'};
  }
  switch(tool){
    case 'shovel':return {...base,radius:.47,depth:.37,profile:'scoop'};
    case 'pickaxe':return {...base,radius:.255,depth:.68,profile:'point'};
    case 'hammer':return {...base,radius:.31,depth:.265,profile:'fracture'};
    case 'hoe':{
      const y=center[1]+origin[1];
      return {...base,axis:[0,-1,0],center:[center[0],center[1]+.28,center[2]],radius:.53,
        depth:y+.28-terracePlane(y,plane),profile:'plane'};
    }
    default:return {...base,radius:.175,depth:.15,profile:'scoop'};
  }
}
