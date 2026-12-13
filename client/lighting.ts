import {worldPoint} from '../shared/destruction';
import {objectRegistry} from '../shared/object-registry';
import type {BuildSolid} from '../shared/build-scene';
import type {DaylightLighting} from '../shared/daylight';
export const MAX_POINT_LIGHTS=24,MAX_LIGHT_WALLS=16,LIGHTING_FLOATS=36+MAX_POINT_LIGHTS*8+MAX_LIGHT_WALLS*16+8+16;
const fade=(distance:number)=>{const t=Math.max(0,Math.min(1,(distance-96)/32));return 1-t*t*(3-2*t);};
/** Fixed-size, camera-relative data. The registry owns light parameters; object
 * persistence and model geometry do not depend on the GPU light budget. */
export function packLighting(values:Float32Array,sky:DaylightLighting,camera:ArrayLike<number>,solids:BuildSolid[],budget:number,time:number) {
  values.fill(0);
  values.set(sky.sun,0);values[3]=sky.sunPower;values.set(sky.sunColor,4);values[7]=sky.sunPower>sky.moonPower?1:0;
  values.set(sky.moon,8);values[11]=sky.moonPower;values.set(sky.moonColor,12);values[15]=0;
  values.set(sky.ambientSky,16);values[19]=sky.daylight;values.set(sky.ambientGround,20);values[23]=sky.twilight;
  values.set(sky.zenith,24);values[27]=sky.stars;values.set(sky.horizon,28);values[31]=sky.exposure;
  const distance=(s:BuildSolid)=>{const p=s.record?.pose?.position??[s.prop.x,s.prop.y,s.prop.z];return Math.hypot(p[0]-camera[0],p[1]-camera[1],p[2]-camera[2]);};
  // Cache each score once. The prior comparator recomputed a 3D hypot many
  // times for the same candidate during sort.
  const lights:{solid:BuildSolid;distance:number;definition:ReturnType<typeof objectRegistry.get>}[]=[];
  for(const solid of solids) {
    const definition=objectRegistry.get(solid.prop.kind);
    if(!definition?.light||solid.prop.kind==='lantern'&&!solid.prop.variant)continue;
    const d=distance(solid);
    if(d<128)lights.push({solid,distance:d,definition});
  }
  lights.sort((a,b)=>a.distance-b.distance);
  lights.length=Math.min(lights.length,Math.max(0,Math.min(budget,MAX_POINT_LIGHTS)));
  for(let i=0;i<lights.length;i++) {
    const solid=lights[i].solid,p=solid.prop,l=lights[i].definition!.light!,phase=p.x*.71+p.z*.37;
    const offset=l.offset??[0,0,0],c=Math.cos(p.rotation),s=Math.sin(p.rotation);
    const flicker=1+.055*Math.sin(time*9+phase)+.035*Math.sin(time*15.7+phase*1.3),at=36+i*8;
    const record=solid.record,point=record?.pose?worldPoint(record,[offset[0],l.height+offset[1],offset[2]]):[p.x+(offset[0]*c+offset[2]*s)*p.scale,p.y+(l.height+offset[1])*p.scale,p.z+(-offset[0]*s+offset[2]*c)*p.scale];values.set([point[0]-camera[0],point[1]-camera[1],point[2]-camera[2],l.radius*p.scale],at);
    // Keep warm pools of light at dusk while letting daylight dominate
    // individual shingle and board bevels in a sunlit room.
    const exposure=.49-.395*sky.daylight*(1-.65*sky.twilight);
    values.set(l.color,at+4);values[at+7]=l.power*exposure*flicker*fade(lights[i].distance);
  }
  // The closest 16 colliders used to be the planks of a single deck.
  // Reserve the budget for broad partitions near a light. Cull by the
  // sphere of each light once and pass a 24-bit membership mask to WGSL.
  const walls:{collider:BuildSolid['colliders'][number];score:number;mask:number}[]=[];
  if(lights.length)for(const solid of solids) {
    const d=objectRegistry.get(solid.prop.kind);
    if(d?.light)continue;
    for(const collider of solid.colliders) {
      const wall=collider.wall;if(!wall)continue;
      const {x,z,top,bottom,floorPlane:f}=collider;
      const w=f?.halfWidth??wall.halfWidth,h=f?f.thickness*.5:(top-bottom)*.5,l=f?.halfDepth??wall.halfDepth;
      const area=Math.max(w*h,l*h,w*l);
      if(area<.032)continue;
      let mask=0,nearest=Infinity;
      const radius=Math.sqrt(w*w+h*h+l*l);
      const cx=x-camera[0],cy=(bottom+top)*.5-camera[1],cz=z-camera[2];
      for(let i=0;i<lights.length;i++){
        const at=36+i*8,reach=values[at+3]+radius;
        const dx=cx-values[at],dy=cy-values[at+1],dz=cz-values[at+2],dist=dx*dx+dy*dy+dz*dz;
        if(dist>reach*reach)continue;
        nearest=Math.min(nearest,dist);mask|=1<<i;
      }
      if(!mask)continue;
      const priority=d?.wall?3:d?.family==='attachment'?2:1;
      const score=priority*area/(.8+nearest*.55+(cx*cx+cy*cy+cz*cz)*.065);
      walls.push({collider,score,mask});
    }
  }
  walls.sort((a,b)=>b.score-a.score);walls.length=Math.min(walls.length,MAX_LIGHT_WALLS);
  for(let i=0;i<walls.length;i++) {
    const {collider:c,mask}=walls[i],w=c.wall!,f=c.floorPlane,at=36+MAX_POINT_LIGHTS*8+i*8;
    values.set([c.x-camera[0],(c.bottom+c.top)/2-camera[1],c.z-camera[2],w.yaw],at);
    values.set([f?.halfWidth??w.halfWidth,f?f.thickness*.5:(c.top-c.bottom)/2,f?.halfDepth??w.halfDepth,mask],at+4);
    // Pre-rotate once per object. A local-light ray never pays for a sine
    // and cosine per obstacle per pixel, even on pitched roofs.
    const basis=at+MAX_LIGHT_WALLS*8;
    values.set(f?.xAxis??[Math.cos(w.yaw),0,-Math.sin(w.yaw)],basis);
    values.set(f?.normal??[0,1,0],basis+4);
  }
  values[32]=lights.length;values[33]=walls.length;return lights.length;
}
