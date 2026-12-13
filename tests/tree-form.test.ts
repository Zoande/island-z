import {forestGeometry} from '../client/tree-geometry';
import {survivingFoliage} from '../client/damaged-foliage';
import {objectDefinition} from '../shared/object-registry';
import {it,expect} from 'vitest';
import {forestVariants,treeSpecies} from '../shared/species';
import {treeForm} from '../shared/tree-form';
import {recordFor,isTree,volumeRay,sourceFor} from '../shared/destruction';
import {solidComponents} from '../shared/solid-components';
import {SparseVolume} from '../shared/volume';
import {playerCollider} from '../shared/object-colliders';
import {resourceYield} from '../shared/inventory';
import {isTimber} from '../shared/timber';

it('grows connected roots, branches and stems with the same harvest and collision as original trees',()=>{
  for(const {kind,model} of forestVariants){
    const p={kind,variant:model,x:0,y:0,z:0,scale:1,rotation:0};
    const tree=treeForm(kind,model),r=recordFor(kind,p,[]);
    expect(tree.boughs).toHaveLength(treeSpecies[kind].limbs);
    expect(isTimber(r.source)).toBe(true);
    expect(isTree(p)).toBe(true);
    expect(r.source).toBe(sourceFor(p,[]));
    expect(playerCollider(p)?.top).toBe(tree.height);
    expect(resourceYield(p)).toEqual({item:'wood',count:3});
    expect(volumeRay(r,[0,1.1,2],[0,0,-1],3)?.distance,kind).toBeLessThan(2);
    expect(solidComponents(r.source,r.volume),kind).toHaveLength(1);
    const v=new SparseVolume(r.source,r.volume,true);
    const half=tree.radius+.32;
    v.edit({center:[0,1.13,0],axis:[0,0,1],radius:0,depth:0,box:[half,.12,half],seed:301});
    const pieces=solidComponents(r.source,v.state);
    expect(pieces.length,kind).toBeGreaterThanOrEqual(2);
    const top=pieces.find(c=>c.bounds[1][1]>tree.height-.2)!,stump=pieces.find(c=>c.bounds[0][1]<0)!;
    const mesh=forestGeometry(kind,model,0);
    const remaining=(mask:Record<string,number[]>)=>survivingFoliage({...r,volume:{...v.state,mask}},mesh);
    if(kind!=='juniper'){
      expect(remaining(top.mask)[0]?.indices.length,kind).toBe(mesh[1].indices.length);
      expect(remaining(stump.mask)).toHaveLength(0);
    }
    expect(pieces.some(c=>c.bounds[0][1]>.99&&c.bounds[1][1]>tree.height-.2),kind).toBe(true);
    expect(pieces.some(c=>c.bounds[0][1]<0&&c.bounds[1][1]<1.13),kind).toBe(true);
  }
},30000);

it('keeps three levels of each species within two material draws and a portable array atlas',()=>{
  const models=objectDefinition('tree').variants;
  expect(models.slice(15)).toEqual(forestVariants);
  expect(models.length*8).toBeLessThanOrEqual(256);
  for(const {kind,model} of forestVariants){
    let previous=Infinity;
    for(const level of [0,1,2]){
      const geometry=forestGeometry(kind,model,level);
      expect(geometry).toHaveLength(2);
      let triangles=0;
      for(const g of geometry){
        expect(g.vertices.every(Number.isFinite)).toBe(true);
        expect(g.indices.every(i=>i<g.vertices.length/16)).toBe(true);
        triangles+=g.indices.length/3;
      }
      expect(triangles).toBeLessThan(previous);
      expect(triangles).toBeLessThan([6500,1800,480][level]);
      previous=triangles;
    }
  }
});
