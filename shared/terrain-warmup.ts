import {groundBrush} from './tools';
import {terrainRecord} from './terrain-volume';
import {terrainStroke,groundInputs} from './terrain-stroke';

/** Exercise the sloped, multi-cell path on isolated data during startup. The
 * disposable records never enter a scene, command queue or journal. */
export function practiceCuts(){
  return (['shovel','pickaxe','hands'] as const).map((tool,i)=>{
    const x=17+i*.12,z=-6-i*.04;
    const height=(x:number,z:number)=>.38+.12*(x-17)-.18*(z+6);
    const brush=groundBrush(tool,[x,height(x,z),z],[0,-.8,-.6],i+1,[0,0,0]);
    const stroke=terrainStroke(brush,brush.center);
    const cells=groundInputs(stroke,p=>terrainRecord(p,
      (a,b)=>({height:height(a,b),normal:[-.12,.98,.18]}),()=>[0,.74,.2,.06,0,0,0,0]));
    return {stroke,cells};
  });
}
