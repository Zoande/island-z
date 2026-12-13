import type {BuildObject} from './object-registry';
import type {BuildScene} from './build-scene';
import type {Point3} from './rocks';
import {SparseVolume} from './volume';

// Session-only seat. Position is the centre of the pelvis, not a respawn
// point. The simulation keeps a safe standing position for the return.
export type RestPose={kind:'sit'|'lie';position:Point3;yaw:number};
export type Seat={objectId:string;spot:number;pose:RestPose;feet:Point3;revision:number};
export const isSeat=(id:string)=>id==='bed'||id==='bench'||id==='chair';

/** Small chips and missing trim are cosmetic. Losing a load-bearing section
 * of the selected cushion, stretcher or worktop disables that surface. */
export function usableSurface(scene:BuildScene,o:BuildObject,spot=0){
  const record=scene.edits.get(o.id);
  if(!record)return true;
  if(record.removed||record.fall||record.pose)return false;
  const volume=new SparseVolume(record.source,record.volume,true);
  const bench=o.definitionId==='bench',bed=o.definitionId==='bed',desk=o.definitionId==='crafting-desk';
  const w=bed?.304:desk?.516:bench?.205:.157,d=bed?.62:desk?.272:.142;
  const y=bed?.544:desk?.921:bench?.459:.45;
  let solid=0;
  for(const x of [-w,0,w])for(const z of [-d,0,d]){
    if(volume.distance([x+spot*.389,y,z])<.001)solid++;
  }
  return solid>=6;
}

export function seatPose(o:BuildObject,spot=0):RestPose{
  const c=Math.cos(o.rotation),s=Math.sin(o.rotation),[x,y,z]=o.position;
  const bed=o.definitionId==='bed',bench=o.definitionId==='bench';
  const dx=spot*.389,dz=bed?.129:bench?0:.069;
  return {kind:bed?'lie':'sit',position:[x+c*dx+s*dz,y+(bed?.888:bench?.64:.655),z-s*dx+c*dz],yaw:Math.PI-o.rotation};
}

export function restEye(pose:RestPose):Point3 {
  const {position:[x,y,z],yaw,kind}=pose;
  const back=kind==='lie'?.825:.016;
  return [x-back*Math.sin(yaw),y+(kind==='lie'?.256:.883),z+back*Math.cos(yaw)];
}
export function reserveSeat(scene:BuildScene,feet:Point3,eye:Point3,direction:Point3,objectId:string,
    occupied:(spot:number)=>boolean):Seat{
  if(typeof objectId!=='string'||objectId.length>100||!Array.isArray(direction)||direction.length!==3||
     !direction.every(Number.isFinite)||Math.abs(Math.hypot(...direction)-1)>.01)throw Error('Aim at a seat');
  const hit=scene.raycast(eye,direction,3),o=hit?.solid?.object;
  if(!hit||!o||o.id!==objectId||!isSeat(o.definitionId))throw Error('Aim at a chair, bench or bed within 3 m');
  const [x,y,z]=o.position;
  if(Math.abs(y-feet[1])>.63||o.normal[1]<.93)throw Error('Use a seat on level ground beside you');
  const u=(hit.point[0]-x)*Math.cos(o.rotation)-(hit.point[2]-z)*Math.sin(o.rotation);
  const spot=o.definitionId==='bench'?(u<0?-1:1):0;
  if(occupied(spot))throw Error(spot?'That end of the bench is in use':'Someone is resting here');
  if(!usableSurface(scene,o,spot))throw Error('Repair the seat first');
  const pose=seatPose(o,spot);
  const target=restEye(pose),delta=target.map((n,i)=>n-eye[i]) as Point3;
  const distance=Math.hypot(...delta);
  if(distance>.08&&scene.raycast(eye,delta.map(n=>n/distance) as Point3,distance-.04))
    throw Error('The seat is obstructed');
  if(scene.raycast(target,[0,1,0],.2))throw Error('There is too little headroom');
  return {objectId,spot,pose,feet,revision:scene.revision};
}

export function stillSupported(scene:BuildScene,seat:Seat){
  if(seat.revision===scene.revision)return true;
  const o=scene.placed.get(seat.objectId)?.object;
  if(!o||!usableSurface(scene,o,seat.spot))return false;
  const {position,yaw}=seatPose(o,seat.spot);
  if(yaw!==seat.pose.yaw||position.some((v,i)=>Math.abs(v-seat.pose.position[i])>.001))return false;
  seat.revision=scene.revision;
  return true;
}
