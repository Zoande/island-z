import {groundSamples,groundSample} from './terrain-field';
import {simplifyPlanar} from './planar-mesh';
import type {Point3} from './rocks';

function cutMaterial(material:string,distance:number){
  // Keep the 20 mm bark layer used by existing contour caches. Finished
  // planks have a thinner edge and reveal the core at a shallower cut.
  if(material.endsWith('-bark'))return distance<-.02?'wood-interior':material;
  if(distance<-.016&&(material==='wall-wood'||material==='deck-cedar'||material.startsWith('wood-shake')||material==='wood-honey'||material==='wood-oiled'))return 'wood-interior';
  return material;
}

export const VOLUME_VERSION=1, VOXEL_SIZE=.025, BRICK_SIZE=8, DISTANCE_UNIT=.0001;
export type SolidPrimitive={type:'box';center:Point3;half:Point3;material:string}|{type:'capsule'|'cylinder';a:Point3;b:Point3;r0:number;r1:number;material:string;branch?:number}|{type:'planes';planes:number[][];bounds:[Point3,Point3];material:string}|{type:'heightfield';origin?:Point3;heights:number[];grid:number;spacing:number;bounds:[Point3,Point3];material:string;terrain?:boolean;weights?:number[][]};
export interface SolidSource {version:1;primitives:SolidPrimitive[];bounds:[Point3,Point3]}
export interface VolumeState {version:1;soil?:Int16Array;bricks:Record<string,Int16Array>;clips?:{normal:Point3;offset:number}[];mask?:Record<string,number[]>}
export interface EditBrush {center:Point3;axis:Point3;radius:number;depth:number;seed:number;box?:Point3;noiseOrigin?:Point3;
  profile?:'scoop'|'point'|'wedge'|'fracture'|'plane';edge?:Point3}
