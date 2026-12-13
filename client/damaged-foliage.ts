import {sprayOwners} from './sprays';
import type {GeometryData} from './geometry';
import type {SolidPrimitive} from '../shared/volume';
import {timberAsset,type SolidRecord} from '../shared/destruction';
import type {Point3} from '../shared/rocks';
import {stemFrame,survivingWood} from '../shared/timber';
import {turned,poseGeometry} from './craft-geometry';
import {mergeVolumeMeshes} from '../shared/mesh-refinement';

const owners=new WeakMap<GeometryData,(Point3|null)[]>();

// Resolve ownership just once per shared GLB. Keep all arithmetic in scalars
// within the hot loop, including for the largest oak's hundreds of twigs.
function nearest(x:number,y:number,z:number,primitives:SolidPrimitive[]){
  let ox=0,oy=0,oz=0,best=Infinity,radius=0;
  for(const s of primitives)if(s.type==='capsule'){
    const dx=s.b[0]-s.a[0],dy=s.b[1]-s.a[1],dz=s.b[2]-s.a[2];
    const t=Math.max(0,Math.min(1,((x-s.a[0])*dx+(y-s.a[1])*dy+(z-s.a[2])*dz)/Math.max(1e-8,dx*dx+dy*dy+dz*dz)));
    const u=s.a[0]+dx*t,v=s.a[1]+dy*t,w=s.a[2]+dz*t,r=s.r0+(s.r1-s.r0)*t;
    const d=Math.sqrt((x-u)**2+(y-v)**2+(z-w)**2)-r;
    if(d<best){best=d;ox=u;oy=v;oz=w;radius=r;}
  }
  return {owner:[ox,oy,oz] as Point3,radius};
}

/** Foliage and visual twigs inherit the state of their parent limb. Use the
 * structural mask and clips, so chipping its bark won't delete the foliage. */
export function survivingFoliage(record:SolidRecord,models:GeometryData[]):GeometryData[]{
  const asset=timberAsset(record.prop);
  if(!asset)return [];
  const parts:GeometryData[]=[];
  for(const mesh of models){
    const twig=mesh.material.endsWith('-bark');
    if(!twig&&!mesh.material.includes('foliage')&&mesh.material!=='coconut')continue;
    if(twig&&!asset.visualPrimitives)continue;
    let anchors=sprayOwners.get(mesh)??owners.get(mesh);
    if(!anchors){
      anchors=[];
      const v=mesh.vertices;
      for(let i=0;i<mesh.indices.length;i+=3){
        const a=mesh.indices[i]*16,b=mesh.indices[i+1]*16,c=mesh.indices[i+2]*16;
        const x=(v[a]+v[b]+v[c])/3,y=(v[a+1]+v[b+1]+v[c+1])/3,z=(v[a+2]+v[b+2]+v[c+2])/3;
        if(twig&&nearest(x,y,z,asset.visualPrimitives!).radius>=.06){anchors.push(null);continue;}
        anchors.push(nearest(x,y,z,record.source.primitives).owner);
      }
      owners.set(mesh,anchors);
    }
    const indices:number[]=[];
    for(let i=0;i<anchors.length;i++)if(anchors[i]&&survivingWood(record.volume,anchors[i]!,false)){
      indices.push(mesh.indices[i*3],mesh.indices[i*3+1],mesh.indices[i*3+2]);
    }
    if(indices.length)parts.push({...mesh,indices:new Uint32Array(indices)});
  }
  return parts;
}

/** After a fork separates, an original trunk triangle may span both pieces.
 * Rebuild just the long, uncarved runs as tapered rings. The local contour
 * worker owns the transition, the notch and the exposed end grain. */
export function stemSkin(record:SolidRecord,lod=0):GeometryData[]{
  const parts:GeometryData[]=[];
  for(const s of record.source.primitives){
    if(s.type!=='capsule')continue;
    const f=stemFrame(s),n=Math.max(1,Math.ceil(f.length/.045)),step=f.length/n;
    let start=-1;
    for(let i=0;i<=n;i++){
      const t=(i+.5)*step,p=f.point(t);
      let keep=i<n&&survivingWood(record.volume,p,false);
      // A deep notch can remove the axis while leaving wood beside it.
      if(!keep&&i<n&&record.volume.mask){
        const r=f.radius(t)*.77;
        keep=survivingWood(record.volume,f.point(t,r,0),false)||survivingWood(record.volume,f.point(t,-r,0),false)||
          survivingWood(record.volume,f.point(t,0,r),false)||survivingWood(record.volume,f.point(t,0,-r),false);
      }
      if(keep){if(start<0)start=i;continue;}
      if(start<0)continue;
      const a=start*step,b=i*step,r0=f.radius(a),r1=f.radius(b);
      const sides=Math.max(6,Math.round((Math.max(r0,r1)>.25?22:12)/(lod+1)));
      const g=turned(s.material,[[a-(start===0?r0*.18:0),r0],[b+(i===n?r1*.18:0),r1]],sides);
      parts.push(poseGeometry(g,s.a,f.rotation));
      start=-1;
    }
  }
  return mergeVolumeMeshes(parts);
}
