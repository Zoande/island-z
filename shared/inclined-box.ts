import type {Point3} from './rocks';
import type {SolidPrimitive} from './volume';

/** Slope in a piece's local frame, before the whole object is turned in the world. */
export interface Incline {axis:0|2; angle:number}
export interface Box {center:Point3; size:Point3; incline?:Incline}
export function inclinePoint([x,y,z]:Point3,incline?:Incline):Point3{
  if(!incline)return [x,y,z];
  const c=Math.cos(incline.angle),s=Math.sin(incline.angle);
  return incline.axis===0?[x,c*y-s*z,s*y+c*z]:[c*x-s*y,s*x+c*y,z];
}
export function boxSource({center,size,incline,material}:Box&{material:string}):SolidPrimitive{
  const half=size.map(v=>v*.5)as Point3;
  if(!incline)return {type:'box',center,half,material};
  // Keep the true six planes for the row clipper. A stair-step envelope
  // would fill the space beneath rafters when struck with a tool.
  const extent:Point3=[0,0,0],planes:number[][]=[];
  for(let i=0;i<3;i++){
    const unit:Point3=[0,0,0];unit[i]=1;
    const axis=inclinePoint(unit,incline);
    let dot=0;
    for(let k=0;k<3;k++){
      dot+=center[k]*axis[k];
      extent[k]+=Math.abs(axis[k])*half[i];
    }
    for(const side of [-1,1])planes.push([...axis.map(v=>v*side),half[i]+side*dot]);
  }
  const corner=(s:number)=>center.map((v,k)=>v+s*extent[k])as Point3;
  return {type:'planes',planes,bounds:[corner(-1),corner(1)],material};
}