export interface VolumeMesh {vertices:Float32Array;indices:Uint32Array;material:string;prepared?:VolumeMesh[]}
export const emptyVolume=():VolumeState=>({version:1,bricks:{}});
const dot=(a:Point3,b:Point3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function boxDistance(x:number,y:number,z:number){
  // Interior and single-face samples have no radial term. Only edges
  // and corners require a Euclidean distance.
  if(x<=0&&y<=0||x<=0&&z<=0||y<=0&&z<=0)return Math.max(x,y,z);
  return Math.hypot(Math.max(0,x),Math.max(0,y),Math.max(0,z));
}
export function primitiveDistance(p:Point3,s:SolidPrimitive):number {
  if(s.type==='box')return boxDistance(Math.abs(p[0]-s.center[0])-s.half[0],
    Math.abs(p[1]-s.center[1])-s.half[1],Math.abs(p[2]-s.center[2])-s.half[2]);
  if(s.type==='planes'){let d=-Infinity;for(const v of s.planes)d=Math.max(d,v[0]*p[0]+v[1]*p[1]+v[2]*p[2]-v[3]);return d;}
  if(s.type==='heightfield'){const u=Math.max(0,Math.min(s.grid-1e-8,(p[0]-s.bounds[0][0])/s.spacing)),v=Math.max(0,Math.min(s.grid-1e-8,(p[2]-s.bounds[0][2])/s.spacing)),x=Math.floor(u),z=Math.floor(v),f=u-x,g=v-z,n=s.grid+1,a=s.heights[z*n+x],b=s.heights[z*n+x+1],c=s.heights[(z+1)*n+x],d=s.heights[(z+1)*n+x+1],h=f+g<=1?a+(b-a)*f+(c-a)*g:b*(1-g)+d*(f+g-1)+c*(1-f),dx=(f+g<=1?b-a:d-c)/s.spacing,dz=(f+g<=1?c-a:d-b)/s.spacing;if(s.terrain)return (p[1]-h)/Math.hypot(dx,1,dz);return Math.max((p[1]-h)/Math.hypot(dx,1,dz),s.bounds[0][1]-p[1],s.bounds[0][0]-p[0],p[0]-s.bounds[1][0],s.bounds[0][2]-p[2],p[2]-s.bounds[1][2]);}
  const x=s.b[0]-s.a[0],y=s.b[1]-s.a[1],z=s.b[2]-s.a[2],px=p[0]-s.a[0],py=p[1]-s.a[1],pz=p[2]-s.a[2];
  const length2=x*x+y*y+z*z,raw=(px*x+py*y+pz*z)/Math.max(1e-12,length2),t=Math.max(0,Math.min(1,raw));
  if(s.type==='cylinder'){const length=Math.sqrt(length2);const radial=Math.hypot(px-x*raw,py-y*raw,pz-z*raw)-(s.r0+(s.r1-s.r0)*t),cap=Math.max(-raw,raw-1)*length;return Math.hypot(Math.max(0,radial),Math.max(0,cap))+Math.min(0,Math.max(radial,cap));}
  return Math.sqrt((px-x*t)**2+(py-y*t)**2+(pz-z*t)**2)-(s.r0+(s.r1-s.r0)*t);
}
/** Bound the minimum distance over an entire sample brick. Projection onto
 * a segment is non-expansive. A taper adds at most its radial slope to the
 * distance Lipschitz bound. This also handles a root intersecting a trunk. */
function brickCandidates(primitives:SolidPrimitive[],x:number,y:number,z:number){
  const one=primitives.length===1?primitives[0]:undefined;
  if(!primitives.length||one&&one.type!=='planes')return primitives;
  const center:Point3=[(8*x+3.5)*VOXEL_SIZE,(8*y+3.5)*VOXEL_SIZE,(8*z+3.5)*VOXEL_SIZE];
  if(one?.type==='planes'&&one.planes.length>8){
    // A convex envelope takes the maximum of its plane equations. Compare
    // each plane with the winner at the brick centre. Their difference is
    // linear, so its maximum is at a corner. Reject only proven losers.
    const [u,v,w]=center,planes=one.planes;
    let best=-Infinity,ref=planes[0];
    for(const n of planes){
      const d=n[0]*u+n[1]*v+n[2]*w-n[3];
      if(d>best){best=d;ref=n;}
    }
    const selected=planes.filter(n=>{
      const a=n[0]-ref[0],b=n[1]-ref[1],c=n[2]-ref[2];
      const spread=3.5*VOXEL_SIZE*(Math.abs(a)+Math.abs(b)+Math.abs(c));
      return a*u+b*v+c*w+ref[3]-n[3]+spread>=-1e-8;
    });
    return [{...one,planes:selected}];
  }
  const radius=3.5*VOXEL_SIZE*Math.sqrt(3);
  const lower:number[]=[];
  let upper=Infinity;
  for(const s of primitives){
    if(s.type==='heightfield'||s.type==='planes')return primitives;
    if(s.type==='box'){
      // Exact bounds over the sample cube. Box distance is monotone in
      // absolute displacement on each axis, including inside the plank.
      const r=3.5*VOXEL_SIZE,[hx,hy,hz]=s.half;
      const dx=Math.abs(center[0]-s.center[0]),dy=Math.abs(center[1]-s.center[1]),dz=Math.abs(center[2]-s.center[2]);
      lower.push(boxDistance(Math.max(0,dx-r)-hx,Math.max(0,dy-r)-hy,Math.max(0,dz-r)-hz));
      upper=Math.min(upper,boxDistance(dx+r-hx,dy+r-hy,dz+r-hz));
      continue;
    }
    const spread=radius*(1+Math.abs(s.r1-s.r0)/Math.max(1e-10,Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1],s.b[2]-s.a[2])));
    const d=primitiveDistance(center,s);
    upper=Math.min(upper,d+spread);
    lower.push(d-spread);
  }
  return primitives.filter((_,i)=>lower[i]<=upper+1e-7);
}
// Scan one brick row at a time. Most of the joinery is axis-aligned:
// a whole row shares a plank's Y/Z distances or a horizontal log's radius.
// Keep the original grouping of floating-point operations until quantizing.
function sourceRow(out:Float64Array,parts:SolidPrimitive[],start:number,count:number,spacing:number,p:Point3){
  out.fill(Infinity);
  for(let i=0;i<parts.length;i++){
    const s=parts[i];
    if(s.type==='box'){
      const y=Math.abs(p[1]-s.center[1])-s.half[1],z=Math.abs(p[2]-s.center[2])-s.half[2];
      const cx=s.center[0],hx=s.half[0],yz=Math.max(y,z);
      if(y<=0&&z<=0){
        for(let j=0;j<count;j++)out[j]=Math.min(out[j],Math.max(Math.abs((start+j)*spacing-cx)-hx,yz));
      }else for(let j=0;j<count;j++){
        if(yz>=out[j])continue;
        const x=Math.abs((start+j)*spacing-cx)-hx;
        if(x<out[j])out[j]=Math.min(out[j],boxDistance(x,y,z));
      }
    }else if(s.type==='cylinder'&&s.a[1]===s.b[1]&&s.a[2]===s.b[2]&&s.a[0]!==s.b[0]&&s.r0===s.r1){
      const y=p[1]-s.a[1],z=p[2]-s.a[2],ax=s.a[0],dx=s.b[0]-ax;
      const den=Math.max(1e-12,dx*dx),length=Math.abs(dx),radius=Math.hypot(0,y,z)-s.r0;
      for(let j=0;j<count;j++){
        if(radius>=out[j])continue;
        const x=(start+j)*spacing-ax,t=x*dx/den,cap=Math.max(-t,t-1)*length;
        if(cap>=out[j])continue;
        const residual=x-dx*t;
        const r=residual===0?radius:Math.hypot(residual,y,z)-s.r0;
        out[j]=Math.min(out[j],r>0&&cap>0?Math.hypot(r,cap):Math.max(r,cap));
      }
    }else for(let j=0;j<count;j++){
      p[0]=(start+j)*spacing;
      out[j]=Math.min(out[j],primitiveDistance(p,s));
    }
  }
}
const sourceIndices=new WeakMap<SolidSource,Map<string,SolidPrimitive[]>>();
const localBounds=new WeakMap<SolidSource,[Point3,Point3][]>();
function localSourceDistance(source:SolidSource,p:Point3){
  let bounds=localBounds.get(source);if(!bounds){bounds=source.primitives.map(primitiveBounds);localBounds.set(source,bounds);}
  let d=Infinity;for(let i=0;i<source.primitives.length;i++){const s=source.primitives[i],b=bounds[i];
    // Bounds cull distant closed branches without indexing the entire tree.
    // Plane/heightfield distance functions are conservative rather than exact
    // Euclidean distances, so retain their original evaluation.
    if(s.type!=='planes'&&s.type!=='heightfield'&&Math.max(b[0][0]-p[0],p[0]-b[1][0],b[0][1]-p[1],p[1]-b[1][1],b[0][2]-p[2],p[2]-b[1][2])>Math.max(0,d))continue;
    d=Math.min(d,primitiveDistance(p,s));
  }return d;
}
function sourceIndex(source:SolidSource){let index=sourceIndices.get(source);if(index)return index;index=new Map();for(const primitive of source.primitives){const [a,b]=primitiveBounds(primitive);for(let z=Math.floor((a[2]-.6)/.5);z<=Math.floor((b[2]+.6)/.5);z++)for(let y=Math.floor((a[1]-.6)/.5);y<=Math.floor((b[1]+.6)/.5);y++)for(let x=Math.floor((a[0]-.6)/.5);x<=Math.floor((b[0]+.6)/.5);x++)if(primitiveDistance([(x+.5)*.5,(y+.5)*.5,(z+.5)*.5],primitive)<=1){const k=`${x}:${y}:${z}`,list=index.get(k)??[];list.push(primitive);index.set(k,list);}}sourceIndices.set(source,index);return index;}
export function sourceDistance(source:SolidSource,p:Point3):number {const candidates=source.primitives.length>6?sourceIndex(source).get(`${Math.floor(p[0]/.5)}:${Math.floor(p[1]/.5)}:${Math.floor(p[2]/.5)}`):undefined;let d=Infinity;for(const s of candidates??source.primitives)d=Math.min(d,primitiveDistance(p,s));if(candidates&&d>.5)for(const s of source.primitives)d=Math.min(d,primitiveDistance(p,s));return d;}
export function primitiveBounds(s:SolidPrimitive):[Point3,Point3]{
  if(s.type==='planes'||s.type==='heightfield')return s.bounds;if(s.type==='box')return [s.center.map((v,i)=>v-s.half[i])as Point3,s.center.map((v,i)=>v+s.half[i])as Point3];
  const r=Math.max(s.r0,s.r1);return [s.a.map((v,i)=>Math.min(v,s.b[i])-r)as Point3,s.a.map((v,i)=>Math.max(v,s.b[i])+r)as Point3];
}
export function solidSource(primitives:SolidPrimitive[]):SolidSource {const bounds=primitives.map(primitiveBounds);return {version:1,primitives,bounds:[([0,1,2].map(i=>Math.min(...bounds.map(b=>b[0][i]))))as Point3,([0,1,2].map(i=>Math.max(...bounds.map(b=>b[1][i]))))as Point3]};}
function coordinates(x:number,y:number,z:number){const bx=Math.floor(x/BRICK_SIZE),by=Math.floor(y/BRICK_SIZE),bz=Math.floor(z/BRICK_SIZE);return {key:`${bx}:${by}:${bz}`,index:(z-bz*BRICK_SIZE)*64+(y-by*BRICK_SIZE)*8+x-bx*BRICK_SIZE};}
function quantize(v:number){return Math.max(-32767,Math.min(32767,Math.round(v/DISTANCE_UNIT)));}
function integerHash(x:number,y:number,z:number,seed:number){let h=Math.imul(x,374761393)^Math.imul(y,668265263)^Math.imul(z,2147483647)^seed;h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967296;}
export function brushDistance(p:Point3,b:EditBrush):number {
  if(b.box)return primitiveDistance(p,{type:'box',center:b.center,half:b.box,material:''});
  const x=p[0]-b.center[0],y=p[1]-b.center[1],z=p[2]-b.center[2],t=x*b.axis[0]+y*b.axis[1]+z*b.axis[2],radial=Math.sqrt((x-b.axis[0]*t)**2+(y-b.axis[1]*t)**2+(z-b.axis[2]*t)**2);
  // Coherent, integer-seeded chips; identical in workers and Node.
  const origin=b.noiseOrigin??[0,0,0];
  const jitter=(integerHash(Math.floor((p[0]+origin[0])*32),Math.floor((p[1]+origin[1])*32),Math.floor((p[2]+origin[2])*32),b.seed)-.5)*b.radius*.06;
  if(b.profile){
    // A cross-section perpendicular to the swing. 'edge' follows the blade
    // through object rotation, even on a fallen log.
    const edge=b.edge;
    const h=Math.hypot(b.axis[0],b.axis[2]);
    const across=edge?x*edge[0]+y*edge[1]+z*edge[2]:h>.00001?(x*b.axis[2]-z*b.axis[0])/h:x;
    const u=Math.abs(across),v=Math.sqrt(Math.max(0,radial*radial-u*u));
    const r=b.radius,d=b.depth,j=Math.max(0,Math.min(1,t/d));
    const cap=Math.max(-d*.1-t,t-d);
    switch(b.profile){
      case 'scoop':{
        // A rounded lip and narrower tip leave a sloping floor.
        const norm=Math.hypot(u/r,v/(r*.84),(t-.16*d)/(.84*d));
        return Math.max(cap,(norm-1)*Math.min(.84*d,r*.84)-jitter*.35);
      }
      case 'point':{
        const width=r*(1-.83*j);
        return Math.max(cap,Math.max(u,v,(u+v)*.77)-width-jitter*.72);
      }
      case 'wedge':
        return Math.max(cap,u-r*(.9-.18*j),v-r*(.48-.39*j)-jitter*.55);
      case 'fracture':{
        const chip=integerHash(Math.floor(p[0]*15),Math.floor(p[1]*15),Math.floor(p[2]*15),b.seed+3);
        return Math.max(cap,Math.hypot(u,v*1.14)-r*(.94-.45*j*j-.13*chip)-jitter);
      }
      case 'plane':return Math.max(cap,radial-r);
    }
  }
  const radialDistance=radial-b.radius-jitter,axialDistance=Math.abs(t-b.depth*.45)-b.depth*.55;return Math.hypot(Math.max(0,radialDistance),Math.max(0,axialDistance))+Math.min(0,Math.max(radialDistance,axialDistance));
}
/** Sparse samples are object-local; the source is evaluated only when a sample
 * has not been edited. Bricks have unique ownership, including negative axes. */
