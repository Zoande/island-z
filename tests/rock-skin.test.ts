import {it,expect} from 'vitest';
import {rockPoints,ROCK_VARIANTS} from '../shared/rocks';
import {carvedSurface,recordFor} from '../shared/destruction';
import {primitiveDistance} from '../shared/volume';
import {rockSkin} from '../client/rock-skin';

it('shares the actual convex field outside local stone patches and excludes detached fragments',()=>{
  const models=Array.from({length:ROCK_VARIANTS},(_,i)=>rockPoints('island-z',i));
  for(let variant=0;variant<models.length;variant++){
    const record=recordFor('stone',{kind:'rock',variant,x:2,y:0,z:-2,rotation:0,scale:3},models);
    expect(carvedSurface(record)).toBe(true);
    expect(carvedSurface({...record,volume:{...record.volume,mask:{}}})).toBe(false);
    const shape=record.source.primitives[0],{vertices:v,indices}=rockSkin(record.source);
    let volume=0,error=0,flipped=0;
    for(let i=0;i<v.length;i+=16){
      error=Math.max(error,Math.abs(primitiveDistance([v[i],v[i+1],v[i+2]],shape)));
    }
    for(let i=0;i<indices.length;i+=3){
      const a=indices[i]*16,b=indices[i+1]*16,c=indices[i+2]*16;
      const ux=v[b]-v[a],uy=v[b+1]-v[a+1],uz=v[b+2]-v[a+2];
      const vx=v[c]-v[a],vy=v[c+1]-v[a+1],vz=v[c+2]-v[a+2];
      const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;
      if(x*v[a+3]+y*v[a+4]+z*v[a+5]<-1e-6)flipped++;
      volume+=(x*v[a]+y*v[a+1]+z*v[a+2])/6;
    }
    expect(error).toBeLessThan(1e-6);
    expect(flipped).toBe(0);
    expect(volume).toBeGreaterThan(.6);
    expect(indices.length/3).toBeLessThan(2200);
  }
});
