import {windfalls} from '../shared/windfall';
import {hash,seedHash} from '../shared/noise';
import {treeForm} from '../shared/tree-form';
import {treeSpecies,type ForestSpecies} from '../shared/species';
import {stemFrame,type Stem} from '../shared/timber';
import type {Point3} from '../shared/rocks';
import type {GeometryData} from './geometry';
import {turned,poseGeometry,type Ring} from './craft-geometry';
import {mergeVolumeMeshes} from '../shared/mesh-refinement';
import {Sprays} from './sprays';

function limb(s:Stem,sides:number){
  const f=stemFrame(s);
  const piece=turned(s.material,[[-s.r0*.38,s.r0],[f.length+s.r1*.24,s.r1]],sides);
  const v=piece.vertices;
  for(let i=0;i<v.length;i+=16){
    v[i+6]*=Math.max(s.r0*3,.32);v[i+7]*=.23;
  }
  return poseGeometry(piece,s.a,f.rotation);
}
const mixPoint=(a:Point3,b:Point3,t:number):Point3=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
const offset=(p:Point3,azimuth:number,r:number,y:number):Point3=>[p[0]+Math.cos(azimuth)*r,p[1]+y,p[2]+Math.sin(azimuth)*r];

/** Three nested levels. Trunk and primary bough positions stay identical as
 * secondary shoots and bark detail fall away. Only two material draws per tree. */
export function forestGeometry(kind:ForestSpecies,variant:number,lod:number):GeometryData[]{
  const t=treeForm(kind,variant),style=treeSpecies[kind],seed=seedHash('crown:'+kind+variant);
  const conifer=style.form==='spire',drooping=style.form==='weeping';
  const rings:Ring[]=[];
  for(const [i,s] of t.trunk.entries()){
    if(lod===2&&i%2===1)continue;
    rings.push([s.a[1],s.r0,s.r0,s.a[0],s.a[2]]);
  }
  const tip=t.trunk.at(-1)!;
  rings.push([tip.b[1],tip.r1,tip.r1,tip.b[0],tip.b[2]]);
  const body=turned(tip.material,rings,[20,10,6][lod]);
  for(let i=0;i<body.vertices.length;i+=16){
    body.vertices[i+6]*=Math.max(1,3.8*t.radius);
    body.vertices[i+7]*=.276;
  }
  const pieces=[body];
  if(lod===0)for(const s of t.roots)pieces.push(limb(s,7));
  if(lod<2)for(const [i,s] of t.limbs.entries()){
    if(lod===1 && (i%2===1||s.r0<.08))continue;
    pieces.push(limb(s,lod?4:s.r0>.09?8:5));
  }
  const sprays=new Sprays(kind+'-foliage');
  for(const [i,b] of t.boughs.entries()){
    const random=(j:number)=>hash(i,j,seed);
    const wide=conifer?.64:style.form==='column'?.78:.88;
    const spread=Math.max(.94,b.length*wide)*(1+lod*.185);
    const up=conifer?.06:drooping?-.08:.45;
    const length=spread*(.79+random(1)*.24);
    const tip=offset(b.end,b.angle,length*.28,length*up);
    // Primary, curved fans form a canopy that reads from above and below.
    sprays.add(mixPoint(b.start,b.elbow,.31),tip,spread*1.36,(random(2)-.5)*.8,b.elbow,lod?0:spread*.095);
    for(const side of [-1,1]){
      const root=mixPoint(b.elbow,b.end,.29);
      const end=offset(tip,b.angle+side*1.28,length*.36,length*(conifer?.17:.31));
      sprays.add(root,end,spread*.97,side*(.91+random(3)*.52),root,lod?0:length*.094);
    }
    const pairs=lod===0?4:lod===1?2:0;
    for(let j=0;j<pairs;j++)for(const side of [-1,1]){
      const f=(j+random(j+4)*.5)/pairs;
      const root=f<.38?mixPoint(b.start,b.elbow,.42+f*1.48):mixPoint(b.elbow,b.end,(f-.38)*1.45);
      const angle=b.angle+side*(1.62-f*.95+random(23+j)*.31);
      const rise=conifer?random(j+7)*.35-.05:.58+random(j+7)*.55;
      const end=offset(root,angle,length*(.53+.24*random(9+j)),length*rise);
      sprays.add(root,end,spread*(.60+random(19+j)*.25),side*(.25+random(59+j)*.89),root,lod?0:length*.092);
    }
    if(drooping)for(let j=0;j<4-lod;j++){
      const anchor=mixPoint(b.elbow,b.end,.28+random(35+j)*.71);
      const start=offset(anchor,b.angle+j,spread*.23,.26);
      const end=offset(start,b.angle,.18+random(j+28)*.95,-Math.min(start[1]-.5,1.4+random(j+16)*2.5));
      sprays.add(start,end,1.14+lod*.33,j*.81,anchor,lod?0:.32);
    }
  }
  for(let j=0;j<6;j++){
    const p=t.trunk[9].a;
    const q=offset(tip.b,j*2.39,conifer?.64:1.04,conifer?.95:.87);
    sprays.add(p,q,conifer?1.38:2.1,j*1.11,p);
  }
  return [...mergeVolumeMeshes(pieces),sprays.mesh()];
}

// Weathered, snapped ends with exposed growth rings. Use the same tapered
// stems as the sparse volume, including branch stubs and the root flare.
export function windfallGeometry(variant:number,far:boolean){
  const {stems}=windfalls[variant],pieces:GeometryData[]=[];
  stems.forEach((s,i)=>{
    if(far&&i>0&&s.r0<.12)return;
    const frame=stemFrame(s),n=far?(i?4:7):(i?7:17);
    const start=-s.r0*.58,end=frame.length+s.r1*.65;
    const rings:Ring[]=far?[[start,s.r0],[end,s.r1]]:
      [[start,s.r0*.88],[start+.04,s.r0],[end-.04,s.r1],[end,s.r1*.875]];
    const bark=turned(s.material,rings,n);
    for(let k=0;k<bark.vertices.length;k+=16){
      bark.vertices[k+6]*=Math.max(s.r0*3,.37);
      bark.vertices[k+7]*=.23;
    }
    pieces.push(poseGeometry(bark,s.a,frame.rotation));
    if(far)return;
    for(const side of (i?[1]:[-1,1])){
      const r=side===1?s.r1:s.r0,tip=side===1?end:start;
      const exposed=turned('end-grain',[[tip-.007,r*.76],[tip+.007,r*.76]],n);
      // A broken end has longitudinal splits and splinters.
      for(let k=0;k<exposed.vertices.length;k+=16){
        exposed.vertices[k+6]=exposed.vertices[k];
        exposed.vertices[k+7]=exposed.vertices[k+2];
      }
      pieces.push(poseGeometry(exposed,s.a,frame.rotation));
      if(!i)for(let j=0;j<7;j++){
        const angle=j*2.39,dist=r*(.52+.33*hash(j,side,782));
        const l=r*(.13+.54*hash(j,side,432));
        const x=Math.cos(angle)*dist,z=Math.sin(angle)*dist;
        const split=turned('end-grain',[[tip,r*.091,r*.099,x,z],
          [tip+side*l,r*.021,r*.022,x*1.07,z*1.07]].sort((a,b)=>a[0]-b[0]) as Ring[],4);
        pieces.push(poseGeometry(split,s.a,frame.rotation));
      }
    }
  });
  return mergeVolumeMeshes(pieces);
}
