import {MeshoptSimplifier} from 'meshoptimizer/simplifier';
import type {VolumeMesh} from './volume';

// Preserve normals, topsoil boundaries and every open edge. The saved field,
// contact shape and ray queries all stay at the original 16 samples per metre.
const weights=[0,0,0,.035,.035,.035,0,0,.05,.05,.05,.05,.05,.05,.05,.05];

/** Simplification only selects existing zero crossings. Keep all vertices on
 * cell planes, including a cut that lies exactly on a lattice node. A cell can
 * safely border an unsimplified preview, a refreshed tile or a different LOD. */
export function compactTerrain(mesh:VolumeMesh,error=.003):VolumeMesh{
  const {indices,vertices}=mesh;
  if(indices.length<384)return mesh;
  const locks=new Uint8Array(vertices.length/16);
  for(let i=0;i<vertices.length;i+=16){
    const x=vertices[i],y=vertices[i+1],z=vertices[i+2];
    if(x===0||x===1||y===0||y===1||z===0||z===1)locks[i/16]=1;
  }
  const [reduced]=MeshoptSimplifier.simplifyWithAttributes(indices,vertices,16,vertices,16,weights,
    locks,Math.floor(indices.length/75)*3,error,['LockBorder','ErrorAbsolute']);
  if(!reduced.length||reduced.length>=indices.length)return mesh;
  const [remap,count]=MeshoptSimplifier.compactMesh(reduced),out=new Float32Array(count*16);
  for(let i=0;i<remap.length;i++){
    const slot=remap[i];
    if(slot!==0xffffffff)out.set(vertices.subarray(i*16,i*16+16),slot*16);
  }
  return {material:mesh.material,indices:reduced,vertices:out};
}