export class SparseVolume {
  readonly state:VolumeState;
  constructor(readonly source:SolidSource,state:VolumeState=emptyVolume(),readonly local=false){this.state={version:1,soil:state.soil,bricks:Object.fromEntries(Object.entries(state.bricks).map(([key,values])=>[key,values instanceof Int16Array?values:Int16Array.from(Object.values(values))])),mask:state.mask,clips:state.clips?.map(p=>({normal:[...p.normal],offset:p.offset}))};}
  base(p:Point3){let d=this.local?localSourceDistance(this.source,p):sourceDistance(this.source,p);for(const c of this.state.clips??[])d=Math.max(d,dot(p,c.normal)-c.offset);return d;}
  sample(x:number,y:number,z:number){if(this.state.soil)return this.distance([x*VOXEL_SIZE,y*VOXEL_SIZE,z*VOXEL_SIZE]);const c=coordinates(x,y,z),brick=this.state.bricks[c.key];let value=brick?brick[c.index]*DISTANCE_UNIT:quantize(this.base([x*VOXEL_SIZE,y*VOXEL_SIZE,z*VOXEL_SIZE]))*DISTANCE_UNIT;for(const plane of this.state.clips??[])value=Math.max(value,quantize(dot([x*VOXEL_SIZE,y*VOXEL_SIZE,z*VOXEL_SIZE],plane.normal)-plane.offset)*DISTANCE_UNIT);if(value<0&&this.state.mask&&!(this.state.mask[c.key]?.[c.index>>>5]&(1<<(c.index&31))))return VOXEL_SIZE*.5;return value;}
  distance(p:Point3):number {
    if(this.state.soil)return groundSample(groundSamples(this.source,this.state),p);
    const q=p.map(v=>v/VOXEL_SIZE),i=q.map(Math.floor),f=q.map((v,k)=>v-i[k]);let value=0;
    for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++)value+=this.sample(i[0]+x,i[1]+y,i[2]+z)*(x?f[0]:1-f[0])*(y?f[1]:1-f[1])*(z?f[2]:1-f[2]);return value;
  }
  normal(p:Point3):Point3 {const h=VOXEL_SIZE*.5,v=[0,1,2].map(i=>{const a=[...p]as Point3,b=[...p]as Point3;a[i]+=h;b[i]-=h;return this.distance(a)-this.distance(b);}),length=Math.hypot(...v)||1;return v.map(n=>n/length)as Point3;}
  private brick(key:string,activate=true):Int16Array{
    const old=this.state.bricks[key];if(old)return old;
    const [x,y,z]=key.split(':').map(Number),values=new Int16Array(512);
    const candidates=brickCandidates(this.source.primitives,x,y,z),p:Point3=[0,0,0];
    const row=new Float64Array(8);
    for(let k=0;k<8;k++)for(let j=0;j<8;j++){
      p[1]=(y*8+j)*VOXEL_SIZE;p[2]=(z*8+k)*VOXEL_SIZE;
      sourceRow(row,candidates,x*8,8,VOXEL_SIZE,p);
      for(let i=0;i<8;i++){
        let d=row[i];
        if(this.state.clips){
          p[0]=(x*8+i)*VOXEL_SIZE;
          for(const c of this.state.clips)d=Math.max(d,dot(p,c.normal)-c.offset);
        }
        values[k*64+j*8+i]=quantize(d);
      }
    }
    if(activate)this.state.bricks[key]=values;
    return values;
  }
  /** Remove detached samples without storing a selection for the entire
   * remaining model. The exposed distance matches a masked-out sample. */
  discard(samples:Int16Array){
    const copied=new Set<string>();
    for(let i=0;i<samples.length;i+=3){
      const c=coordinates(samples[i],samples[i+1],samples[i+2]);
      let brick=this.state.bricks[c.key];
      if(!copied.has(c.key)){
        brick=this.state.bricks[c.key]=brick?brick.slice():this.brick(c.key,false);
        copied.add(c.key);
      }
      brick[c.index]=Math.max(brick[c.index],quantize(VOXEL_SIZE*.5));
    }
  }
  /** Traverse whole bricks for the frequent unmasked subtractive edit. A
   * source is sampled lazily and each old snapshot is copied at most once.
   * Keeping the brick pointer out of the inner loop avoids allocating and
   * looking up thousands of coordinate strings on a single swing. */
  private cut(brush:EditBrush,lo:number[],hi:number[],dirty?:VolumeRegion[]){
    const first=lo.map(n=>Math.floor(n/8)),last=hi.map(n=>Math.floor(n/8));
    const p:Point3=[0,0,0],bricks=this.state.bricks;
    let changed=false;
    let xMin=hi[0],xMax=lo[0],yMin=hi[1],yMax=lo[1],zMin=hi[2],zMax=lo[2];
    for(let bz=first[2];bz<=last[2];bz++)for(let by=first[1];by<=last[1];by++)for(let bx=first[0];bx<=last[0];bx++){
      const key=bx+':'+by+':'+bz,old=bricks[key];
      let values:Int16Array|undefined=old;
      const x0=bx*8,y0=by*8,z0=bz*8;
      const x1=Math.min(x0+7,hi[0]),y1=Math.min(y0+7,hi[1]),z1=Math.min(z0+7,hi[2]);
      for(let z=Math.max(z0,lo[2]);z<=z1;z++){
        p[2]=z*VOXEL_SIZE;
        for(let y=Math.max(y0,lo[1]);y<=y1;y++){
          p[1]=y*VOXEL_SIZE;
          const row=(z-z0)*64+(y-y0)*8-x0;
          for(let x=Math.max(x0,lo[0]);x<=x1;x++){
            p[0]=x*VOXEL_SIZE;
            const d=brushDistance(p,brush);
            if(d>VOXEL_SIZE*2)continue;
            if(!values)values=this.brick(key,false);
            const next=quantize(-d);
            if(next<=values[row+x])continue;
            if(values===old)values=old.slice();
            values[row+x]=next;
            bricks[key]=values;
            changed=true;
            if(dirty){
              xMin=Math.min(xMin,x);xMax=Math.max(xMax,x);
              yMin=Math.min(yMin,y);yMax=Math.max(yMax,y);
              zMin=Math.min(zMin,z);zMax=Math.max(zMax,z);
            }
          }
        }
      }
    }
    // A changed distance can move a vertex in every adjacent cell and
    // alter faces reaching one further cell. Match that entire halo.
    if(dirty&&changed)dirty.push([
      [(xMin-2)*VOXEL_SIZE,(yMin-2)*VOXEL_SIZE,(zMin-2)*VOXEL_SIZE],
      [(xMax+2)*VOXEL_SIZE,(yMax+2)*VOXEL_SIZE,(zMax+2)*VOXEL_SIZE]
    ]);
    return changed;
  }
  edit(brush:EditBrush,repair=false,allowed?:(p:Point3)=>boolean,dirty?:VolumeRegion[]):boolean {
    if(this.state.soil)throw Error('Use a world-space terrain edit for ground');
    const extent=brush.box??brush.axis.map(v=>Math.abs(v)*brush.depth+brush.radius+VOXEL_SIZE)as Point3;
    const lo=brush.center.map((v,i)=>Math.floor((v-extent[i]-VOXEL_SIZE)/VOXEL_SIZE)),hi=brush.center.map((v,i)=>Math.ceil((v+extent[i]+VOXEL_SIZE)/VOXEL_SIZE));
    if(brush.profile==='wedge'&&brush.edge&&!brush.box){
      // A blade is a short rectangular prism. Project its three extents on
      // each world axis, including the complete two-sample smoothing halo.
      const halo=VOXEL_SIZE*2;
      for(let k=0;k<3;k++){
        const a=brush.axis[k],u=brush.edge[k],v=Math.sqrt(Math.max(0,1-a*a-u*u));
        const mid=brush.center[k]+a*brush.depth*.45;
        const radius=Math.abs(a)*(brush.depth*.55+halo)+Math.abs(u)*(brush.radius*.9+halo)+v*(brush.radius*.5+halo)+1e-5;
        lo[k]=Math.floor((mid-radius)/VOXEL_SIZE);
        hi[k]=Math.ceil((mid+radius)/VOXEL_SIZE);
      }
    }
    const copied=new Set<string>(),fresh=new Map<string,Int16Array>();
    const plain=!repair&&!this.state.mask&&!this.state.clips?.length;
    if(plain&&!allowed)return this.cut(brush,lo,hi,dirty);
    let changed=false;
    const p:Point3=[0,0,0];
    for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++)for(let x=lo[0];x<=hi[0];x++){
      p[0]=x*VOXEL_SIZE;p[1]=y*VOXEL_SIZE;p[2]=z*VOXEL_SIZE;
      const d=brushDistance(p,brush);
      if(d>VOXEL_SIZE*2||allowed&&!allowed(p))continue;
      const c=coordinates(x,y,z);
      let samples=this.state.bricks[c.key]??fresh.get(c.key);
      if(!samples){samples=this.brick(c.key,false);fresh.set(c.key,samples);}
      const before=plain?samples[c.index]*DISTANCE_UNIT:this.sample(x,y,z);
      const after=repair?Math.max(this.base(p),Math.min(before,d)):Math.max(before,-d),value=quantize(after);
      if(value===quantize(before))continue;
      if(!copied.has(c.key)){
        this.state.bricks[c.key]=fresh.has(c.key)?samples:samples.slice();
        copied.add(c.key);
      }
      this.state.bricks[c.key][c.index]=value;changed=true;
      if(repair&&this.state.mask){
        // Mining only changes distances. Keep immutable fragment membership
        // shared across rays, previews and subsequent hits on the same log.
        if(!copied.has('mask')){this.state.mask={...this.state.mask};copied.add('mask');}
        if(!copied.has('mask:'+c.key)){this.state.mask[c.key]=(this.state.mask[c.key]??new Array(16).fill(0)).slice();copied.add('mask:'+c.key);}this.state.mask[c.key][c.index>>>5]|=1<<(c.index&31);}
    }
    // A fully repaired brick returns to the implicit source, keeping saves small.
    if(repair)for(const key of copied){if(key==='mask'||key.startsWith('mask:'))continue;const old=this.state.bricks[key];delete this.state.bricks[key];const base=this.brick(key);if(base.every((v,i)=>v===old[i]))delete this.state.bricks[key];else this.state.bricks[key]=old;}
    if(dirty&&changed)dirty.push([
      lo.map(x=>(x-2)*VOXEL_SIZE)as Point3,hi.map(x=>(x+2)*VOXEL_SIZE)as Point3
    ]);
    return changed;
  }
  ray(origin:Point3,direction:Point3,limit:number):{distance:number;point:Point3;normal:Point3}|null {
    let t=0,previous=0;
    for(let n=0;n<1200&&t<=limit;n++) {const p=origin.map((v,i)=>v+direction[i]*t)as Point3,d=this.distance(p);if(d<=.001){let low=previous,high=t;for(let i=0;i<10;i++){const m=(low+high)/2;if(this.distance(origin.map((v,k)=>v+direction[k]*m)as Point3)>0)low=m;else high=m;}const distance=(low+high)/2,point=origin.map((v,i)=>v+direction[i]*distance)as Point3;return {distance,point,normal:this.normal(point)};}previous=t;t+=Math.max(.005,Math.min(.15,d*.75));}return null;
  }
}

