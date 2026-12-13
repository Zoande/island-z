import {windfalls} from './windfall';
import {inclinePoint} from './inclined-box';
import type {Point3} from './rocks';
import type {Prop} from './world';
import {objectRegistry,type ObjectBox} from './object-registry';
import type {CharacterCollider} from './character';
import {orientation,rotate} from './placement';
/** Actual opening dimensions are shared by geometry, ray casts and collision. */
export const OPENINGS={door:{width:1.16,bottom:0,height:2.32},window:{width:1.3,bottom:1.05,height:1.05}};
export function objectBoxes(prop:Prop):readonly ObjectBox[]|undefined {
  if(prop.kind==='windfall')return windfalls[prop.variant].body;
  const definition=objectRegistry.get(prop.kind);if(!definition)return;
  const w=definition.wall;
  if(w) {
    if(!prop.aperture)return [{center:[0,w.height/2,0],size:[w.width,w.height,w.depth]}];
    const o=OPENINGS[prop.aperture],side=(w.width-o.width)/2,boxes:ObjectBox[]=[
      {center:[-(o.width+side)/2,w.height/2,0],size:[side,w.height,w.depth]},
      {center:[(o.width+side)/2,w.height/2,0],size:[side,w.height,w.depth]},
      {center:[0,(w.height+o.bottom+o.height)/2,0],size:[o.width,w.height-o.bottom-o.height,w.depth]},
    ];
    if(o.bottom>0)boxes.push({center:[0,o.bottom/2,0],size:[o.width,o.bottom,w.depth]});return boxes;
  }
  if(definition.openBoxes&&prop.variant===1)return definition.openBoxes;
  if(definition.boxes)return definition.boxes;
  const slab=definition.slab;if(slab)return [{center:[0,slab.height/2,0],size:[slab.width,slab.height,slab.depth]}];
}
export function boxColliders(prop:Prop):CharacterCollider[]|undefined {
  const definition=objectRegistry.get(prop.kind),boxes=objectBoxes(prop);
  if(!boxes)return;
  const q=orientation(prop.normal??[0,1,0],prop.rotation);
  const colliders=boxes.map<CharacterCollider>(({center,size,incline})=>{
    const [x,y,z]=rotate(center.map(v=>v*prop.scale)as Point3,q);
    const [w,h,d]=size.map(v=>v*prop.scale*.5);
    if(prop.kind!=='windfall'&&!incline&&!(definition?.family==='floor'&&!definition.boxes)){
      return {kind:'wall',x:prop.x+x,z:prop.z+z,bottom:prop.y+y-h,top:prop.y+y+h,
        radius:Math.hypot(w,d),wall:{halfWidth:w,halfDepth:d,yaw:prop.rotation}};
    }
    const axis=(v:Point3)=>rotate(inclinePoint(v,incline),q);
    const normal=axis([0,1,0]),xAxis=axis([1,0,0]),zAxis=axis([0,0,1]);
    const point:Point3=[prop.x+x+h*normal[0],prop.y+y+h*normal[1],prop.z+z+h*normal[2]];
    const yaw=Math.atan2(-xAxis[2],xAxis[0]),c=Math.cos(yaw),s=Math.sin(yaw);
    const extent=(a:number,b:number,k:number)=>{
      const projection=(v:Point3)=>Math.abs(a*v[0]+b*v[2]+k*v[1]);
      return projection(xAxis)*w+projection(zAxis)*d+projection(normal)*h;
    };
    const halfWidth=extent(c,-s,0),halfDepth=extent(s,c,0),vertical=extent(0,0,1);
    return {kind:'wall',x:prop.x+x,z:prop.z+z,bottom:prop.y+y-vertical,top:prop.y+y+vertical,
      radius:Math.hypot(halfWidth,halfDepth),wall:{halfWidth,halfDepth,yaw},
      floorPlane:{normal,point,xAxis,zAxis,halfWidth:w,halfDepth:d,thickness:h*2}};
  });
  if(definition?.frame==='ladder'&&colliders.length){
    colliders[0].ladder={x:prop.x,z:prop.z,yaw:prop.rotation,top:prop.y,bottom:prop.y-2.7};
  }
  return colliders;
}
