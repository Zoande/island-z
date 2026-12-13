import type {GeometryData} from './geometry';
import type {Point3} from '../shared/rocks';
import type {SolidSource} from '../shared/volume';

const distance=(n:number[],p:Point3)=>n[0]*p[0]+n[1]*p[1]+n[2]*p[2]-n[3];

/** The material field used by mining is a convex envelope, while the
 * undamaged scenery mesh can have shallow dimples. Intersect its actual
 * half spaces once per variant. Outside edited regions this exact surface
 * can be shared by every damaged boulder, including large cave ceilings. */
export function rockSkin(source:SolidSource):GeometryData {
  const shape=source.primitives[0];
  if(shape?.type!=='planes'||source.primitives.length!==1)throw Error('Missing stone envelope');
  const radius=2*Math.max(...shape.bounds.flat().map(Math.abs))+.1;
  const vertices:number[]=[],indices:number[]=[];
  for(const n of shape.planes){
    // Planes come from unit face normals in sourceFor. Choose orthonormal
    // tangents such that u cross v faces out from the stone.
    const [x,y,z,w]=n;
    const u:Point3=Math.abs(y)<.9?[z,0,-x]:[0,-z,y];
    const length=Math.hypot(...u);
    for(let i=0;i<3;i++)u[i]/=length;
    const v:Point3=[y*u[2]-z*u[1],z*u[0]-x*u[2],x*u[1]-y*u[0]];
    const corner=(a:number,b:number):Point3=>[0,1,2].map(k=>w*n[k]+radius*(a*u[k]+b*v[k]))as Point3;
    let face=[corner(-1,-1),corner(1,-1),corner(1,1),corner(-1,1)];
    for(const plane of shape.planes){
      if(plane===n)continue;
      let a=face[face.length-1],da=distance(plane,a);
      let out:Point3[]|undefined;
      for(let i=0;i<face.length;i++){
        const b=face[i],db=distance(plane,b);
        if(da>1e-9||db>1e-9)out??=face.slice(0,i);
        if((da>1e-9)!==(db>1e-9)){
          const t=Math.max(0,Math.min(1,da/(da-db)));
          out!.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])]);
        }
        if(db<=1e-9)out?.push(b);
        a=b;da=db;
      }
      if(out)face=out;
      if(face.length<3)break;
    }
    if(face.length<3)continue;
    const start=vertices.length/16;
    for(const p of face)vertices.push(...p,x,y,z,p[0],p[2],0,0,0,0,0,0,0,0);
    for(let i=1;i<face.length-1;i++)indices.push(start,start+i,start+i+1);
  }
  return {material:shape.material,vertices:new Float32Array(vertices),indices:new Uint32Array(indices)};
}