const CORNERS:Point3[]=[[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]];
const EDGES=[[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]];
/** Solve a regularized Hermite QEF in cell-local coordinates. Pivoted Gaussian
 * elimination and cell constraints prevent ill-conditioned planar explosions. */
function qef(points:Point3[],normals:Point3[]):Point3 {
  const mean=[0,1,2].map(k=>points.reduce((n,p)=>n+p[k],0)/points.length),a=Array.from({length:3},()=>[0,0,0,0]);
  for(let j=0;j<points.length;j++){const n=normals[j],d=dot(n,points[j]);for(let r=0;r<3;r++){for(let c=0;c<3;c++)a[r][c]+=n[r]*n[c];a[r][3]+=n[r]*d;}}
  for(let r=0;r<3;r++){a[r][r]+=.001;a[r][3]+=.001*mean[r];}
  for(let r=0;r<3;r++){let pivot=r;for(let j=r+1;j<3;j++)if(Math.abs(a[j][r])>Math.abs(a[pivot][r]))pivot=j;[a[r],a[pivot]]=[a[pivot],a[r]];const d=a[r][r];if(Math.abs(d)<1e-10)return mean as Point3;for(let c=r;c<4;c++)a[r][c]/=d;for(let j=0;j<3;j++)if(j!==r){const f=a[j][r];for(let c=r;c<4;c++)a[j][c]-=f*a[r][c];}}
  return a.map(r=>Math.max(0,Math.min(1,r[3])))as Point3;
}
type ContourCell={point:Point3;normal:Point3;material:string};
const contourCache=new Map<string,{cells:Map<string,ContourCell>;samples:Map<string,Float32Array>;meshes?:Map<string,VolumeMesh>;cellTiles?:Map<string,string[]>}>();
export function contourCacheStats(){return {templates:contourCache.size,bytes:[...contourCache.values()].reduce((n,v)=>n+v.cells.size*160+v.samples.size*(512*4+80)+[...v.meshes?.values()??[]].reduce((n,m)=>n+[m,...m.prepared??[]].reduce((v,l)=>v+l.vertices.byteLength+l.indices.byteLength,0),0),0)};}
function trimContourCache(){while(contourCache.size>4||contourCache.size>1&&contourCacheStats().bytes>96*1024*1024)contourCache.delete(contourCache.keys().next().value!);}
export const hasContourTemplate=(source:SolidSource)=>contourCache.has(JSON.stringify(source));
/** Prepared immutable Hermite cells and samples. Float64 cell data preserves the
 * exact source surface; Float32 samples match the runtime cache bit for bit. */
