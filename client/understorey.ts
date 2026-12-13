import {hash} from '../shared/noise';
import {groundCover,understorey} from '../shared/flora';
import type {GeometryData} from './geometry';
import type {Point3} from '../shared/rocks';
import {Sprays} from './sprays';

const radial=(a:number,r:number,y:number):Point3=>[Math.cos(a)*r,y,Math.sin(a)*r];

/** A tuft has a ground-hugging skirt and finer, taller seed heads. Fade to
 * the same seed-head height at a distance for a stable meadow silhouette. */
export function coverGeometry(i:number,lod:number):GeometryData {
  const {height:h,spread:w,shape}=groundCover[i];
  const fern=shape==='fern',rosette=shape==='rosette',tuft=shape==='tuft';
  const blades=new Sprays('herb-'+i);
  const count=shape==='fungus'?2:(fern||rosette?[10,6,3]:tuft?[7,4,2]:[4,3,2])[lod];
  for(let k=0;k<count;k++){
    const random=(j:number)=>hash(i*41+k,j,1709);
    const angle=k*2.39996323+random(1)*.34;
    const spread=k===0?0:random(3);
    const factor=1-spread*.45;
    if(fern||rosette){
      const length=(.37+spread*.64)*w;
      blades.add(radial(angle,.021,-.04),radial(angle,length,h*factor),w*(fern?.56:.71),
        (random(5)-.5)*.81,undefined,lod?0:h*.23);
    }else{
      const swing=(k%2?1:-1)*.29*w*spread;
      const origin=radial(angle+Math.PI*.5,swing,-.044);
      const bend=h*(.12+random(4)*.26);
      const tip=radial(angle,bend,h*factor);
      tip[0]+=origin[0];tip[2]+=origin[2];
      blades.add(origin,tip,w*(k>1?.75:1),.05,undefined,lod||shape==='fungus'?0:h*.092);
    }
  }
  const mesh=blades.mesh();
  // Blend normals towards the tuft's crown. A bunch of narrow blades catches
  // light from above even when one side of the supporting ribbon faces down.
  for(let i=3;i<mesh.vertices.length;i+=16){
    const v=mesh.vertices;
    v[i]*=.51;v[i+1]=.78+Math.abs(v[i+1])*.24;v[i+2]*=.51;
  }
  return mesh;
}

/** Radial whorls of connected woody sprays. Dense scrub spreads low and
 * the taller saplings have a narrower, upright centre. */
export function shrubGeometry(i:number,lod:number):GeometryData{
  const {height:h,spread:w,shape}=understorey[i];
  const shrubs=new Sprays('shrub-'+i);
  const count=lod?7:shape==='thicket'?23:17;
  for(let k=0;k<count;k++){
    const random=(j:number)=>hash(i*49+k,j,2689);
    const a=2.39996*k+random(1)*.26;
    const length=k===0?.12:.29+random(2)*.7;
    const up=h*(1-(length-.12)*(shape==='wand'?.41:.62));
    const r=w*length*(shape==='wand'?.67:.83);
    const bend=(shape==='scrub'?.13:.07)*h;
    shrubs.add(radial(a,r*.1,0),radial(a,r,.18+up),w*(lod?1.12:.78),random(3)-.5,undefined,lod?0:bend);
    if(k<7&&!lod){
      shrubs.add(radial(a,r*.44,up*.43),radial(a+.74,r*.97,up*1.03),w*.61,random(4)*.89);
    }
  }
  return shrubs.mesh();
}
