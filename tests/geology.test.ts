import {expect,it} from 'vitest';
import {groundLayer} from '../shared/geology';
import {terrainRecord} from '../shared/terrain-volume';
import {resourceYield} from '../shared/inventory';
import type {Point3} from '../shared/rocks';

const rock=(x:number,z:number)=>[0,.8,.2,0,0,0,0,0];
const ground=(p:Point3,weights=rock)=>terrainRecord(p,(x,z)=>({height:2+x*.05-z*.025,normal:[0,1,0]}),weights);
it('shows continuous soil layers and returns the material that players can see',()=>{
  const a=ground([-1,1,0]),b=ground([0,1,0]);
  for(let i=0;i<80;i++){
    const y=2-i*.025,point:Point3=[0,y,.5];
    const layers=[a,b].map(record=>{
      const field=record.source.primitives[0];
      if(field.type!=='heightfield')throw Error('Missing layer');
      const layer=groundLayer(field,-record.prop.x,y-record.prop.y,.5);
      expect(layer.weights.reduce((n,w)=>n+w,0)).toBeCloseTo(1,6);
      expect(Math.min(...layer.weights)).toBeGreaterThanOrEqual(-1e-8);
      expect(layer.item).toBe(resourceYield(record.prop,record.source,point)?.item);
      return layer;
    });
    expect(layers[0]).toEqual(layers[1]);
  }
  expect(resourceYield(a.prop,a.source,[0,1.66,0])?.item).toBe('dirt');
  expect(resourceYield(a.prop,a.source,[0,.1,0])?.item).toBe('stone');
});
it('keeps dunes sandy under a scoop and shows bedrock below the gravel',()=>{
  const dune=ground([0,1,0],()=>[1,0,0,0,0,0,0,0]);
  expect(resourceYield(dune.prop,dune.source,[0,1.63,0])?.item).toBe('sand');
  expect(resourceYield(dune.prop,dune.source,[0,1,0])?.item).toBe('stone');
});