export function encodeContourTemplate(source:SolidSource):Uint8Array {
  if(!hasContourTemplate(source))meshVolume(source,emptyVolume());
  const cached=contourCache.get(JSON.stringify(source))!,materials=[...new Set([...cached.cells.values()].map(c=>c.material))];
  const header=new TextEncoder().encode(JSON.stringify({version:2,spacing:VOXEL_SIZE,source,materials,cells:cached.cells.size,samples:cached.samples.size,meshes:[...cached.meshes??[]].map(([key,m])=>({key,material:m.material,levels:[m,...m.prepared??[]].map(l=>({vertices:l.vertices.length,indices:l.indices.length}))}))}));
  let offset=Math.ceil((4+header.length)/8)*8;const bytes=new Uint8Array(offset+cached.cells.size*64+cached.samples.size*2060+[...cached.meshes?.values()??[]].reduce((n,m)=>n+[m,...m.prepared??[]].reduce((v,l)=>v+l.vertices.byteLength+l.indices.byteLength,0),0)),view=new DataView(bytes.buffer);
  view.setUint32(0,header.length,true);bytes.set(header,4);
  for(const [key,cell]of cached.cells){const p=key.split(':').map(Number);for(let k=0;k<3;k++)view.setInt32(offset+k*4,p[k],true);view.setUint32(offset+12,materials.indexOf(cell.material),true);for(let k=0;k<6;k++)view.setFloat64(offset+16+k*8,k<3?cell.point[k]:cell.normal[k-3],true);offset+=64;}
  for(const [key,values]of cached.samples){const p=key.split(':').map(Number);for(let k=0;k<3;k++)view.setInt32(offset+k*4,p[k],true);new Float32Array(bytes.buffer,offset+12,512).set(values);offset+=2060;}
  for(const m of cached.meshes?.values()??[])for(const level of [m,...m.prepared??[]]){bytes.set(new Uint8Array(level.vertices.buffer,level.vertices.byteOffset,level.vertices.byteLength),offset);offset+=level.vertices.byteLength;bytes.set(new Uint8Array(level.indices.buffer,level.indices.byteOffset,level.indices.byteLength),offset);offset+=level.indices.byteLength;}
  return bytes;
}
export function installContourTemplate(source:SolidSource,bytes:Uint8Array){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),length=view.getUint32(0,true),header=JSON.parse(new TextDecoder().decode(bytes.subarray(4,4+length)));
  if(header.version!==2||header.spacing!==VOXEL_SIZE||JSON.stringify(header.source)!==JSON.stringify(source))throw new Error('Outdated solid contour template');
  let offset=Math.ceil((4+length)/8)*8;if(offset+header.cells*64+header.samples*2060+header.meshes.reduce((n:number,m:any)=>n+m.levels.reduce((s:number,l:any)=>s+(l.vertices+l.indices)*4,0),0)!==bytes.length)throw new Error('Truncated solid contour template');
  const cells=new Map<string,ContourCell>(),samples=new Map<string,Float32Array>();
  for(let i=0;i<header.cells;i++){const p=[0,1,2].map(k=>view.getInt32(offset+k*4,true)),material=header.materials[view.getUint32(offset+12,true)];cells.set(p.join(':'),{point:[0,1,2].map(k=>view.getFloat64(offset+16+k*8,true))as Point3,normal:[0,1,2].map(k=>view.getFloat64(offset+40+k*8,true))as Point3,material});offset+=64;}
  for(let i=0;i<header.samples;i++){const p=[0,1,2].map(k=>view.getInt32(offset+k*4,true)),values=new Float32Array(512);for(let k=0;k<512;k++)values[k]=view.getFloat32(offset+12+k*4,true);samples.set(p.join(':'),values);offset+=2060;}
  const meshes=new Map<string,VolumeMesh>();for(const m of header.meshes){const levels:VolumeMesh[]=[];for(const l of m.levels){const vertices=new Float32Array(l.vertices),indices=new Uint32Array(l.indices);for(let k=0;k<vertices.length;k++)vertices[k]=view.getFloat32(offset+k*4,true);offset+=vertices.byteLength;for(let k=0;k<indices.length;k++)indices[k]=view.getUint32(offset+k*4,true);offset+=indices.byteLength;levels.push({material:m.material,vertices,indices});}const first=levels.shift()!;if(levels.length)first.prepared=levels;meshes.set(m.key,first);}
  contourCache.set(JSON.stringify(source),{cells,samples,meshes:meshes.size?meshes:undefined});trimContourCache();
}
export function meshVolume(source:SolidSource,state:VolumeState):VolumeMesh[] {
  const cacheKey=JSON.stringify(source),pristine=!Object.keys(state.bricks).length&&!state.mask&&!state.clips?.length;
  if(!pristine&&!contourCache.has(cacheKey))meshVolume(source,emptyVolume());
  const cached=contourCache.get(cacheKey);if(cached&&!cached.cellTiles&&source.primitives.some(p=>p.type==='capsule')){cached.cellTiles=new Map();for(const key of cached.cells.keys()){const tile=key.split(':').map(v=>Math.floor(Number(v)/80)).join(':'),keys=cached.cellTiles.get(tile)??[];keys.push(key);cached.cellTiles.set(tile,keys);}}if(cached){contourCache.delete(cacheKey);contourCache.set(cacheKey,cached);}
  const tiled=source.primitives.some(p=>p.type==='capsule'),reusable=!!(tiled&&cached?.meshes&&!state.mask&&!state.clips?.length);
  const volume=new SparseVolume(source,state),samples=new Map<string,Float32Array>(),cells=new Map<string,ContourCell>(reusable?undefined:cached?.cells),removedCells=new Set<string>(),surfaceBricks=new Set<string>(),updatedCells=new Set<string>();
  const cell=(key:string)=>cells.get(key)??(reusable&&!removedCells.has(key)?cached!.cells.get(key):undefined);
  const hasCell=(key:string)=>cells.has(key)||!!(reusable&&!removedCells.has(key)&&cached!.cells.has(key));
  const removeCell=(key:string)=>{cells.delete(key);if(reusable)removedCells.add(key);};
  const setCell=(key:string,value:ContourCell)=>{removedCells.delete(key);cells.set(key,value);};
  const sample=(x:number,y:number,z:number)=>{const c=coordinates(x,y,z);let brick=samples.get(c.key);if(!brick){brick=new Float32Array(512).fill(NaN);samples.set(c.key,brick);}let d=brick[c.index];if(Number.isNaN(d)){const cachedValue=cached?.samples.get(c.key)?.[c.index];if(!state.bricks[c.key]&&cachedValue!==undefined&&!Number.isNaN(cachedValue)){d=cachedValue;for(const plane of state.clips??[])d=Math.max(d,quantize(dot([x*VOXEL_SIZE,y*VOXEL_SIZE,z*VOXEL_SIZE],plane.normal)-plane.offset)*DISTANCE_UNIT);if(d<0&&state.mask&&!(state.mask[c.key]?.[c.index>>>5]&(1<<(c.index&31))))d=VOXEL_SIZE*.5;}else d=volume.sample(x,y,z);brick[c.index]=d;d=brick[c.index];}return d;};
  const edge=BRICK_SIZE*VOXEL_SIZE;
  if(!cached)for(const primitive of source.primitives){const [a,b]=primitiveBounds(primitive);for(let z=Math.floor(a[2]/edge)-1;z<=Math.floor(b[2]/edge)+1;z++)for(let y=Math.floor(a[1]/edge)-1;y<=Math.floor(b[1]/edge)+1;y++)for(let x=Math.floor(a[0]/edge)-1;x<=Math.floor(b[0]/edge)+1;x++){
    const center:[number,number,number]=[(x+.5)*edge,(y+.5)*edge,(z+.5)*edge];if(Math.abs(primitiveDistance(center,primitive))<=edge*.9)surfaceBricks.add(`${x}:${y}:${z}`);
  }}
  for(const key of Object.keys(state.bricks)){const b=key.split(':').map(Number);for(let z=-1;z<=1;z++)for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++)surfaceBricks.add(`${b[0]+x}:${b[1]+y}:${b[2]+z}`);}
  if(state.mask)for(const key of cells.keys()){const p=key.split(':').map(Number),current=CORNERS.map(c=>sample(p[0]+c[0],p[1]+c[1],p[2]+c[2]));if(current.every(d=>d>=0)){cells.delete(key);continue;}if(CORNERS.some((corner,i)=>{const c=coordinates(p[0]+corner[0],p[1]+corner[1],p[2]+corner[2]);return (cached?.samples.get(c.key)?.[c.index]??0)<0&&current[i]>=0;}))surfaceBricks.add(p.map(v=>Math.floor(v/8)).join(':'));}

  // Clip planes create new cross-sections, including through a source interior.
  if(state.clips?.length){const [a,b]=source.bounds;for(let z=Math.floor(a[2]/edge)-1;z<=Math.floor(b[2]/edge)+1;z++)for(let y=Math.floor(a[1]/edge)-1;y<=Math.floor(b[1]/edge)+1;y++)for(let x=Math.floor(a[0]/edge)-1;x<=Math.floor(b[0]/edge)+1;x++){const p:[number,number,number]=[(x+.5)*edge,(y+.5)*edge,(z+.5)*edge];if(state.clips.some(c=>Math.abs(dot(p,c.normal)-c.offset)<=edge*.9)&&sourceDistance(source,p)<edge)surfaceBricks.add(`${x}:${y}:${z}`);}}
  for(const key of surfaceBricks){const [bx,by,bz]=key.split(':').map(v=>Number(v)*8);for(let z=bz;z<bz+8;z++)for(let y=by;y<by+8;y++)for(let x=bx;x<bx+8;x++){
    removeCell(`${x}:${y}:${z}`);const d=CORNERS.map(c=>sample(x+c[0],y+c[1],z+c[2]));if(d.every(v=>v>=0)||d.every(v=>v<0))continue;
    const gradient=(p:Point3):Point3=>{const [u,v,w]=p,n=[(d[1]-d[0])*(1-v)*(1-w)+(d[3]-d[2])*v*(1-w)+(d[5]-d[4])*(1-v)*w+(d[7]-d[6])*v*w,(d[2]-d[0])*(1-u)*(1-w)+(d[3]-d[1])*u*(1-w)+(d[6]-d[4])*(1-u)*w+(d[7]-d[5])*u*w,(d[4]-d[0])*(1-u)*(1-v)+(d[5]-d[1])*u*(1-v)+(d[6]-d[2])*(1-u)*v+(d[7]-d[3])*u*v],l=Math.hypot(...n)||1;return n.map(v=>v/l)as Point3;};
    const points:Point3[]=[],normals:Point3[]=[];for(const [i,j]of EDGES)if((d[i]<0)!==(d[j]<0)){const t=d[i]/(d[i]-d[j]),p=CORNERS[i].map((v,k)=>v+(CORNERS[j][k]-v)*t)as Point3;points.push(p);normals.push(gradient(p));}
    const q=qef(points,normals),point=q.map((v,k)=>(v+[x,y,z][k])*VOXEL_SIZE)as Point3,candidates=source.primitives.length>6?sourceIndex(source).get(`${Math.floor(point[0]/.5)}:${Math.floor(point[1]/.5)}:${Math.floor(point[2]/.5)}`):undefined;let closest=source.primitives[0],distance=Infinity,base=Infinity;for(const primitive of candidates??source.primitives){const signed=primitiveDistance(point,primitive),n=Math.abs(signed);base=Math.min(base,signed);if(n<distance){distance=n;closest=primitive;}}
    // sourceDistance falls back to all primitives only when every local signed
    // distance is outside the half-meter band. Reuse that exact signed minimum.
    if(candidates&&base>.5)for(const primitive of source.primitives)base=Math.min(base,primitiveDistance(point,primitive));
    const normal=gradient(q);updatedCells.add(`${x}:${y}:${z}`);setCell(`${x}:${y}:${z}`,{point,normal,material:cutMaterial(closest.material,base)});
  }}
  if(state.clips?.length)for(const [key,c]of cells)if(state.clips.some(p=>dot(c.point,p.normal)>p.offset+.025))cells.delete(key);
  if(pristine&&!cached){contourCache.set(cacheKey,{cells:new Map(cells),samples:new Map(samples)});trimContourCache();}
  const dirtyTiles=new Set<string>();
  if(reusable)for(const key of surfaceBricks){const b=key.split(':').map(Number);dirtyTiles.add(b.map(v=>Math.floor(v/10)).join(':'));}
  const groups=new Map<string,{material:string;vertices:number[];indices:number[];map:Map<string,number>}>();let tile='';
  const quad=(keys:string[],inside:boolean)=>{const c=keys.map(cell);if(c.some(v=>!v))return;const material=c[0]!.material,groupKey=tiled?tile+'/'+material:material;let g=groups.get(groupKey);if(!g){g={material,vertices:[],indices:[],map:new Map()};groups.set(groupKey,g);}const ids=keys.map((k,i)=>{let id=g!.map.get(k);if(id===undefined){id=g!.vertices.length/16;g!.map.set(k,id);const v=c[i]!;const n=v.normal,axis=Math.abs(n[1])>=Math.max(Math.abs(n[0]),Math.abs(n[2]))?1:Math.abs(n[0])>Math.abs(n[2])?0:2;const uv=axis===1?[v.point[0],v.point[2]]:axis===0?[v.point[2],v.point[1]]:[v.point[0],v.point[1]];g!.vertices.push(...v.point,...n,...uv,0,0,0,0,0,0,0,0);}return id;});if(inside)g.indices.push(ids[0],ids[1],ids[2],ids[0],ids[2],ids[3]);else g.indices.push(ids[0],ids[2],ids[1],ids[0],ids[3],ids[2]);};
  const assemblyKeys=reusable?new Set([...dirtyTiles].flatMap(tile=>cached!.cellTiles?.get(tile)??[]).concat([...updatedCells])):cells.keys();
  for(const key of assemblyKeys){if(!hasCell(key))continue;const [x,y,z]=key.split(':').map(Number);tile=[x,y,z].map(v=>Math.floor(v/80)).join(':');if(reusable&&!dirtyTiles.has(tile))continue;const d=sample(x,y,z);
    if((d<0)!==(sample(x+1,y,z)<0))quad([`${x}:${y-1}:${z-1}`,`${x}:${y}:${z-1}`,key,`${x}:${y-1}:${z}`],d<0);
    if((d<0)!==(sample(x,y+1,z)<0))quad([`${x-1}:${y}:${z-1}`,`${x-1}:${y}:${z}`,key,`${x}:${y}:${z-1}`],d<0);
    if((d<0)!==(sample(x,y,z+1)<0))quad([`${x-1}:${y-1}:${z}`,`${x}:${y-1}:${z}`,key,`${x-1}:${y}:${z}`],d<0);
  }
  const output=new Map<string,VolumeMesh>(reusable?cached!.meshes:undefined);if(reusable)for(const key of output.keys())if(dirtyTiles.has(key.split('/')[0]))output.delete(key);
  for(const [key,g]of groups){const material=g.material;const indices=simplifyPlanar(g.vertices,g.indices),remap=new Map<number,number>(),vertices:number[]=[];for(let i=0;i<indices.length;i++){const old=indices[i];let id=remap.get(old);if(id===undefined){id=vertices.length/16;remap.set(old,id);for(let k=0;k<16;k++)vertices.push(g.vertices[old*16+k]);}indices[i]=id;}output.set(key,{material,vertices:new Float32Array(vertices),indices:new Uint32Array(indices)});}
  if(pristine&&tiled){contourCache.get(cacheKey)!.meshes=output;}return [...output.values()];
}

