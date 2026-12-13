import {hash,seedHash} from './noise';
import {treeSpecies,treeSize,type ForestSpecies} from './species';
import type {Point3} from './rocks';
import type {Stem} from './timber';
import type {TreeSolidAsset} from './destruction';

export interface Bough {
  start:Point3;
  elbow:Point3;
  end:Point3;
  angle:number;
  length:number;
  level:number;
}
export interface TreeForm extends TreeSolidAsset {
  trunk:Stem[];
  roots:Stem[];
  limbs:Stem[];
  boughs:Bough[];
  height:number;
  radius:number;
}

/** One canonical skeleton per variant. Instances only carry position,
 * azimuth and scale. The smallest structural tip is wider than two samples
 * so oblique branches stay attached under six-neighbour connectivity. */
const trees=new Map<string,TreeForm>();
export function treeForm(kind:ForestSpecies,variant:number):TreeForm{
  const key=kind+'-'+variant,cached=trees.get(key);if(cached)return cached;
  const traits=treeSpecies[kind],{height,radius}=treeSize(kind,variant),seed=seedHash('forest-v1:'+key);
  const wood=traits.bark+'-bark';
  const unit=(i:number,salt:number)=>hash(i,salt,seed);
  const limb=(a:Point3,b:Point3,r0:number,r1:number):Stem=>({type:'capsule',a,b,r0,r1,material:wood});
  const lean=traits.lean*(variant?.68:1);
  const trunk:Stem[]=[],roots:Stem[]=[],limbs:Stem[]=[],boughs:Bough[]=[];
  const base:Point3=[0,-.055,0];
  const rings=[base];
  for(let i=1;i<=10;i++){
    const t=i/10;
    const bend=t*t*(1.12-.12*t);
    const sway=(.35+.65*t)*Math.sin(t*7.9+variant)*lean*.32;
    const p:Point3=[lean*bend+sway*t,height*t,lean*.22*t*Math.sin(t*7+1.6)+.036*t*unit(i,2)];
    rings.push(p);
    const a=radius*(1-(i-1)*.093),b=radius*(1-i*.093);
    trunk.push(limb(rings[i-1],p,i===1?a*1.14:a,Math.max(.044,b)));
  }
  // Exposed buttress roots taper and dive into the ground beyond the trunk.
  for(let i=0;i<7;i++){
    const a=(i+unit(i,6)*.46)*Math.PI*2/7;
    const d=radius*(2.5+unit(i,7)*1.9);
    const h=.14+radius*unit(i,8)*1.3;
    const start:Point3=[0,h+.25,0],elbow:Point3=[Math.cos(a)*d*.56,h*.66+.1,Math.sin(a)*d*.56];
    const end:Point3=[Math.cos(a+.13)*d,-.04,Math.sin(a+.13)*d];
    roots.push(limb(start,elbow,radius*.48,radius*.303),limb(elbow,end,radius*.312,.042));
  }
  const conifer=traits.form==='spire';
  for(let i=0;i<traits.limbs;i++){
    const f=(i+unit(i,10)*.68)/traits.limbs;
    const t=traits.bare+f*(.987-traits.bare);
    const row=Math.min(9,Math.floor(t*10));
    const a=rings[row],b=rings[row+1],fraction=t*10-row;
    const start=a.map((v,k)=>v+(b[k]-v)*fraction) as Point3;
    const angle=i*2.39996323+.51*unit(i,13)+variant*1.49;
    const span=traits.crown*(variant?.88:1);
    const spread=conifer?.19+.89*(1-f)**.85:traits.form==='column'?.48+.54*Math.sin(f*3.1)
      :traits.form==='umbrella'?.72+.37*Math.sin(f*4.2):.46+.63*Math.sin(.35+f*3.0);
    const reach=span*spread*(.77+.34*unit(i,14));
    const lift=conifer?(.18+f*.42-unit(i,15)*.39)*reach:Math.min(height*(1.11-t),reach*(.42+.68*unit(i,16)));
    const drape=traits.form==='weeping',sweep=(unit(i,18)-.5)*.84;
    const elbow:Point3=[start[0]+Math.cos(angle)*reach*.52,start[1]+lift*(drape?.91:.35),start[2]+Math.sin(angle)*reach*.52];
    const end:Point3=[elbow[0]+Math.cos(angle+sweep)*reach*.48+(traits.form==='crooked'?.52:0),
      start[1]+lift-(drape?1.12:0),elbow[2]+Math.sin(angle+sweep)*reach*.48];
    const thick=Math.max(.052,Math.min(.224,radius*(1.03-t*.8)*(conifer?.4:.56))*(.8+unit(i,17)*.37));
    limbs.push(limb(start,elbow,thick,Math.max(.046,thick*.63)),limb(elbow,end,Math.max(.046,thick*.66),.036));
    boughs.push({start,elbow,end,angle,length:reach,level:f});
  }
  const tree:TreeForm={version:1,height,radius,trunk,roots,limbs,boughs,primitives:[...trunk,...roots,...limbs],foliageAnchors:boughs.map(b=>b.end)};
  trees.set(key,tree);
  return tree;
}
