import {beforeAll,expect,it} from 'vitest';
import {initializeMeshRefinement} from '../shared/mesh-refinement';
import {compactTerrain} from '../shared/ground-detail';
import {groundBrush,type WorkTool} from '../shared/tools';
import {terrainMeshes,terrainRecord} from '../shared/terrain-volume';
import {excavate,terrainStroke} from '../shared/terrain-stroke';
import type {VolumeMesh} from '../shared/volume';
import type {Point3} from '../shared/rocks';

beforeAll(initializeMeshRefinement);

function border({vertices,indices}:VolumeMesh){
  // Two triangles sharing an edge along a plane are interior to the patch.
  // Cancel opposite windings to compare only the open contour at the seam.
  const found=new Set<string>();
  for(let i=0;i<indices.length;i+=3)for(let j=0;j<3;j++){
    const a=indices[i+j]*16,b=indices[i+(j+1)%3]*16;
    for(let k=0;k<3;k++){
      const n=vertices[a+k];
      if((n===0||n===1)&&vertices[b+k]===n){
        const from=vertices.subarray(a,a+3).join(','),to=vertices.subarray(b,b+3).join(',');
        if(!found.delete(to+'-'+from))found.add(from+'-'+to);
        break;
      }
    }
  }
  return [...found].sort();
}

it('keeps directed seam edges and material attributes across fresh and compacted cuts',()=>{
  const base=(p:Point3)=>terrainRecord(p,(x,z)=>({height:.55+.11*x-.23*z,normal:[0,1,0]}),
    ()=>[.15,.5,.15,.1,0,0,.1,0]);
  let original=0,reduced=0;
  for(const tool of ['shovel','pickaxe','hoe','hammer','hands'] as WorkTool[])for(const x of [-.04,-.48,.13,.61]){
    const p:Point3=[x,.55+.11*x,-.01];
    const stroke=terrainStroke(groundBrush(tool,p,[.6,-.8,0],17,[0,0,0]),p);
    for(const r of excavate(stroke,base).records){
      for(const mesh of terrainMeshes(r.source,r.volume)){
        const compact=compactTerrain(mesh);
        expect(border(compact)).toEqual(border(mesh));
        const vertices=new Set<string>();
        for(let i=0;i<mesh.vertices.length;i+=16)vertices.add(attributes(mesh.vertices,i));
        for(let i=0;i<compact.vertices.length;i+=16)if(!vertices.has(attributes(compact.vertices,i)))
          throw Error('A crossing changed attributes during compaction');
        expect(compact.indices.every(k=>k*16<compact.vertices.length)).toBe(true);
        original+=mesh.vertices.byteLength+mesh.indices.byteLength;
        reduced+=compact.vertices.byteLength+compact.indices.byteLength;
      }
    }
  }
  expect(original).toBeGreaterThan(1e6);
  expect(reduced).toBeLessThan(.25*original);
});

function attributes(v:Float32Array,i:number){
  return Buffer.from(v.buffer,v.byteOffset+i*4,16*4).toString('hex');
}