export type VolumeRegion=[Point3,Point3];
function localGradient(d:Float32Array,u:number,v:number,w:number):Point3{
  const x=(d[1]-d[0])*(1-v)*(1-w)+(d[3]-d[2])*v*(1-w)+(d[5]-d[4])*(1-v)*w+(d[7]-d[6])*v*w,
    y=(d[2]-d[0])*(1-u)*(1-w)+(d[3]-d[1])*u*(1-w)+(d[6]-d[4])*(1-u)*w+(d[7]-d[5])*u*w,
    z=(d[4]-d[0])*(1-u)*(1-v)+(d[5]-d[1])*u*(1-v)+(d[6]-d[2])*(1-u)*v+(d[7]-d[3])*u*v,l=Math.hypot(x,y,z)||1;return [x/l,y/l,z/l];
}
// The signs of the eight corners determine which edges cross the
// surface. Keep their original order for identical QEF accumulation.
const crossings=Array.from({length:256},(_,mask)=>Uint8Array.from(
  EDGES.filter(([a,b])=>((mask>>a)^(mask>>b))&1).flat()));
/** The same regularized QEF as the full mesher, accumulated without per-edge
 * point lists or nested matrices on the input event's critical path. */
function localQef(d:Float32Array,signs:number):Point3{
  let xx=0,xy=0,xz=0,yy=0,yz=0,zz=0,bx=0,by=0,bz=0,mx=0,my=0,mz=0,count=0;
  const edges=crossings[signs];
  for(let i=0;i<edges.length;i+=2){
    const a=edges[i],b=edges[i+1];
    const t=d[a]/(d[a]-d[b]),ca=CORNERS[a],cb=CORNERS[b],u=ca[0]+(cb[0]-ca[0])*t,v=ca[1]+(cb[1]-ca[1])*t,w=ca[2]+(cb[2]-ca[2])*t,n=localGradient(d,u,v,w),h=n[0]*u+n[1]*v+n[2]*w;
    xx+=n[0]*n[0];xy+=n[0]*n[1];xz+=n[0]*n[2];yy+=n[1]*n[1];yz+=n[1]*n[2];zz+=n[2]*n[2];bx+=n[0]*h;by+=n[1]*h;bz+=n[2]*h;mx+=u;my+=v;mz+=w;count++;
  }
  xx+=.001;yy+=.001;zz+=.001;bx+=.001*mx/count;by+=.001*my/count;bz+=.001*mz/count;
  const a=yy*zz-yz*yz,b=xz*yz-xy*zz,c=xy*yz-xz*yy,e=xx*zz-xz*xz,f=xy*xz-xx*yz,g=xx*yy-xy*xy,det=xx*a+xy*b+xz*c;
  if(Math.abs(det)<1e-12)return [mx/count,my/count,mz/count];
  return [Math.max(0,Math.min(1,(a*bx+b*by+c*bz)/det)),Math.max(0,Math.min(1,(b*bx+e*by+f*bz)/det)),Math.max(0,Math.min(1,(c*bx+f*by+g*bz)/det))];
}
/** Native-spacing local surface extraction for interactive predictions. This
 * never builds, copies, or waits for an entire object's contour template. */
