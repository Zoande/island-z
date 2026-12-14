import type {TreeSolidAsset} from './destruction';
import type {Box} from './inclined-box';
import type {Point3} from './rocks';
import type {Stem} from './timber';
import type {Prop,WorldGenerator} from './world';
import {hash} from './noise';

export interface Windfall extends TreeSolidAsset {
  label:string; stems:Stem[]; body:Box[];
}
// The cut volume stays in log space. No voxel data, falling actor or
// network identity is allocated for an untouched piece of deadwood.
function form(label:string,material:string,length:number,r:number,limbs:[Point3,Point3,number,number][]):Windfall{
  const stem=(a:Point3,b:Point3,r0:number,r1:number):Stem=>({type:'capsule',a,b,r0,r1,material});
  const h=r*.79;
  const stems=[stem([-length/2,h,0],[length/2,h,0],r,r*.7),
    ...limbs.map(([a,b,r0,r1])=>stem(a,b,r0,r1))];
  const body:Box[]=Array.from({length:3},(_,i)=>{
    const diameter=r*(1.85-.18*i),end=i===0?-.11:i===2?.07:0;
    return {center:[(i-1)*length/3+end,h,0],size:[length/3+2*Math.abs(end),diameter,diameter]};
  });
  return {version:1,label,stems,body,primitives:stems,foliageAnchors:[]};
}
export const windfalls=[
  form('Fallen cedar','dead-cedar-bark',5.04,.389,[
    [[-1.6,.37,0],[-1.85,1.08,-.28],.133,.075],
    [[-1.79,.94,-.21],[-2.09,1.23,-.14],.067,.023],
    [[.26,.28,0],[.5,.57,.45],.15,.082],
    [[1.63,.32,0],[2.12,.84,-.43],.097,.064],
    [[2.3,.29,0],[2.86,.18,-.34],.138,.061],
    [[-2.37,.37,.11],[-2.82,.76,.55],.15,.074],
    [[-2.51,.3,0],[-3.14,.11,-.54],.125,.059],
  ]),
  form('Snapped birch','peeling-birch-bark',3.76,.233,[
    [[-.91,.19,0],[-.56,.74,.27],.086,.053],
    [[-.58,.66,.23],[-.4,.74,.47],.041,.018],
    [[.58,.22,-.09],[1.24,.51,-.53],.104,.056],
    [[1.74,.19,.04],[2.51,.11,.43],.096,.04],
    [[2.12,.16,.22],[2.38,.42,.33],.042,.022],
  ]),
  form('Driftwood','drift-bark',3.33,.266,[
    [[-.92,.25,0],[-1.25,.39,-.61],.15,.081],
    [[-1.63,.19,.08],[-1.79,.63,.18],.131,.063],
    [[-1.59,.23,0],[-2.17,.2,.35],.114,.062],
    [[1.19,.2,0],[1.82,.27,-.35],.122,.086],
  ])
];

/** One global candidate per cell. Only level-zero decorative plants use
 * the margin. The cuttable trunk itself has exactly one owner at each LOD. */
export function windfallPatches(world:WorldGenerator,x0:number,z0:number,extent:number,detail:boolean,out:Prop[]){
  const relief=world.relief;
  if(!relief)return;
  const seed=world.seed,x1=x0+extent,z1=z0+extent;
  const inside=(x:number,z:number)=>x>=x0&&x<x1&&z>=z0&&z<z1;
  const [lx,lz]=relief.landing;
  const place=(x:number,z:number,variant:number,scale:number,rotation:number)=>{
    const s=world.sample(x,z);
    if(s.normal[1]<.945||s.height<.8||world.surfaceWater(x,z))return;
    if(inside(x,z))out.push({kind:'windfall',x,y:s.height,z,variant,scale,rotation,normal:s.normal});
    if(!detail||variant===2)return;
    const c=Math.cos(rotation),t=Math.sin(rotation);
    // Fungi favour the damp seam where rotting bark touches the forest floor.
    for(let i=0;i<8;i++){
      const along=(i<4?-.83:.97)+(hash(x*9+i,z*9,seed+2653)-.5)*.81;
      const side=(i<4?1:-1)*(.51+hash(x*9+i,z*9,seed+2654)*.69);
      const px=x+(c*along+t*side)*scale,pz=z+(c*side-t*along)*scale;
      if(!inside(px,pz))continue;
      const plant=world.sample(px,pz);
      if(plant.normal[1]<.84||plant.height<1||world.surfaceWater(px,pz))continue;
      out.push({kind:'grass',x:px,y:plant.height,z:pz,variant:4+(i%4===0?9:i<4?22:21),
        scale:.72+hash(x*9+i,z*9,seed+2655)*.64,rotation:i*2.39,normal:plant.normal});
    }
  };
  if(relief.cove.scale>.70&&lx+33>=x0&&lx-33<x1&&lz+29>=z0&&lz-29<z1){
    place(lx+18.74,lz-12.65,0,1.06,.53);
    place(lx+12.42,lz-6.46,1,.92,-.72);
    place(lx-19.32,lz-20.63,2,.97,1.25);
  }
  const step=21,m=detail?3:0;
  for(let j=Math.floor((z0-m)/step);j<Math.ceil((z1+m)/step);j++)
    for(let i=Math.floor((x0-m)/step);i<Math.ceil((x1+m)/step);i++){
      const chance=hash(i,j,seed+2656);
      if(chance>.4)continue;
      const x=(i+.18+.64*hash(i,j,seed+2657))*step,z=(j+.18+.64*hash(i,j,seed+2658))*step;
      if(x<x0-m||x>=x1+m||z<z0-m||z>=z1+m||Math.hypot(x-lx,z-lz)<31||
        relief.nearVault(x,z,7)||relief.trailDistance(x,z)<4.4||world.coastDistance(x,z)<3)continue;
      const s=world.sample(x,z),beach=s.weights[0]>.46;
      if(s.normal[1]<.945||s.height<.8||(!beach&&chance>.33*s.forest)||world.water.sample(x,z)?.spring)continue;
      const cx=Math.floor(x/11),cz=Math.floor(z/11);
      let blocked=false;
      for(let dz=-1;dz<=1&&!blocked;dz++)for(let dx=-1;dx<=1;dx++){
        const tree=world.treeCandidate(cx+dx,cz+dz);
        if(tree&&Math.hypot(tree.x-x,tree.z-z)<4.25){blocked=true;break;}
      }
      if(blocked)continue;
      const variant=beach?2:hash(i,j,seed+2659)<.48?1:0;
      const alongContour=Math.atan2(s.normal[0],s.normal[2]);
      const rotation=alongContour+(hash(i,j,seed+2660)-.5)*(beach?.49:2.6);
      place(x,z,variant,.78+hash(i,j,seed+2661)*.41,rotation);
    }
}
