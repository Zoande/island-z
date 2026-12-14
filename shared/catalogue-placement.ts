import {deckClearance,postDepth,flightDimensions} from './framing';
import type {BuildScene,BuildSolid} from './build-scene';
import {buildProp,canToggle,objectDefinition,BUILD_REACH,SNAP_DISTANCE,type BuildRequest,type BuildObject,type SnapSocket} from './object-registry';
import {OPENINGS} from './build-parts';
import {CHARACTER} from './character';
import {intersects,type ConvexShape} from './convex';
import type {Point3} from './rocks';
import type {Placement} from './build-placement';
import {orientation,rotate,floorTiltNormal} from './placement';
import {FLOOR_MAX_GRADE_DEPTH,floorPlaneHeight,floorFootprintContains} from './build-terrain';
const pairHit=(a:BuildSolid,b:BuildSolid)=>a.shapes.some(x=>b.shapes.some(y=>intersects(x,y)));
function headerHeight(o:BuildObject){
  const d=objectDefinition(o.definitionId);
  return d.wall?.height??(d.frame==='portal'?2.5:undefined);
}
function wallEnd(o:BuildObject):boolean {
  const d=objectDefinition(o.definitionId);
  return !!d.wall||d.frame==='rail'||d.frame==='portal';
}
/** Perpendicular neighbours can share one corner post. Requiring coincident
 * ends prevents crossing a fence anywhere along the middle of a wall. */
