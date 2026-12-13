import {frustumPlanes} from './culling';

// A vertical orthographic column around the observer. Use the same rasterized
// holes, moving shutters, roofs and overhanging meshes as the close shadows.
export const COVER_SIZE=512,COVER_RADIUS=32,COVER_HEIGHT=160;
export function skyColumn(camera:ArrayLike<number>){
  const center=[Math.round(camera[0]/8)*8,Math.round(camera[1]/24)*24,Math.round(camera[2]/8)*8];
  // Subtract before upload to keep centimetre precision on very large islands.
  const [x,y,z]=center.map((value,i)=>camera[i]-value);
  const r=COVER_RADIUS,h=COVER_HEIGHT;
  const matrix=new Float32Array([1/r,0,0,0, 0,0,-1/h,0, 0,-1/r,0,0, x/r,-z/r,.5-y/h,1]);
  return {key:center.join(','),relative:[x,y,z,r],matrix,planes:frustumPlanes(matrix)};
}

export const coverFunctions=/* wgsl */`
@group(0) @binding(6) var shelterMap:texture_depth_2d;
fn openSky(position:vec3f,n:vec3f)->f32{
  if(lighting.shelter.w<=0.0){return 1.0;}
  let local=position+lighting.shelter.xyz;
  let border=max(abs(local.x),abs(local.z))/lighting.shelter.w;
  if(border>=.99||abs(local.y)>76.0){return 1.0;}
  let uv=(local.xz+n.xz*.08)*(.5/lighting.shelter.w)+.5;
  let depth=.5-(local.y+.19)/${COVER_HEIGHT}.0;
  let exposure=textureSampleCompareLevel(shelterMap,shadowSampler,uv,depth);
  var visibility=exposure;
  if(frame.settings.x>1.5){
    // Wider samples soften the boundary from an overhang into open sun.
    let d=.24/lighting.shelter.w;
    let above=depth-.0038;
    visibility=exposure*.36+.16*(
      textureSampleCompareLevel(shelterMap,shadowSampler,uv+vec2f( d,0),above)+
      textureSampleCompareLevel(shelterMap,shadowSampler,uv+vec2f(-d,0),above)+
      textureSampleCompareLevel(shelterMap,shadowSampler,uv+vec2f(0, d),above)+
      textureSampleCompareLevel(shelterMap,shadowSampler,uv+vec2f(0,-d),above));
  }
  return mix(visibility,1.0,smoothstep(.64,.99,border));
}
`;
