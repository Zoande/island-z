import {destructionRule,isTree,recordFor,worldPoint,type SolidRecord} from '../shared/destruction';
import type {BuildScene,BuildSolid} from '../shared/build-scene';
import type {Point3} from '../shared/rocks';

type Bounds=[Point3,Point3];
const extent=(p:Point3,r:number):Bounds=>[[p[0]-r,p[1]-r,p[2]-r],[p[0]+r,p[1]+r,p[2]+r]];

export function recordBounds(r:SolidRecord):Bounds{
  const b=r.fragmentBounds??r.source.bounds;
  const lo:Point3=[Infinity,Infinity,Infinity],hi:Point3=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<8;i++){
    const p=worldPoint(r,[b[i&1?1:0][0],b[i&2?1:0][1],b[i&4?1:0][2]]);
    for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],p[k]);hi[k]=Math.max(hi[k],p[k]);}
  }
  return [lo,hi];
}

function overlaps([a,b]:Bounds,[c,d]:Bounds){
  for(let i=0;i<3;i++)if(b[i]<c[i]-.07||d[i]<a[i]-.07)return false;
  return true;
}

function near(s:BuildSolid,[a,b]:Bounds){
  const c=s.collider,p=s.prop;
  const radius=c.radius*(isTree(p)?3:1)+.15;
  return !s.record?.removed&&!s.record?.fall&&!!destructionRule(p)&&
    p.x>=a[0]-radius&&p.x<=b[0]+radius&&p.z>=a[2]-radius&&p.z<=b[2]+radius&&
    c.bottom<b[1]+.2&&c.top>a[1]-.2;
}

/** Cheap preflight on the same cached scenery already used by the aim ray.
 * Only journal a support job if the edit can actually reach an object. */
export function hasFooting(scene:BuildScene,p:Point3){
  const area=extent(p,1.15);
  return scene.placed.query(p[0],p[2],1.2).some(s=>near(s,area))||
    scene.naturalAt(p[0],p[2],1.2).some(s=>near(s,area));
}

/** Follow actual adjacent build bounds through a structure. Natural roots and
 * rocks are local anchors and never propagate support through the forest. */
export async function supportNeighborhood(scene:BuildScene,changed:SolidRecord[],hydrate:(x:number,z:number)=>Promise<void>){
  const records=new Map<string,SolidRecord>(),bounds=new Map<string,Bounds>();
  const frontier:Bounds[]=[],seen=new Set<string>();
  const add=(r:SolidRecord,follow:boolean)=>{
    if(records.has(r.id))return;
    records.set(r.id,r);
    const b=recordBounds(r);
    bounds.set(r.id,b);
    if(follow)frontier.push(b);
  };
  const ground=changed[0]?.prop.kind==='terrain';
  for(const r of changed){
    if(r.prop.kind==='terrain'){
      // Recovered work may reference any corner of a multi-cell stamp.
      frontier.push(extent([r.prop.x+.5,r.prop.y+.5,r.prop.z+.5],1.8));
    }else{
      add(r,true);
      // A full removal can leave orphaned floor grades behind. Include
      // nearby placed floors, without scanning distant scenery for each hit.
      if(r.removed)for(const s of scene.placed.query(r.prop.x,r.prop.z,10)){
        if(!s.prop.kind.startsWith('floor-')||Math.hypot(s.prop.x-r.prop.x,s.prop.z-r.prop.z)>10)continue;
        add(scene.edits.get(s.id)??recordFor(s.id,s.prop,scene.rocks,s.object),true);
      }
    }
  }
  const sources=new Map<string,SolidRecord>();
  const visit=(s:BuildSolid,area:Bounds,follow:boolean)=>{
    if(records.has(s.id)||!near(s,area))return;
    let r=sources.get(s.id);
    if(!r){
      r=scene.edits.get(s.id)??recordFor(s.id,s.prop,scene.rocks,s.object);
      sources.set(s.id,r);bounds.set(s.id,recordBounds(r));
    }
    if(!r.removed&&!r.fall&&overlaps(area,bounds.get(s.id)!))add(r,follow);
  };
  for(let i=0;i<frontier.length;i++){
    const [a,b]=frontier[i],x=(a[0]+b[0])*.5,z=(a[2]+b[2])*.5;
    const radius=Math.hypot(b[0]-a[0],b[2]-a[2])*.5+.2;
    const key=Math.floor(x/512)+':'+Math.floor(z/512);
    if(!seen.has(key)){seen.add(key);await hydrate(x,z);}
    for(const s of scene.placed.query(x,z,radius))visit(s,[a,b],true);
    if(ground||i>0||!isTree(changed[0].prop)){
      for(const s of scene.naturalAt(x,z,radius))visit(s,[a,b],false);
    }
    if(i%24===23)await new Promise<void>(resolve=>setImmediate(resolve));
  }
  return records;
}
