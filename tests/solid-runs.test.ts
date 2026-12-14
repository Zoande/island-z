import {describe,it,expect} from 'vitest';
import {solidSource,emptyVolume,SparseVolume,VOXEL_SIZE,type SolidSource,type VolumeState} from '../shared/volume';
import {solidComponents} from '../shared/solid-components';
import type {Point3} from '../shared/rocks';

// A deliberately slow flood is a useful independent oracle for this small
// fixture. Compare every component's occupied positions, not just its volume.
function flood(source:SolidSource,state:VolumeState){
  const v=new SparseVolume(source,state,true),cells=new Set<string>(),groups:string[]=[];
  const lo=source.bounds[0].map(n=>Math.floor(n/VOXEL_SIZE)),hi=source.bounds[1].map(n=>Math.ceil(n/VOXEL_SIZE));
  for(let z=lo[2];z<=hi[2];z++)for(let y=lo[1];y<=hi[1];y++)for(let x=lo[0];x<=hi[0];x++){
    if(v.sample(x,y,z)<-.001)cells.add([x,y,z].join(':'));
  }
  while(cells.size){
    const first=cells.values().next().value!,queue=[first];cells.delete(first);
    for(let i=0;i<queue.length;i++)for(let axis=0;axis<3;axis++)for(const d of [1,-1]){
      const p=queue[i].split(':').map(Number);p[axis]+=d;
      const key=p.join(':');if(cells.delete(key))queue.push(key);
    }
    groups.push(queue.sort().join('|'));
  }
  return groups.sort();
}

function check(source:SolidSource,state:VolumeState){
  const groups=solidComponents(source,state).map(c=>{
    const list:string[]=[];
    for(const [key,words] of Object.entries(c.mask)){
      const [x,y,z]=key.split(':').map(n=>+n*8);
      for(let i=0;i<512;i++)if(words[i>>>5]&(1<<(i&31)))list.push([x+(i&7),y+((i>>3)&7),z+(i>>6)].join(':'));
    }
    expect(list.length).toBe(c.count);
    expect(c.points.some(p=>p[1]===c.bounds[0][1])).toBe(true);
    return list.sort().join('|');
  });
  expect(groups.sort()).toEqual(flood(source,state));
}

describe('solid runs',()=>{
  const material='wall-wood';
  it('preserves holes, forks, negative coordinates, masks and angled clips',()=>{
    const source=solidSource([
      {type:'capsule',a:[-.23,-.27,.1],b:[.15,.42,-.22],r0:.16,r1:.071,material},
      {type:'capsule',a:[.06,.245,-.145],b:[-.23,.36,.25],r0:.12,r1:.07,material},
      {type:'box',center:[-.15,-.12,.07],half:[.16,.09,.19],material},
      {type:'cylinder',a:[-.205,.15,.23],b:[-.18,.35,.21],r0:.045,r1:.054,material},
    ]);
    const v=new SparseVolume(source);
    check(source,v.state);
    v.edit({center:[0,.06,0],axis:[0,1,0],depth:0,radius:0,box:[.33,.012,.33],seed:1});
    check(source,v.state);
    for(const c of solidComponents(source,v.state))check(source,{...v.state,mask:c.mask});
    for(const normal of [[-.8,.6,0],[0,-1,0],[.5,.5,.707]] as Point3[])check(source,{...v.state,clips:[{normal,offset:.06}]});
  });
  it('intersects rock half spaces and never connects diagonal-only neighbours',()=>{
    const source=solidSource([{type:'planes',material:'rock',bounds:[[-.2,-.25,-.25],[.2,.25,.25]],planes:[
      [1,0,0,.2],[-1,0,0,.2],[0,1,0,.25],[0,-1,0,.25],[0,0,1,.21],[0,0,-1,.21],[.6,-.8,0,.08],
    ]}]);
    check(source,emptyVolume());
    const diagonal=solidSource([[0,0,0],[.025,0,.025],[.025,.025,0]].map(p=>({type:'box',material,center:p as Point3,half:[.01,.01,.01]})));
    expect(solidComponents(diagonal,emptyVolume())).toHaveLength(3);
  });
});

it('matches centred collision cells through freshly cut and masked material',async()=>{
  const {collisionBoxes}=await import('../shared/volume-collision');
  const source=solidSource([
    {type:'box',center:[-.21,.4,-.23],half:[.32,.4,.06],material:'wall-wood'},
    {type:'cylinder',a:[-.49,.4,-.18],b:[.16,.5,.08],r0:.08,r1:.04,material:'oak-bark'}
  ]);
  const v=new SparseVolume(source),step=.05;
  v.edit({center:[-.2,.4,0],axis:[0,0,-1],radius:.12,depth:.4,seed:1});
  for(const state of [v.state,{...v.state,mask:solidComponents(source,v.state)[0].mask}]){
    const sample=new SparseVolume(source,state),result=collisionBoxes(source,state);
    const bad:Point3[]=[];
    for(let i=-13;i<6;i++)for(let j=-1;j<17;j++)for(let k=-8;k<4;k++){
      const p:Point3=[(i+.5)*step,(j+.5)*step,(k+.5)*step];
      const covered=result.some(b=>p.every((a,d)=>Math.abs(a-b.center[d])<b.half[d]));
      if(covered!==(sample.sample(2*i+1,2*j+1,2*k+1)<0))bad.push(p);
    }
    expect(bad).toEqual([]);
  }
});
