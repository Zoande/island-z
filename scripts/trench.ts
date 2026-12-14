import {initializeMeshRefinement} from '../shared/mesh-refinement';
import {compactTerrain} from '../shared/ground-detail';
import {groundBrush,type WorkTool} from '../shared/tools';
import {excavate,terrainStroke} from '../shared/terrain-stroke';
import {terrainMeshes} from '../shared/terrain-volume';
import type {SolidRecord} from '../shared/destruction';
import type {BuildScene} from '../shared/build-scene';
import type {IslandRenderer} from '../client/renderer';
import type {Point3} from '../shared/rocks';

/** Render-only fixture. A sloping approach, two banks and a narrow deep
 * section expose seams and the transition from turf to rock in one pose. */
export async function digTrench(scene:BuildScene,renderer:IslandRenderer,x:number,z:number){
  await initializeMeshRefinement();
  const final=new Map<string,SolidRecord>();
  let cuts=0;
  const stamp=(tool:WorkTool,dx:number,dz:number,depth:number,axis:Point3)=>{
    const y=scene.terrain(x+dx,z+dz).height;
    const point:Point3=[x+dx,y-depth,z+dz];
    const brush=groundBrush(tool,point,axis,++cuts,[0,0,0]);
    const edit=excavate(terrainStroke(brush,point),p=>scene.terrainRecord(p));
    if(!edit.removed)return;
    for(const r of edit.records){
      scene.applyRecord(r);
      final.set(r.id,r);
    }
  };
  for(let i=0;i<18;i++){
    const v=.9-.48*i,u=-.06-.22*Math.sin(i*.72);
    for(const d of [-.77,-.27,.27,.77])stamp('shovel',u+d,v,0,[0,-1,0]);
    for(let j=1;j<=Math.min(i*.67,4);j++)
      for(const d of [-.49,0,.49])stamp('shovel',u+d,v,.255*j,[0,-1,0]);
    if(i>7)for(const d of [-.38,0,.38])stamp('pickaxe',u+d,v,1.21,[0,-.96,-.28]);
  }
  let originalTriangles=0,triangles=0;
  for(const record of final.values()){
    const raw=terrainMeshes(record.source,record.volume),meshes=raw.map(m=>compactTerrain(m));
    for(const mesh of raw)originalTriangles+=mesh.indices.length/3;
    for(const mesh of meshes)triangles+=mesh.indices.length/3;
    renderer.setDamagedMesh(record,meshes);
  }
  return {cuts,cells:final.size,originalTriangles,triangles};
}