function sharedCorner(a:BuildObject,b:BuildObject){
  if(!wallEnd(a)||!wallEnd(b)||Math.abs(a.position[1]-b.position[1])>.015||
    Math.abs(Math.cos(a.rotation-b.rotation))>.0001)return false;
  const end=(o:BuildObject,s:number)=>[o.position[0]+1.5*s*Math.cos(o.rotation),o.position[2]-1.5*s*Math.sin(o.rotation)];
  for(const s of [-1,1])for(const t of [-1,1]){
    const x=end(a,s),y=end(b,t);
    if(Math.hypot(x[0]-y[0],x[1]-y[1])<.015)return true;
  }
  return false;
}
function gableSeam(a:BuildObject,b:BuildObject){
  const roof=a.definitionId==='roof-cedar'?a:b,gable=a===roof?b:a;
  if(roof.definitionId!=='roof-cedar'||gable.definitionId!=='gable-vent')return false;
  const dx=gable.position[0]-roof.position[0],dz=gable.position[2]-roof.position[2];
  const c=Math.cos(roof.rotation),s=Math.sin(roof.rotation);
  return Math.abs(Math.cos(roof.rotation-gable.rotation))<.001&&
    Math.abs(gable.position[1]-roof.position[1])<.01&&Math.abs(dx*s+dz*c)<.01&&
    Math.abs(Math.abs(dx*c-dz*s)-1.5)<.01;
}
export function finishPlacement(scene:BuildScene,r:BuildRequest,object:BuildObject,anchor?:BuildSolid):Placement {
  const fail=(code:string,reason:string):Placement=>({object,valid:false,code,reason}),candidate=scene.solid(buildProp(object),object.id,object);
  if(Math.hypot(object.position[0]-r.eye[0],object.position[1]-r.eye[1],object.position[2]-r.eye[2])>BUILD_REACH+.65)return fail('reach','Placement is beyond your reach');
  if(!r.standing||Math.abs(r.feet[1]-scene.standingHeight(r.feet[0],r.feet[2],r.feet[1]))>.5)return fail('standing','Stand on solid ground to build');
  const player:ConvexShape={kind:'cylinder',center:[r.feet[0],r.feet[1]+CHARACTER.height/2,r.feet[2]],radius:CHARACTER.radius+.05,halfHeight:CHARACTER.height/2};
  if(candidate.shapes.some(s=>intersects(s,player)))return fail('player','Leave room for yourself');
  for(const s of scene.nearby(candidate.prop.x,candidate.prop.z,candidate.collider.radius+.2)){
    if(s.id===object.id||s.id===anchor?.id||s.object&&(sharedCorner(object,s.object)||gableSeam(object,s.object)))continue;
    if(pairHit(candidate,s))return fail('overlap',`Overlaps ${s.object?'another build':s.collider.kind==='bush'?'a bush':s.collider.kind==='tree'?'a tree':'a rock'}`);
  }
  if(r.expected){const e=r.expected,d=Math.atan2(Math.sin(e.rotation-object.rotation),Math.cos(e.rotation-object.rotation));if(Math.hypot(...object.position.map((n,i)=>n-e.position[i]))>.035||Math.abs(d)>.001||e.normal&&Math.hypot(...object.normal.map((n,i)=>n-e.normal![i]))>.001||JSON.stringify(e.support)!==JSON.stringify(object.support))return fail('changed','The placement changed; aim again');}
  return {object,valid:true,code:'ok',reason:object.support.kind==='terrain'?'Ready to place':object.support.kind==='wall'&&object.support.socket==='opening'?'Creates an opening in this wall':'Attached · aligned to support'};
}
export function cataloguePlacement(scene:BuildScene,r:BuildRequest):Placement|null {
  const d=objectDefinition(r.definitionId),hit=scene.raycast(r.eye,r.direction),p=hit?.point??r.eye;
  const floorHit=hit?.solid?.object&&objectDefinition(hit.solid.object.definitionId).family==='floor';
  if(!['frame','floor','roof','furniture','attachment'].includes(d.family)&&!(d.family==='fixture'&&floorHit)&&!(d.wall&&floorHit))return null;
  const object:BuildObject={id:r.requestId,definitionId:r.definitionId,variant:r.variant,position:[p[0],scene.groundSurface(p[0],p[2],p[1]).height,p[2]],rotation:r.rotation%(Math.PI*2),normal:[0,1,0],support:{kind:'terrain'}};
  const fail=(code:string,reason:string):Placement=>({object,valid:false,code,reason});if(!hit)return fail('reach','Look at a surface within 10 meters');
  let anchor:BuildSolid|undefined;
  if(d.id==='lantern')object.state={open:true};
  if(d.id==='lantern'&&hit.solid?.object&&['table','crafting-desk','shelves','bench'].includes(hit.solid.object.definitionId)){
    anchor=hit.solid;
    const support=anchor.colliders.find(c=>Math.abs(p[1]-c.top)<.012&&c.wall&&c.wall.halfWidth>.4);
    if(!support)return fail('support','Aim at a worktop or shelf');
    // Require a continuous footprint, even across seams or a partial cut.
    const bottom=support.top;
    for(const [dx,dz] of [[0,0],[.124,0],[-.124,0],[0,.124],[0,-.124]]){
      const below=scene.raycast([p[0]+dx,bottom+.025,p[2]+dz],[0,-1,0],.04);
      if(below?.solid?.id!==anchor.id)return fail('support','Keep the lamp base on solid wood');
    }
    object.support={kind:'furniture',id:anchor.id,socket:'top'};
    object.position=[p[0],bottom,p[2]];
    anchor=undefined; // Test the whole lamp against the shelf above.
  }else if(d.attachment){
    anchor=hit.solid;if(anchor?.object&&objectDefinition(anchor.object.definitionId).attachment&&anchor.object.support.kind==='wall')anchor=scene.placed.get(anchor.object.support.id);
    if(!anchor?.object||!objectDefinition(anchor.object.definitionId).wall)return fail('support','Aim at a placed wall');
    const parent=anchor.object,w=objectDefinition(parent.definitionId).wall!,c=Math.cos(parent.rotation),s=Math.sin(parent.rotation);
    object.rotation=parent.rotation;object.support={kind:'wall',id:parent.id,socket:d.attachment==='mount'?'mount':'opening'};
    if(d.attachment==='mount'){
      const dx=p[0]-parent.position[0],dz=p[2]-parent.position[2],localX=Math.max(-w.width/2+.20,Math.min(w.width/2-.20,dx*c-dz*s));
      const side=(r.eye[0]-parent.position[0])*s+(r.eye[2]-parent.position[2])*c>=0?1:-1,z=side*(w.depth/2+.025);
      object.position=[parent.position[0]+localX*c+z*s,Math.max(parent.position[1]+.20,Math.min(parent.position[1]+w.height-.90,p[1]-.35)),parent.position[2]-localX*s+z*c];if(side<0)object.rotation+=Math.PI;
      // A mounting plate must land on wall material, rather than bridging a hole.
      if(anchor.prop.aperture){const o=OPENINGS[anchor.prop.aperture];if(Math.abs(localX)<o.width/2+.15&&object.position[1]<parent.position[1]+o.bottom+o.height&&object.position[1]+.84>parent.position[1]+o.bottom)return fail('support','Mount the torch beside the opening');}
    }else{
      if(scene.placed.query(parent.position[0],parent.position[2],3).some(s=>s.object?.support.kind==='wall'&&s.object.support.id===parent.id&&['door','window'].includes(objectDefinition(s.object.definitionId).attachment??'')))return fail('opening','This wall already has a door or window');if(anchor.prop.aperture&&anchor.prop.aperture!==d.attachment)return fail('opening','Use the matching attachment for this opening, or repair it first');
      const o=OPENINGS[d.attachment];object.position=[parent.position[0],parent.position[1]+o.bottom,parent.position[2]];if(canToggle(d))object.state={open:false};
      // Cutting is derived from the child object. Removing a rejected optimistic
      // attachment restores the solid wall without an extra network mutation.
      const cut={...anchor.prop,aperture:d.attachment};const frame=scene.solid(cut,anchor.id,parent),child=scene.solid(buildProp(object),object.id,object);
      if(pairHit(frame,child))return fail('opening','The opening does not fit this wall');
      if(scene.placed.query(parent.position[0],parent.position[2],3).some(solid=>solid.object?.support.kind==='wall'&&solid.object.support.id===parent.id&&solid.object.support.socket==='mount'&&Math.abs((solid.prop.x-parent.position[0])*c-(solid.prop.z-parent.position[2])*s)<o.width/2+.15&&solid.collider.top>object.position[1]&&solid.collider.bottom<object.position[1]+o.height))return fail('overlap','The opening would remove a torch support');
    }
  }else if(d.frame==='steps'||d.frame==='stairs'||d.frame==='ladder'){
    anchor=hit.solid;
    const parent=anchor?.object,pd=parent&&objectDefinition(parent.definitionId);
    if(!parent||!pd?.slab||pd.family==='roof'&&pd.frame||parent.normal[1]<.99999)
      return fail('support','Aim at the edge of a level upper floor');
    const [x,y,z]=parent.position,dx=p[0]-x,dz=p[2]-z,c=Math.cos(parent.rotation),s=Math.sin(parent.rotation);
    const u=dx*c-dz*s,v=dx*s+dz*c,front=Math.abs(v)>=Math.abs(u),sign=(front?v:u)>=0?1:-1;
    const socket=front?(sign>0?'front':'back'):(sign>0?'right':'left');
    object.rotation=parent.rotation+(front?(sign>0?0:Math.PI):sign*Math.PI/2);
    const outX=Math.sin(object.rotation),outZ=Math.cos(object.rotation),top=y+pd.slab.height;
    object.position=[x+outX*1.5,top,z+outZ*1.5];
    object.support={kind:pd.family as 'floor'|'roof',id:parent.id,socket};
    if(d.frame==='ladder'){
      const hatch=pd.frame==='hatch';
      if(hatch){
        // The rear jamb carries two short brackets below the sliding lid.
        object.rotation=parent.rotation;
        object.support.socket='opening';
      }
      const offset=hatch?-.477:1.591;
      object.position=[x+Math.sin(object.rotation)*offset,top,z+Math.cos(object.rotation)*offset];
      if(scene.groundSurface(object.position[0],object.position[2],top).height>top-2.37)
        return fail('ground','Leave a full storey below the ladder');
    }else{
      const {height,length,count}=flightDimensions(d.frame==='stairs');
      const ground=scene.standingHeight(x+(1.5+length)*outX,z+(1.5+length)*outZ,top-height);
      const first=top-height+height/count;
      if(ground>first+.13||first-ground>.28)return fail('support',d.frame==='stairs'?
        'Use a full storey between landings':'The bottom step must meet the ground');
    }
  }else if(d.frame==='gable'){
    anchor=hit.solid;
    const parent=anchor?.object,h=parent&&headerHeight(parent);
    if(!parent||!h)return fail('support','Fit the gable on an end wall or timber bay');
    object.rotation=parent.rotation;
    object.position=[parent.position[0],parent.position[1]+h,parent.position[2]];
    object.support={kind:'wall',id:parent.id,socket:'top'};
  }else if(d.slab){
    let best=SNAP_DISTANCE,side:SnapSocket|undefined;
    for(const solid of scene.placed.query(p[0],p[2],5)){
      const parent=solid.object!,pd=objectDefinition(parent.definitionId);if(pd.family!==d.family||d.family==='roof'&&pd.frame!==d.frame)continue;
      const a=pd.slab!,q=orientation(parent.normal,parent.rotation);
      for(const [socket,x,z]of [['left',-a.width/2,0],['right',a.width/2,0],['front',0,a.depth/2],['back',0,-a.depth/2]]as const){
        if(d.frame&&d.family==='roof'&&z!==0)continue;
        const off=rotate([x,0,z],q),edge:[number,number,number]=[parent.position[0]+off[0],parent.position[1]+off[1],parent.position[2]+off[2]],distance=Math.hypot(p[0]-edge[0],p[2]-edge[2]);
        if(distance<best&&Math.abs(p[1]-edge[1])<(d.frame&&d.family==='roof'?1.5:.65)){best=distance;anchor=solid;side=socket;}
      }
    }
    if(anchor&&side){const a=anchor.object!,ad=objectDefinition(a.definitionId).slab!,q=orientation(a.normal,a.rotation),x=side==='left'?-(ad.width+d.slab.width)/2:side==='right'?(ad.width+d.slab.width)/2:0,z=side==='front'?(ad.depth+d.slab.depth)/2:side==='back'?-(ad.depth+d.slab.depth)/2:0,off=rotate([x,0,z],q);object.rotation=a.rotation;object.normal=d.family==='floor'?floorTiltNormal(a.normal,r.direction,r.tilt??0):a.normal;object.position=[a.position[0]+off[0],a.position[1]+off[1],a.position[2]+off[2]];object.support={kind:d.family as 'floor'|'roof',id:a.id,socket:side};}
    else if(d.family==='roof'){
      anchor=hit.solid;
      if(anchor?.object&&objectDefinition(anchor.object.definitionId).attachment&&anchor.object.support.kind==='wall')anchor=scene.placed.get(anchor.object.support.id);
      if(!anchor?.object||!headerHeight(anchor.object))return fail('support','Aim at a wall, timber bay or roof edge');
      const parent=anchor.object,height=headerHeight(parent)!,c=Math.cos(parent.rotation),s=Math.sin(parent.rotation);
      let base=parent;for(let i=0;i<32&&base.support.kind==='wall'&&base.support.socket==='top';i++){const next=scene.placed.get(base.support.id)?.object;if(!next)break;base=next;}
      const floor=base.support.kind==='floor'?scene.placed.get(base.support.id)?.object:undefined;
      const reference=floor?.position??r.eye,projection=(reference[0]-parent.position[0])*s+(reference[2]-parent.position[2])*c;
      const defaultSide=(projection>=0?1:-1)*(floor?1:-1),side=defaultSide*(Math.abs(Math.round(r.rotation/(Math.PI/2)))%2?-1:1);
      const cross=d.frame==='ridge'&&Math.abs(Math.round(r.rotation/(Math.PI/2)))%4>=2;
      object.rotation=parent.rotation+(cross?Math.PI/2:d.frame==='shed'&&side>0?Math.PI:0);
      object.position=[parent.position[0]+s*1.5*side,parent.position[1]+height,parent.position[2]+c*1.5*side];object.support={kind:'wall',id:parent.id,socket:'top'};
    }else if(d.family==='floor'&&d.frame!=='deck'&&hit.solid?.object&&headerHeight(hit.solid.object)){
      anchor=hit.solid;const parent=anchor.object!,height=headerHeight(parent)!,c=Math.cos(parent.rotation),s=Math.sin(parent.rotation),projection=(r.eye[0]-parent.position[0])*s+(r.eye[2]-parent.position[2])*c,side=projection>=0?1:-1;
      object.rotation=parent.rotation;object.normal=floorTiltNormal([0,1,0],r.direction,r.tilt??0,parent.rotation);object.position=[parent.position[0]+s*1.5*side,parent.position[1]+height,parent.position[2]+c*1.5*side];object.support={kind:'wall',id:parent.id,socket:'top'};
    }else if(hit.solid)return fail('support','Floors need ground, a wall top, or a floor edge');
    if(d.frame==='hatch'){
      if(!anchor||object.normal[1]<.99999)return fail('support','Fit the hatch to a level upper floor or wall top');
      if(object.position[1]-scene.groundSurface(object.position[0],object.position[2],object.position[1]).height<.65)
        return fail('ground','Leave clearance underneath the hatch');
      object.state={open:false};
    }else if(d.frame==='deck'){
      if(anchor&&object.normal[1]<.99999)return fail('slope','Connect deck posts to a level floor');
      object.normal=[0,1,0];
      const heights=footprint(3,3,object).map(([x,,z])=>scene.groundSurface(x,z,object.position[1]).height);
      const high=Math.max(...heights);
      if(!anchor)object.position[1]=high+deckClearance;
      if(object.position[1]<high+.09)return fail('ground','Leave clearance below the deck beams');
      for(const signX of [-1,1])for(const signZ of [-1,1]){
        const off=rotate([1.338*signX,0,1.344*signZ],orientation(object.normal,object.rotation));
        const surface=scene.groundSurface(object.position[0]+off[0],object.position[2]+off[2],object.position[1]);
        if(object.position[1]-surface.height>postDepth-.02)return fail('support','All four posts must reach solid ground');
      }
    }else if(d.family==='floor'){
      const terrain=scene.groundSurface(object.position[0],object.position[2],object.position[1]);
      if(!anchor)object.normal=floorTiltNormal(terrain.normal,r.direction,r.tilt??0);
      if(object.normal[1]<.5)return fail('slope','The floor tilt is too steep');
      const q=orientation(object.normal,object.rotation),support:number[]=[];
      for(let ix=0;ix<=12;ix++)for(let iz=0;iz<=12;iz++){const localX=(ix/12-.5)*d.slab.width,localZ=(iz/12-.5)*d.slab.depth,off=rotate([localX,0,localZ],q),x=object.position[0]+off[0],z=object.position[2]+off[2],ground=scene.groundSurface(x,z,object.position[1]).height,offset=floorPlaneHeight([object.position[0],0,object.position[2]],object.normal,x,z);support.push(ground-offset);}
      if(!anchor)object.position[1]=Math.max(...support)-.10;
      const maxCut=anchor?0:Math.max(...support.map(required=>required-object.position[1]));
      if(maxCut>FLOOR_MAX_GRADE_DEPTH)return fail('ground',`This floor needs more than ${FLOOR_MAX_GRADE_DEPTH} m of excavation`);
      const samples=footprint(d.slab.width,d.slab.depth,object);
      if(!anchor&&samples.some(pt=>floorPlaneHeight(object.position,object.normal,pt[0],pt[2])-scene.groundSurface(pt[0],pt[2],object.position[1]).height>.48))return fail('support','The floor would leave too much unsupported ground');
    }
  }else if((d.wall||d.frame==='rail'||d.frame==='portal')&&floorHit){
    anchor=hit.solid!;const parent=anchor.object!,slab=objectDefinition(parent.definitionId).slab!,dx=p[0]-parent.position[0],dz=p[2]-parent.position[2],c=Math.cos(parent.rotation),s=Math.sin(parent.rotation),x=dx*c-dz*s,z=dx*s+dz*c;
    const alongX=Math.abs(z)>=Math.abs(x),side=(alongX?z:x)>=0?1:-1;
    object.rotation=parent.rotation+(alongX?0:Math.PI/2)+r.rotation;object.position=[parent.position[0]+(alongX?s:c)*1.5*side,parent.position[1]+slab.height,parent.position[2]+(alongX?c:-s)*1.5*side];object.support={kind:'floor',id:parent.id,socket:alongX?(side>0?'front':'back'):(side>0?'right':'left')};
  }else{
    if(hit.solid){anchor=hit.solid;const pd=anchor.object&&objectDefinition(anchor.object.definitionId);if(!pd||!pd.slab||pd.family==='roof'&&pd.frame||pd.frame==='hatch')return fail('support','Furniture needs ground or a floor');object.position[1]=anchor.collider.top;object.support={kind:pd.family as 'floor'|'roof',id:anchor.id,socket:'top'};}
    // Use the rotated base of the legs. A blanket radius enclosing a back
    // rest or a tabletop makes a narrow bed need a square clearing.
    const boxes=d.boxes?.filter(b=>b.center[1]-b.size[1]*.5<.06);
    const span=(axis:0|2)=>boxes?.length?2*Math.max(...boxes.map(b=>Math.abs(b.center[axis])+b.size[axis]*.5)):
      (d.fixture?.radius??.5)*2;
    const contacts=footprint(span(0),span(2),object);
    if(!anchor){
      const heights=contacts.map(q=>scene.groundSurface(q[0],q[2],object.position[1]).height);
      if(Math.max(...heights)-Math.min(...heights)>.24)return fail('ground','Furniture needs reasonably level ground');
      object.position[1]=Math.max(...heights)-.02;
    }else if(contacts.some(q=>!containsSlab(anchor!,q[0],q[2])))return fail('support','Keep the base of the object on the floor');
  }
  for(const q of footprint(d.slab?.width??d.wall?.width??.3,d.slab?.depth??d.wall?.depth??.3,object)){
    const water=scene.world.surfaceWater(q[0],q[2]);if(water&&object.position[1]<water.level+.05)return fail('water','Build above the water');
    if(d.family!=='floor'&&scene.groundSurface(q[0],q[2],object.position[1]).height>object.position[1]+.18)return fail('ground','The object would be buried too deeply');
  }
  return finishPlacement(scene,r,object,anchor);
}
function containsSlab(s:BuildSolid,x:number,z:number){const d=objectDefinition(s.object!.definitionId).slab!;return floorFootprintContains(s.object!.position,s.object!.normal,s.prop.rotation,d.width,d.depth,x,z);}
function footprint(w:number,d:number,o:BuildObject):Point3[]{const q=orientation(o.normal,o.rotation),result:Point3[]=[];for(let ix=0;ix<=4;ix++)for(let iz=0;iz<=4;iz++){const p=rotate([(ix/4-.5)*w,0,(iz/4-.5)*d],q);result.push([o.position[0]+p[0],o.position[1]+p[1],o.position[2]+p[2]]);}return result;}
