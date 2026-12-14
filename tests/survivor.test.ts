import {describe,expect,it} from 'vitest';
import {survivorGeometry,outfitIndex,crewColors,crewJoints} from '../client/survivor-geometry';
import {toolIds} from '../shared/tools';
describe('shared islander meshes',()=>{
  it('covers every tool and both detail levels with finite vertices and palette addresses',()=>{
    for(const joint of [...crewJoints,...toolIds])for(const far of [false,true]){
      const {vertices:v,indices,material}=survivorGeometry(joint,far);
      expect(material).toBe('crew');
      expect(indices.length).toBeGreaterThan(0);
      expect(indices.every(index=>index<v.length/16)).toBe(true);
      expect(v.every((x,i)=>Number.isFinite(x)&&(i%16!==6||x>=0&&x<crewColors.width&&Number.isInteger(x)))).toBe(true);
    }
    const total=(far:boolean)=>crewJoints.reduce((n,j)=>n+survivorGeometry(j,far).indices.length/3,0);
    expect(total(true)).toBeLessThan(total(false)/4);
  });
  it('keeps the same outfit when a player rejoins',()=>{
    expect(crewColors.data.length).toBe(4*crewColors.width*crewColors.height);
    for(const id of ['Island-ı','a','海岸','2ed28ee2-2682-4564-b3b2-cdab4930b4d9']){
      const row=outfitIndex(id);
      expect(row).toBeGreaterThanOrEqual(0);
      expect(row).toBeLessThan(crewColors.height);
      expect(outfitIndex(id)).toBe(row);
    }
  });
});
