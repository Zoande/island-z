import {describe,it,expect} from 'vitest';
import {toolIds} from '../shared/tools';
import {toolGeometry,chipGeometry} from '../client/tool-geometry';
import {WorkEffects,chipLimit} from '../client/work-effects';
import type {PlayerCamera} from '../client/camera';

describe('work effects',()=>{
  it('builds compact, indexed and finite geometry for all tools and chips',()=>{
    for(const shape of [...toolIds.map(id=>toolGeometry(id)),[chipGeometry('stone'),chipGeometry('wood')]]){
      const triangles=shape.reduce((n,g)=>n+g.indices.length/3,0);
      expect(triangles).toBeLessThan(8000);
      for(const {vertices,indices}of shape){
        expect(vertices.every(Number.isFinite)).toBe(true);
        expect(indices.every(i=>i<vertices.length/16)).toBe(true);
        let min=Infinity;
        for(let i=0;i<vertices.length;i+=16)min=Math.min(min,Math.hypot(vertices[i+3],vertices[i+4],vertices[i+5]));
        expect(min).toBeGreaterThan(.999);
      }
    }
  });
  it('moves an equipped tool as a rigid body and bounds client debris',()=>{
    const fx=new WorkEffects(),camera={yaw:.25,pitch:-.5,character:{velocity:[0,0,0]}} as unknown as PlayerCamera;
    expect(fx.pose(camera,1,0)).toBeUndefined();
    fx.tool='shovel';fx.pose(camera,1,0);
    const rest=fx.pose(camera,1,300)!.slice();
    for(let i=0;i<40;i++)fx.strike([.2,.7,.5],[0,-1,0],'sand',i,false,310);
    const swung=fx.pose(camera,1,390)!;
    expect(Math.hypot(...swung.subarray(4,8))).toBeCloseTo(1);
    expect(Math.hypot(...swung.subarray(0,3))).toBeGreaterThan(Math.hypot(...rest.subarray(0,3)));
    const chips=fx.chips(390,[0,0,0]);
    expect(chips.reduce((n,c)=>n+c.count,0)).toBe(chipLimit);
    expect(fx.chips(1000,[0,0,0])).toHaveLength(0);
  });
});
