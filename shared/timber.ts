import {quat,vec3} from 'gl-matrix';
import {BRICK_SIZE,VOXEL_SIZE,volumeBrickRegions,mergeVolumeRegions,type SolidPrimitive,type SolidSource,type VolumeState,type VolumeRegion} from './volume';
import type {Point3} from './rocks';
import type {CollisionBox} from './volume-collision';

export type Stem=Extract<SolidPrimitive,{a:Point3}>;
export function isTimber(source:SolidSource):source is SolidSource&{primitives:Stem[]}{
  return source.primitives.length>0&&source.primitives.every(s=>s.type==='capsule'&&s.material.endsWith('-bark'));
}
export function survivingWood(state:VolumeState,p:Point3,checkEdits:boolean){
  for(const c of state.clips??[])if(p[0]*c.normal[0]+p[1]*c.normal[1]+p[2]*c.normal[2]>c.offset)return false;
  if(!state.mask&&!checkEdits)return true;
  const x=Math.round(p[0]/VOXEL_SIZE),y=Math.round(p[1]/VOXEL_SIZE),z=Math.round(p[2]/VOXEL_SIZE);
  const a=Math.floor(x/BRICK_SIZE),b=Math.floor(y/BRICK_SIZE),c=Math.floor(z/BRICK_SIZE);
  const key=a+':'+b+':'+c,index=(z-c*8)*64+(y-b*8)*8+x-a*8;
  if(state.mask&&!(state.mask[key]?.[index>>>5]&(1<<(index&31))))return false;
  return !checkEdits||!state.bricks[key]||state.bricks[key][index]<0;
}
export function stemFrame(s:Stem){
  const axis=vec3.subtract(vec3.create(),s.b,s.a),length=vec3.length(axis);
  vec3.normalize(axis,axis);
  const rotation=Array.from(quat.rotationTo(quat.create(),[0,1,0],axis)) as [number,number,number,number];
  const right=vec3.transformQuat(vec3.create(),[1,0,0],rotation),front=vec3.transformQuat(vec3.create(),[0,0,1],rotation);
  const point=(t:number,u=0,v=0):Point3=>[s.a[0]+axis[0]*t+right[0]*u+front[0]*v,s.a[1]+axis[1]*t+right[1]*u+front[1]*v,s.a[2]+axis[2]*t+right[2]*u+front[2]*v];
  const radius=(t:number)=>s.r0+(s.r1-s.r0)*Math.max(0,Math.min(1,t/length));
  return {point,radius,rotation,length,axis};
}
const touches=(regions:VolumeRegion[],p:Point3,r:number)=>regions.some(([a,b])=>
  p[0]>=a[0]-r&&p[0]<=b[0]+r&&p[1]>=a[1]-r&&p[1]<=b[1]+r&&p[2]>=a[2]-r&&p[2]<=b[2]+r);

/** Use a few tapered sections for untouched lengths of a trunk and its
 * branches. Only cross-sections intersecting changed bricks need fine convex
 * boxes. The mining ray continues to test the full 25 mm signed field. */
export function timberCollision(source:SolidSource,state:VolumeState):CollisionBox[]{
  const regions=mergeVolumeRegions(volumeBrickRegions(state,0)),boxes:CollisionBox[]=[];
  for(const stem of source.primitives){
    if(stem.type!=='capsule'||Math.max(stem.r0,stem.r1)<.045)continue;
    const {length,radius,point,rotation}=stemFrame(stem);
    if(length<.001)continue;
    const slices=Math.ceil(length/.085),step=length/slices;
    let start=-1;
    const flush=(i:number)=>{
      if(start<0)return;
      const t=(start+i)*step*.5,r=radius(t);
      boxes.push({center:point(t),half:[r,(i-start)*step*.5+.002,r],rotation,round:true});
      start=-1;
    };
    for(let i=0;i<slices;i++){
      const t=(i+.5)*step,p=point(t),r=radius(t);
      const detailed=touches(regions,p,r+step/2)||state.clips?.some(c=>Math.abs(p[0]*c.normal[0]+p[1]*c.normal[1]+p[2]*c.normal[2]-c.offset)<r+step);
      if(!detailed){
        if(!survivingWood(state,p,false)){flush(i);continue;}
        if(start>=0&&Math.abs(radius(start*step)-r)>.06)flush(i);
        if(start<0)start=i;
        continue;
      }
      flush(i);
      // Merge equal neighbouring rows to keep collider counts bounded.
      const n=Math.max(2,Math.ceil(2*r/(r>.55?.112:.068))),dx=2*r/n;
      let previous=new Map<number,CollisionBox>();
      for(let z=0;z<n;z++){
        const v=(z+.5)*dx-r,current=new Map<number,CollisionBox>();
        let x0=-1;
        for(let x=0;x<=n;x++){
          const u=(x+.5)*dx-r;
          const filled=x<n&&u*u+v*v<=r*r&&survivingWood(state,point(t,u,v),true);
          if(filled&&x0===-1)x0=x;
          if(!filled&&x0!==-1){
            const key=x0*(n+1)+x,prior=previous.get(key);
            const centerX=(x0+x)*dx/2-r;
            if(prior){
              prior.half[2]+=dx*.5;
              prior.center=point(t,centerX,v+dx*.5-prior.half[2]);
              current.set(key,prior);
            }else{
              const box:CollisionBox={center:point(t,centerX,v),half:[(x-x0)*dx/2,step/2,dx/2],rotation};
              boxes.push(box);current.set(key,box);
            }
            x0=-1;
          }
        }
        previous=current;
      }
    }
    flush(slices);
  }
  return boxes;
}