export function meshVolumeRegion(source:SolidSource,state:VolumeState,bounds:VolumeRegion,timing?:number[],stride:1|2=1):VolumeMesh[]{
  const spacing=VOXEL_SIZE*stride,edge=BRICK_SIZE/stride;
  const start=performance.now(),lo=bounds[0].map(v=>Math.floor(v/spacing)-2),hi=bounds[1].map(v=>Math.ceil(v/spacing)+2),nx=hi[0]-lo[0]+2,ny=hi[1]-lo[1]+2,nz=hi[2]-lo[2]+2,samples=new Float32Array(nx*ny*nz),cells=new Array<ContourCell|undefined>(samples.length);
  // Only primitives within the local surface halo can own a zero crossing.
  // Distant branches need no spatial-index construction on a first hit.
  const primitives=source.primitives.filter(s=>{const b=primitiveBounds(s);return [0,1,2].every(k=>b[0][k]<=hi[k]*spacing+.1&&b[1][k]>=lo[k]*spacing-.1);});
  const sampleIndex=(x:number,y:number,z:number)=>(z-lo[2])*ny*nx+(y-lo[1])*nx+x-lo[0];
  // Read each edited brick once rather than allocating a coordinate/key per
  // sample. Unedited samples retain the same quantization as SparseVolume.
  const point:Point3=[0,0,0],row=new Float64Array(8);
  for(let bz=Math.floor(lo[2]/edge);bz<=Math.floor((hi[2]+1)/edge);bz++)for(let by=Math.floor(lo[1]/edge);by<=Math.floor((hi[1]+1)/edge);by++)for(let bx=Math.floor(lo[0]/edge);bx<=Math.floor((hi[0]+1)/edge);bx++){
    const key=`${bx}:${by}:${bz}`,brick=state.bricks[key],mask=state.mask?.[key];
    const candidates=brick?primitives:brickCandidates(primitives,bx,by,bz);
    const x0=Math.max(lo[0],bx*edge),count=Math.min(hi[0]+2,(bx+1)*edge)-x0;
    for(let z=Math.max(lo[2],bz*edge);z<=Math.min(hi[2]+1,bz*edge+edge-1);z++)for(let y=Math.max(lo[1],by*edge);y<=Math.min(hi[1]+1,by*edge+edge-1);y++){
      const index=((z-bz*edge)*64+(y-by*edge)*8+x0-bx*edge)*stride,at=sampleIndex(x0,y,z);
      point[1]=y*spacing;point[2]=z*spacing;
      if(!brick)sourceRow(row,candidates,x0,count,spacing,point);
      for(let j=0;j<count;j++){
        const i=index+j*stride;
        let d=(brick?brick[i]:quantize(row[j]))*DISTANCE_UNIT;
        if(state.clips){
          point[0]=(x0+j)*spacing;
          for(const c of state.clips)d=Math.max(d,quantize(dot(point,c.normal)-c.offset)*DISTANCE_UNIT);
        }
        if(d<0&&state.mask&&!((mask?.[i>>>5]??0)&(1<<(i&31))))d=spacing*.5;
        samples[at+j]=d;
      }
    }
  }
  const sampled=performance.now();
  const first=primitives[0]?.material;
  const uniform=primitives.length===1&&cutMaterial(first,-1)===first;
  const plane=nx*ny,d=new Float32Array(8),offsets=[0,1,nx,nx+1,plane,plane+1,plane+nx,plane+nx+1];
  // This cell owns the three edges leaving corner 0 along +X, +Y, +Z.
  const ownerMask=1|(1<<1)|(1<<2)|(1<<4);
  const faces:number[]=[];
  // Adjacent cells share a YZ face. Retain four sign bits from the
  // previous column. Only surface cells need all eight actual distances.
  const side=(i:number)=>(samples[i]<0?1:0)|(samples[i+nx]<0?4:0)|
    (samples[i+plane]<0?16:0)|(samples[i+plane+nx]<0?64:0);
  for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++){
    let id=sampleIndex(lo[0],y,z),left=side(id);
    for(let x=lo[0];x<=hi[0];x++,id++){
      const right=side(id+1),signs=left|(right<<1);
      left=right;
      if(!signs||signs===255)continue;
      if(x>lo[0]&&x<hi[0]&&y>lo[1]&&y<hi[1]&&z>lo[2]&&z<hi[2]&&
        (signs&ownerMask)!==0&&(signs&ownerMask)!==ownerMask)faces.push(id);
      for(let i=0;i<8;i++)d[i]=samples[id+offsets[i]];
      const q=localQef(d,signs),point:Point3=[(q[0]+x)*spacing,(q[1]+y)*spacing,(q[2]+z)*spacing];
      let closest=primitives[0],distance=Infinity,base=Infinity;
      if(!uniform)for(const primitive of primitives){
        let signed:number;
        if(primitive.type==='box'){
          const [cx,cy,cz]=primitive.center,[hx,hy,hz]=primitive.half;
          const u=Math.abs(point[0]-cx)-hx,v=Math.abs(point[1]-cy)-hy,w=Math.abs(point[2]-cz)-hz;
          if(Math.max(u,v,w)>=distance)continue;
          signed=boxDistance(u,v,w);
        }else signed=primitiveDistance(point,primitive);
        base=Math.min(base,signed);
        if(Math.abs(signed)<distance){closest=primitive;distance=Math.abs(signed);}
      }
      cells[id]={point,normal:localGradient(d,q[0],q[1],q[2]),material:cutMaterial(closest.material,base)};
    }
  }
  const extracted=performance.now();
  type Group={vertices:number[];indices:number[];ids:Map<ContourCell,number>};
  const groups=new Map<string,Group>();
  // Each cell is shared by up to six faces. Only material boundaries need
  // separate indices. Emit packed vertices directly for interior triangles.
  const append=(out:number[],c:ContourCell)=>{
    const p=c.point,n=c.normal,axis=Math.abs(n[1])>=Math.max(Math.abs(n[0]),Math.abs(n[2]))?1:Math.abs(n[0])>Math.abs(n[2])?0:2;
    out.push(p[0],p[1],p[2],n[0],n[1],n[2],axis===0?p[2]:p[0],axis===1?p[2]:p[1],0,0,0,0,0,0,0,0);
    return out;
  };
  const emit=(g:Group,c:ContourCell)=>{
    let id=g.ids.get(c);
    if(id===undefined){
      id=g.vertices.length/16;
      append(g.vertices,c);
      g.ids.set(c,id);
    }
    g.indices.push(id);
  };
  const triangle=(u:ContourCell,v:ContourCell,w:ContourCell)=>{
    let contained=true;
    for(let k=0;k<3;k++){
      const lo=Math.min(u.point[k],v.point[k],w.point[k]),hi=Math.max(u.point[k],v.point[k],w.point[k]);
      if(hi<bounds[0][k]||lo>bounds[1][k])return;
      if(lo<bounds[0][k]||hi>bounds[1][k])contained=false;
    }
    const material=u.material;
    let group=groups.get(material);
    if(!group){group={vertices:[],indices:[],ids:new Map()};groups.set(material,group);}
    if(contained){emit(group,u);emit(group,v);emit(group,w);return;}
    let polygon=[append([],u),append([],v),append([],w)];
    // Clip at the same bounds used to suppress the old skin in the GPU. No
    // duplicate surfaces or holes at overlapping prediction-region edges.
    for(let axis=0;axis<3;axis++)for(let side=0;side<2;side++){
      const edge=bounds[side][axis];
      if(polygon.every(p=>side?p[axis]<=edge:p[axis]>=edge))continue;
      const out:number[][]=[];
      for(let i=0;i<polygon.length;i++){
        const a=polygon[i],b=polygon[(i+1)%polygon.length];
        const ai=side?a[axis]<=edge:a[axis]>=edge,bi=side?b[axis]<=edge:b[axis]>=edge;
        if(ai)out.push(a);
        if(ai!==bi){
          const t=(edge-a[axis])/(b[axis]-a[axis]),p=a.map((val,k)=>val+(b[k]-val)*t);
          p[axis]=edge;out.push(p);
        }
      }
      polygon=out;
      if(!polygon.length)return;
    }
    if(polygon.length<3)return;
    const first=group.vertices.length/16;
    for(const p of polygon)group.vertices.push(...p);
    for(let i=1;i<polygon.length-1;i++)group.indices.push(first,first+i,first+i+1);
  };
  const quad=(i:number,j:number,k:number,l:number,inside:boolean)=>{
    const a=cells[i],b=cells[j],c=cells[k],d=cells[l];
    if(!a||!b||!c||!d)return;
    if(inside){triangle(a,b,c);triangle(a,c,d);}
    else{triangle(a,c,b);triangle(a,d,c);}
  };
  for(const id of faces){
    const inside=samples[id]<0;
    if(inside!==(samples[id+1]<0))quad(id-nx-plane,id-plane,id,id-nx,inside);
    if(inside!==(samples[id+nx]<0))quad(id-1-plane,id-1,id,id-plane,inside);
    if(inside!==(samples[id+plane]<0))quad(id-1-nx,id-nx,id,id-1,inside);
  }
  if(timing)timing.push(sampled-start,extracted-sampled,performance.now()-extracted);
  return [...groups].map(([material,g])=>({material,vertices:new Float32Array(g.vertices),indices:new Uint32Array(g.indices)}));
}
export function brushRegion(brush:EditBrush):VolumeRegion{const extent=brush.box??brush.axis.map(v=>Math.abs(v)*brush.depth*.55+Math.sqrt(Math.max(0,1-v*v))*brush.radius*(brush.profile?1.1:1.03))as Point3,center=brush.box?brush.center:brush.center.map((v,k)=>v+brush.axis[k]*brush.depth*.45);return [center.map((v,k)=>Math.floor((v-extent[k])/VOXEL_SIZE)*VOXEL_SIZE-VOXEL_SIZE*2)as Point3,center.map((v,k)=>Math.ceil((v+extent[k])/VOXEL_SIZE)*VOXEL_SIZE+VOXEL_SIZE*2)as Point3];}
/** Local surface regions touched by existing sparse bricks. Rebuilding them
 * alongside pending brushes preserves accepted cuts during later predictions. */
export function volumeBrickRegions(state:VolumeState,padding=VOXEL_SIZE*2):VolumeRegion[]{return Object.keys(state.bricks).map(key=>{const b=key.split(':').map(Number),lo=b.map(v=>v*BRICK_SIZE*VOXEL_SIZE-padding)as Point3,hi=b.map(v=>(v*BRICK_SIZE+BRICK_SIZE)*VOXEL_SIZE+padding)as Point3;return [lo,hi];});}
export function mergeVolumeRegions(regions:VolumeRegion[]):VolumeRegion[]{const output:VolumeRegion[]=[];for(const region of regions){let current:VolumeRegion=region.map(p=>[...p])as VolumeRegion;for(let i=0;i<output.length;){const other=output[i];if([0,1,2].every(k=>current[0][k]<=other[1][k]&&current[1][k]>=other[0][k])){current=[[0,1,2].map(k=>Math.min(current[0][k],other[0][k]))as Point3,[0,1,2].map(k=>Math.max(current[1][k],other[1][k]))as Point3];output.splice(i,1);i=0;}else i++;}output.push(current);}return output;}
