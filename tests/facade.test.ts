import {it,expect} from 'vitest';
import {cladWall} from '../client/wall-geometry';
import {objectDefinition} from '../shared/object-registry';
import {OPENINGS} from '../shared/build-parts';

it.each(['wall-wood','wall-stone','wall-brick'])('keeps %s trim, courses and mortar within the same cuttable wall',id=>{
  const {width,depth,height}=objectDefinition(id).wall!;
  for(const name of [undefined,'door','window']as const){
    const pieces=cladWall(id,name);
    expect(pieces.length).toBeLessThanOrEqual(6);
    expect(pieces.length).toBeGreaterThan(1);
    const opening=name?OPENINGS[name]:null;
    let out=0,covered=0;
    for(const {vertices:v,indices} of pieces){
      expect(v.every(Number.isFinite)).toBe(true);
      for(let j=0;j<v.length;j+=16){
        if(Math.abs(v[j])>width/2+.001||Math.abs(v[j+2])>depth/2+.001||v[j+1]<-.001||v[j+1]>height+.001)out++;
      }
      if(opening)for(let i=0;i<indices.length;i+=3){
        const ids=indices.subarray(i,i+3);
        const x=ids.reduce((a,b)=>a+v[16*b]/3,0),y=ids.reduce((a,b)=>a+v[16*b+1]/3,0);
        if(y>opening.bottom+.001&&y<opening.bottom+opening.height-.001&&Math.abs(x)<opening.width/2-.001)covered++;
      }
    }
    expect({out,covered}).toEqual({out:0,covered:0});
  }
});
