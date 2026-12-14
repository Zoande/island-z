import {COVER_HEIGHT} from './shelter';

// World-anchored columns with a descending streak and a short-lived impact.
// Each instance is reconstructed from cell, layer and shared island time.
// Streaks clip against terrain, holes, leaves and player-built roofs.
export const rainShader=/* wgsl */`
@group(0) @binding(6) var shelterMap:texture_depth_2d;
@group(1) @binding(1) var opaqueDepth:texture_depth_2d;

struct Drop {
  @builtin(position) clip:vec4f,
  @location(0) coord:vec2f,
  @location(1) alpha:f32,
  @location(2) @interpolate(flat) ring:f32,
};
@vertex fn rainVertex(@builtin(vertex_index) vertex:u32,@builtin(instance_index) index:u32)->Drop{
  let phase=lighting.climate.x;
  let shower=lighting.weather.y;
  let layer=index/1024u;
  let base=vec2i(i32(index%32u)-16,i32((index/32u)%32u)-16);
  let center=vec2i(floor(frame.camera.xz));
  let cell=center+base;
  let seed=bitcast<u32>(frame.settings.w)+layer*983u;
  let roll=worldHash(cell,seed+7u);
  let uv=array<vec2f,6>(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[vertex%6u];
  var out:Drop;
  out.clip=vec4f(0,0,2,1);out.alpha=0.0;out.coord=uv;out.ring=0.0;
  // The second draw in the precipitation pass starts at vertex 12.
  // Reconstruct independent ballistic droplets and slowly rising veils
  // from the two pool impacts. No networked particles or CPU updates.
  if(vertex>=12u){
    let pool=lighting.spray[index%max(1u,u32(lighting.climate.z))];
    let id=vec2i(i32(index),i32(pool.w*10.0));
    let a=worldHash(id,374u);let b=worldHash(id,195u);let c=worldHash(id,589u);
    let veil=(index/2u)%5u==0u;
    let lifetime=select(.39+.82*c,1.3+1.4*c,veil);
    let t=fract(worldHash(id,302u)+phase/lifetime);
    let spread=pool.w*(a*2.0-1.0);
    let travel=t*(.35+3.26*b);
    let rise=select(4.905*lifetime*lifetime*t*(1.0-t),t*(1.22+2.6*b),veil);
    let offset=vec3f(.62*b-.47-travel,rise-.08,spread*(.64+.24*t)+.18*sin(travel*3.0));
    let pos=pool.xyz+offset;
    let range=length(pos);
    let fade=(1.0-smoothstep(55.0,84.0,range))*smoothstep(.64,2.1,range);
    let radius=select(.019+.048*b,(.48+t*1.52)*(.69+.72*c),veil);
    out.clip=frame.vp*vec4f(pos,1);
    if(out.clip.w<.14){out.clip=vec4f(0,0,2,1);return out;}
    out.clip.x+=uv.x*radius*1.732*frame.time.w/frame.time.z;
    out.clip.y+=uv.y*radius*1.732;
    out.alpha=fade*select(.63,.061,veil)*sin(3.14159265*t);
    out.ring=2.0;
    return out;
  }
  if(roll>shower){return out;}
  let shift=vec2f(worldHash(cell,seed+13u),worldHash(cell,seed+17u));
  let column=vec2f(base)+shift-fract(frame.camera.xz);
  // Shear the vertical column along the common wind. A falling drop
  // moves towards positive x, with independent fall speeds per column.
  let speed=mix(13.5,19.5,shift.x);
  let drift=vec2f(.153,.063)*lighting.weather.z;
  let height=10.0-fract(worldHash(cell,seed+23u)+phase*(speed/20.0)+frame.camera.y/20.0)*20.0;
  let xz=column-drift*height;
  let local=xz+lighting.shelter.xz;
  let tile=vec2i((local*(.5/lighting.shelter.w)+.5)*vec2f(textureDimensions(shelterMap)));
  let floor=(.5-textureLoad(shelterMap,tile,0))*${COVER_HEIGHT}.0-lighting.shelter.y;
  let range=length(vec3f(xz,height));
  let fade=(1.0-smoothstep(11.0,15.0,length(xz)))*smoothstep(.72,2.1,range);
  if(vertex>=6u){
    let elapsed=(floor-height)/speed;
    if(elapsed<0.0||elapsed>.118||abs(floor)>8.0){return out;}
    let offset=uv*(.026+elapsed*.57);
    out.clip=frame.vp*vec4f(xz.x+offset.x,floor+.022,xz.y+offset.y,1);
    out.ring=1.0;
    out.alpha=.32*fade*(1.0-elapsed/.118);
    return out;
  }
  let span=mix(.19,.42,shift.y);
  if(height<floor||abs(height)>9.7){return out;}
  let tip=vec3f(xz.x,height,xz.y);
  let tail=vec3f(-drift.x,1,-drift.y)*span;
  let clip=frame.vp*vec4f(tip,1);
  let end=frame.vp*vec4f(tip+tail,1);
  if(min(clip.w,end.w)<.18){return out;}
  let delta=(end.xy/end.w-clip.xy/clip.w)*frame.time.zw;
  let side=vec2f(-delta.y,delta.x)/max(.001,length(delta));
  out.clip=mix(clip,end,.5+.5*uv.y);
  let width=clamp(frame.time.w*.0025/max(.6,range),1.24,1.65);
  out.clip.x+=side.x*uv.x*width*out.clip.w/frame.time.z;
  out.clip.y+=side.y*uv.x*width*out.clip.w/frame.time.w;
  out.alpha=mix(.12,.38,shift.x)*fade;
  return out;
}
@fragment fn rainFragment(v:Drop)->@location(0) vec4f{
  if(v.clip.z>textureLoad(opaqueDepth,vec2i(v.clip.xy),0)){discard;}
  let body=(1.0-v.coord.x*v.coord.x)*(1.0-smoothstep(.35,1.0,abs(v.coord.y)));
  let splash=1.0-smoothstep(.05,.29,abs(length(v.coord)-.7));
  let brightness=.21+.7*lighting.ambientSky.w;
  if(v.ring>1.5){
    let soft=max(0.0,1.0-dot(v.coord,v.coord));
    return vec4f(vec3f(.85,.96,1.0)*brightness,v.alpha*soft*soft);
  }
  return vec4f(vec3f(.7,.82,.96)*brightness,v.alpha*select(body,splash,v.ring>.5));
}
`;
