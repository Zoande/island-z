import {describe,expect,it} from 'vitest';
import {WorldGenerator} from '../shared/world';
import {BuildScene} from '../shared/build-scene';
import {worldSpawn} from '../shared/spawn';

describe('Split Rock Cove',()=>{
  it.each([['island-z',30720],['wild-rose',4096],['coast-test',1024],['other-island',512]] as const)(
    'places the landing, a swimmable fault and two separate basalt stacks on %s at %i metres',(seed,islandSizeMeters)=>{
      const w=new WorldGenerator({seed,islandSizeMeters}),{x,z,scale:s}=w.relief!.cove;
      const [a,y,b]=worldSpawn(new BuildScene(w));
      expect(Math.hypot(x-a,z-64*s-b)).toBeLessThan(30);
      expect(y).toBeGreaterThan(0);
      expect(w.surfaceWater(a,b)).toBeNull();
      expect(w.sample(a,b).normal[1]).toBeGreaterThan(.94);
      const at=(u:number,v:number)=>w.height(x+u*s,z-v*s);
      for(let v=175;v<=216;v+=3){
        const fault=-54-.13*(v-196);
        expect(at(fault,v)).toBeLessThan(-.55*s);
        expect(w.surfaceWater(x+fault*s,z-v*s)?.kind).toBe('ocean');
      }
      expect(at(-65,196)).toBeGreaterThan(10*s);
      expect(at(-43,196)).toBeGreaterThan(8*s);
      expect(at(0,125)).toBeLessThan(2*s);
      expect(at(0,1450)).toBeGreaterThan(65*s);
    });
  it('mixes gentle, walkable beaches with rocky headlands',()=>{
    const world=new WorldGenerator({seed:'island-z',islandSizeMeters:30720});
    let beaches=0,cliffs=0;
    for(let i=0;i<64;i++){
      const c=Math.cos(Math.PI*i/32),s=Math.sin(Math.PI*i/32);
      let lo=0,hi=15360;
      for(let k=0;k<28;k++){
        const d=(lo+hi)*.5;
        if(world.coastDistance(c*d,s*d)>0)lo=d;else hi=d;
      }
      const foot=world.sample(c*(lo-8),s*(lo-8));
      if(foot.normal[1]>Math.cos(15*Math.PI/180)&&foot.weights[0]>.4)beaches++;
      for(let inland=10;inland<60;inland+=5){
        if(world.sample(c*(lo-inland),s*(lo-inland)).normal[1]<.84){cliffs++;break;}
      }
    }
    expect(beaches).toBeGreaterThan(28);expect(cliffs).toBeGreaterThan(1);
  });
});

it('keeps the approach clear on both sides of streaming edges',()=>{
  const w=new WorldGenerator({seed:'island-z',islandSizeMeters:4096});
  const [x,z]=w.landing(),c=w.relief!;
  expect(c.trailDistance(x,z)).toBeCloseTo(0);
  const props=w.props(x-22,z-88,128);
  const shrubs=props.filter(p=>p.kind==='bush');
  const herbs=props.filter(p=>p.kind==='grass');
  expect(herbs.length).toBeGreaterThan(500);
  expect(shrubs.length).toBeGreaterThan(1);
  expect(herbs.every(p=>c.trailDistance(p.x,p.z)>=1.04)).toBe(true);
  expect(shrubs.every(p=>c.trailDistance(p.x,p.z)>=1.95)).toBe(true);
});
