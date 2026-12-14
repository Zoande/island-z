import {maskShader} from './mining-mask';
import {coverFunctions} from './shelter';
import {terrainSurface} from './terrain-surface';
import {cloudLayer} from './clouds';
import {lodShader} from './lod';
export const common = /* wgsl */`
struct Frame {
  vp: mat4x4f, inverse: mat4x4f, light: mat4x4f,
  camera: vec4f, sun: vec4f, time: vec4f, settings: vec4f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
struct PointLight {positionRadius:vec4f,colorPower:vec4f};
struct LightWall {centerYaw:vec4f,halfSize:vec4f};
struct WallAxes {x:vec4f,y:vec4f};
struct Lighting {
  sunDirection:vec4f,sunColor:vec4f,moonDirection:vec4f,moonColor:vec4f,
  ambientSky:vec4f,ambientGround:vec4f,zenith:vec4f,horizon:vec4f,counts:vec4f,
  lights:array<PointLight,24>,walls:array<LightWall,16>,wallAxes:array<WallAxes,16>,spray:array<vec4f,2>,shelter:vec4f,coast:vec4f,weather:vec4f,climate:vec4f,
};
@group(0) @binding(3) var<uniform> lighting:Lighting;
fn worldHash(p: vec2i, seed: u32) -> f32 {
  var h = (bitcast<u32>(p.x) * 374761393u) ^ (bitcast<u32>(p.y) * 668265263u) ^ seed;
  h = (h ^ (h >> 13u)) * 1274126177u; h = h ^ (h >> 16u);
  return f32(h) / 4294967296.0;
}
fn worldNoise(p: vec2f, seed: u32) -> f32 {
  let cell = vec2i(floor(p)); let t = fract(p);
  let s = t*t*t*(t*(t*6.0-15.0)+10.0);
  return mix(mix(worldHash(cell,seed),worldHash(cell+vec2i(1,0),seed),s.x),
    mix(worldHash(cell+vec2i(0,1),seed),worldHash(cell+vec2i(1,1),seed),s.x),s.y);
}
fn oceanCoast(p: vec2f) -> f32 {
  let radius = frame.settings.y * 0.5; let n = p / radius; let seed = bitcast<u32>(frame.settings.w);
  let warp = n + vec2f(worldNoise(n*2.1+vec2f(23.0,0.0),seed+4u),worldNoise(n*2.1+vec2f(0.0,-17.0),seed+5u))*.14-vec2f(.07);
  let q = n*2.2+vec2f(11.0,0.0);
  let boundary = .75 + ((worldNoise(q,seed+6u)*.5+worldNoise(q*2.03,seed+977u)*.25+worldNoise(q*2.03*2.03,seed+1948u)*.125)/.875-.5)*.23;
  return (boundary-length(warp))*radius;
}
fn skyDrift()->vec2f{
  // Close the daily wind path without a visible wrap at midnight.
  let t=lighting.climate.x*(6.2831853/86400.0);
  return vec2f(sin(t),1.0-cos(t))*18.0;
}
fn overcast()->f32{return smoothstep(.49,.91,lighting.weather.x);}
fn airColor(dir:vec3f)->vec3f {
  let day=lighting.ambientSky.w;
  let zenith=pow(clamp(dir.y,0.0,1.0),.385);
  let dry=mix(lighting.horizon.rgb,lighting.zenith.rgb,zenith);
  let grey=mix(vec3f(.009,.014,.028),vec3f(.365,.46,.565)*(1.0-zenith*.49),day);
  return mix(dry,grey,overcast()*.87);
}
fn skyColor(dir: vec3f) -> vec3f {
  var color=airColor(dir);
  let towardSun = max(dot(dir, lighting.sunDirection.xyz), 0.0);
  color += lighting.sunColor.rgb * pow(towardSun, 14.0) * (.14+lighting.ambientGround.w*.30) * lighting.sunDirection.w/3.5;
  color += lighting.sunColor.rgb * 8.0 * smoothstep(0.99975, 0.99994, towardSun) * smoothstep(-.04,.03,lighting.sunDirection.y);
  // Night-only terms are exactly zero in daytime. Avoid their trigonometry
  // and noise on every terrain/leaf fragment when stars and moon are invisible.
  if(lighting.zenith.w>0.0){
    let towardMoon=max(dot(dir,lighting.moonDirection.xyz),0.0);
    let moon=smoothstep(.99972,.99986,towardMoon);
    if(moon>0.0){let craters=.80+.20*worldNoise(dir.xz*1800.0+vec2f(dir.y*700.0),171u);color+=lighting.moonColor.rgb*moon*craters*1.8*lighting.zenith.w;}
    color+=lighting.moonColor.rgb*pow(towardMoon,48.0)*.018*lighting.zenith.w;
    let sphere=vec2f(atan2(dir.z,dir.x)/6.2831853+.5,acos(clamp(dir.y,-1.0,1.0))/3.1415927)*vec2f(1200.0,600.0);
    let cell=vec2i(floor(sphere));let starSeed=worldHash(cell,9187u);
    let star=pow(max(0.0,1.0-length(fract(sphere)-vec2f(.5))/.28),2.0)*step(.9975,starSeed)*lighting.zenith.w*smoothstep(.03,.30,dir.y);
    color+=mix(vec3f(.66,.79,1.0),vec3f(1.0,.85,.65),worldHash(cell,713u))*star*1.4;
  }
  return color;
}
fn primaryRadiance()->vec3f {
  return select(lighting.moonColor.rgb*lighting.moonDirection.w,lighting.sunColor.rgb*lighting.sunDirection.w,lighting.sunColor.w>.5)*(1.0-overcast()*.84);
}
fn environmentBrightness()->f32 {return mix(.075,1.0,lighting.ambientSky.w);}
fn wallBlocks(origin:vec3f,destination:vec3f,wall:LightWall,basis:WallAxes)->bool {
  let axes=mat3x3f(basis.x.xyz,basis.y.xyz,cross(basis.x.xyz,basis.y.xyz));
  let p=(origin-wall.centerYaw.xyz)*axes;
  let d=(destination-origin)*axes;
  let inv=select(vec3f(-1.0),vec3f(1.0),d>=vec3f(0.0))/max(abs(d),vec3f(.000001));
  let h=max(vec3f(.003),wall.halfSize.xyz-.006);
  let a=(-h-p)*inv;let b=(h-p)*inv;
  let lo=min(a,b);let hi=max(a,b);
  return max(.003,max(lo.x,max(lo.y,lo.z)))<min(.998,min(hi.x,min(hi.y,hi.z)));
}
fn localLighting(base:vec3f,roughness:f32,n:vec3f,position:vec3f,foliage:f32)->vec3f {
  // Light counts are uniform for the frame. Most scenes have no local lights,
  // so avoid even preparing the per-pixel view vector in that common case.
  if(lighting.counts.x<=0.0){return vec3f(0.0);}
  var result=vec3f(0.0);let view=normalize(-position);
  for(var i=0u;i<u32(lighting.counts.x);i++) {
    let light=lighting.lights[i];let offset=light.positionRadius.xyz-position;
    let distance2=dot(offset,offset);let radius=light.positionRadius.w;
    if(distance2>=radius*radius){continue;}
    let direction=offset*inverseSqrt(max(distance2,.0001));let nl=max(dot(n,direction),0.0);
    if(nl<=0.0&&foliage<=0.0){continue;}
    var blocked=false;
    let member=1u<<i;
    for(var j=0u;j<u32(lighting.counts.y);j++){
      let wall=lighting.walls[j];
      if((u32(wall.halfSize.w)&member)==0u){continue;}
      if(wallBlocks(position+n*.039,light.positionRadius.xyz,wall,lighting.wallAxes[j])){blocked=true;break;}
    }
    if(blocked){continue;}
    let cutoff=pow(1.0-distance2/(radius*radius),2.0);
    let radiance=light.colorPower.rgb*light.colorPower.w*cutoff/(1.0+distance2);
    let halfVector=normalize(direction+view);let specular=pow(max(dot(n,halfVector),0.0),mix(90.0,8.0,roughness))*.055*(1.0-roughness*.65);
    result+=(base*(nl+foliage*max(dot(-n,direction),0.0)*.20)/3.14159+vec3f(specular))*radiance;
  }
  return result;
}
fn fog(color: vec3f, position: vec3f) -> vec3f {
  if(frame.settings.z > .5) { return color; }
  let distance = length(position);
  if(frame.camera.w > 0.0) {
    let submersion=smoothstep(0.0,.18,frame.camera.w);
    let light=exp(-frame.camera.w*.018)*environmentBrightness();
    let transmission=exp(-distance*vec3f(.065,.028,.020));
    let underwater=color*transmission*vec3f(.70,.94,.94)*light+vec3f(.018,.16,.18)*light*(vec3f(1.0)-transmission);
    return mix(color,underwater,submersion);
  }
  // The valley fills with denser, bluer air than the ridges above it.
  let elevation=max(0.0,position.y*.52+frame.camera.y);
  let density=(.00034+.00232*lighting.weather.w*lighting.weather.w)*exp(-elevation*.00163);
  let amount=1.0-exp(-max(distance-6.0,0.0)*density);
  let dir=position/max(distance,.001);
  let blue=mix(vec3f(.072,.144,.295),vec3f(.24,.325,.425),lighting.weather.w);
  let haze=mix(lighting.horizon.rgb,blue,lighting.ambientSky.w*(1.0-lighting.ambientGround.w));
  let scatter=mix(haze,airColor(dir),smoothstep(.26,.94,amount));
  let glare=lighting.sunColor.rgb*pow(max(0.0,dot(dir,lighting.sunDirection.xyz)),6.0)*.087*lighting.ambientSky.w;
  return mix(color,scatter+glare,amount);
}
`;
function makeSceneShader(compact:boolean) { return /* wgsl */`
diagnostic(off, derivative_uniformity);
${common}
${lodShader}
@group(0) @binding(1) var shadowMap: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
@group(1) @binding(0) var albedo: texture_2d_array<f32>;
@group(1) @binding(1) var materialSampler: sampler;
@group(1) @binding(2) var normalRoughness: texture_2d_array<f32>;
struct Material { tile: vec4f, flags: vec4f, tint: vec4f };
${compact?'@group(1) @binding(3) var<uniform> material: Material;':
  'const material=Material(vec4f(0,0,1,1),vec4f(0,1,0,0),vec4f(1));'}
@group(1) @binding(4) var groundAlbedo: texture_2d_array<f32>;
@group(1) @binding(5) var groundNormal: texture_2d_array<f32>;
struct Vertex {
  @location(0) position: vec3f,
  ${compact?'@location(1) normal: vec3f, @location(2) uv: vec2f,':'@location(1) normal: vec4f, @location(3) weights: vec4f,'}
  @location(4) instance: vec4f, @location(5) rotation: vec4f,
  ${compact?'':'@location(6) extraWeights: vec4f,'}
  ${compact?'@location(7) fade: vec3f,':''}
};
struct Interpolated {
  @builtin(position) clip: vec4f, @location(0) position: vec3f,
  @location(1) normal: vec3f, @location(2) uv: vec2f,
  @location(3) weights: vec4f, @location(4) world: vec3f,
  @location(5) extraWeights: vec4f,
  @location(6) @interpolate(flat) fade: vec3f,
};
fn transform(v: Vertex) -> Interpolated {
  var p = v.position * v.instance.w;
  let q = v.rotation;
  p += 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p);
  let n = v.normal.xyz + 2.0 * cross(q.xyz, cross(q.xyz, v.normal.xyz) + q.w * v.normal.xyz);
  let coordinates = ${compact?'v.uv':'v.position.xz'};
  let anchor = v.instance.xyz;
  if (material.flags.z > 0.0 && frame.settings.z < .5) {
    // Vegetation bends with a shared long wave and a faster ripple along
    // exposed tips. Limit displacement of tall crowns at the branch sockets.
    let world = anchor.xz + frame.camera.xz;
    let phase = dot(world, vec2f(.17, .091));
    let time = frame.time.x;
    let above = max(v.position.y, 0.0);
    let leafy = material.flags.x == 2.0;
    let tip = clamp(1.0-coordinates.y,0.0,1.0);
    let sway = select(min(above,2.4),min(above,3.8)*(.08+.92*tip),leafy);
    let amount = material.flags.z * sway * lighting.weather.z;
    let gust = sin(time*1.52+phase) + .38*sin(time*2.35+phase*2.15);
    let ripple = sin(time*3.1 + dot(world+p.xz,vec2f(.79,.52)) + .66*p.y);
    p.x += (.041*gust+.022*ripple*tip)*amount;
    p.z += (.021*gust-.018*ripple*tip)*amount;
  }
  var out: Interpolated;
  out.position = p + anchor;
  out.clip = frame.vp * vec4f(out.position, 1.0);
  out.normal = n; out.uv = coordinates; out.weights = ${compact?'vec4f(0.0)':'v.weights'};
  out.extraWeights = ${compact?'vec4f(0.0)':'v.extraWeights'};
  out.fade=${compact?'v.fade':'vec3f(1.0,0.0,1.0)'};
  if(material.flags.x==8.0){
    // Outfit row travels in the unused LOD channel for joint instances.
    out.weights.x=out.fade.x;
    out.fade=vec3f(1.0,0.0,1.0);
  }
  out.world = out.position + frame.camera.xyz;
  return out;
}
@vertex fn vertexMain(v: Vertex) -> Interpolated { return transform(v); }
@vertex fn shadowVertex(v: Vertex) -> Interpolated {
  var out = transform(v); out.clip = frame.light * vec4f(out.position, 1.0); return out;
}
fn plantLayer(uv:vec2f)->i32{
  return i32(select(material.tile.x,material.tile.z,material.flags.x==4.0 && uv.x>1.5));
}
@fragment fn shadowFragment(v: Interpolated) {
  if(material.flags.x==6.0){discard;}
  if(!lodVisible(v.clip.xy,v.fade)){discard;}
  if (material.flags.w <= 0.0) { return; }
  let texel = textureSampleLevel(albedo, materialSampler, v.uv, plantLayer(v.uv), 0.0);
  if (texel.a < material.flags.w) { discard; }
}
@fragment fn depthFragment(v: Interpolated) {
  let dx=dpdx(v.uv);let dy=dpdy(v.uv);
  if(!lodVisible(v.clip.xy,v.fade)){discard;}
  if(material.flags.w>0.0){let texel=textureSampleGrad(albedo,materialSampler,v.uv,plantLayer(v.uv),dx,dy);if(texel.a<material.flags.w){discard;}}
}
${terrainSurface}
fn shadow(position: vec3f, normal: vec3f) -> f32 {
  if(frame.settings.x<.5){return 1.0;}
  // Work in metres per texel on both cascades. The slope bias is applied by
  // the rasterizer. A fixed depth offset on a 1.2 km frustum loses small props.
  let local = (detailFrame.light * vec4f(position+normal*detailFrame.sun.w*.42,1.0)).xyz;
  let border = max(max(abs(local.x),abs(local.y)),length(position)*detailFrame.settings.y);
  let edge = smoothstep(.72,.975,border);
  var contact=1.0;
  if(edge<1.0 && local.z>0.0 && local.z<1.0){
    contact=filteredShadow(detailShadow,local,detailFrame.sun.w);
    if(edge<=0.0){return contact;}
  }
  let distant = (frame.light * vec4f(position+normal*frame.sun.w*.55,1.0)).xyz;
  let fade = smoothstep(.87,.99,max(abs(distant.x),abs(distant.y)));
  if(fade>=1.0 || distant.z<=0.0 || distant.z>=1.0){return 1.0;}
  return mix(contact,mix(filteredShadow(shadowMap,distant,frame.sun.w),1.0,fade),edge);
}
@group(0) @binding(4) var detailShadow:texture_depth_2d;
@group(0) @binding(5) var<uniform> detailFrame:Frame;
fn filteredShadow(sunMap:texture_depth_2d,p:vec3f,span:f32)->f32{
  let uv=p.xy*vec2f(.5,-.5)+vec2f(.5);
  let depth=p.z-max(.000001,span*.13/1199.0);
  let size=vec2f(textureDimensions(sunMap));let texel=1.0/size;
  if(frame.settings.x<1.5){return textureSampleCompareLevel(sunMap,shadowSampler,uv,depth);}
  // Factor the same separable 3x3 bilinear PCF kernel into four lookups.
  let f=fract(uv*size-.5);let a=(vec2f(2.0)-f)/3.0;let b=(vec2f(1.0)+f)/3.0;
  let lo=-vec2f(1.0)-f+1.0/(vec2f(2.0)-f);
  let hi=vec2f(1.0)-f+f/(vec2f(1.0)+f);
  return textureSampleCompareLevel(sunMap,shadowSampler,uv+lo*texel,depth)*a.x*a.y
    +textureSampleCompareLevel(sunMap,shadowSampler,uv+vec2f(hi.x,lo.y)*texel,depth)*b.x*a.y
    +textureSampleCompareLevel(sunMap,shadowSampler,uv+vec2f(lo.x,hi.y)*texel,depth)*a.x*b.y
    +textureSampleCompareLevel(sunMap,shadowSampler,uv+hi*texel,depth)*b.x*b.y;
}
${coverFunctions}
fn pbr(albedo: vec3f, dryRoughness: f32, n: vec3f, position: vec3f, visibility: f32, foliage: f32) -> vec3f {
  let sky = openSky(position,n);
  let rain = lighting.weather.y * sky * (.35+.65*max(n.y,0.0));
  let base = albedo*mix(vec3f(1.0),vec3f(.63,.69,.74),rain);
  let roughness=mix(dryRoughness,min(dryRoughness,.225),rain*.89);
  let l = frame.sun.xyz; let view = normalize(-position); let h = normalize(l + view);
  let nl = max(dot(n, l), 0.0); let nv = max(dot(n, view), 0.001);
  let nh = max(dot(n, h), 0.0); let vh = max(dot(view, h), 0.0);
  let a = roughness * roughness; let a2 = a * a;
  let denom = nh * nh * (a2 - 1.0) + 1.0;
  let distribution = a2 / max(3.14159 * denom * denom, 0.0001);
  let k = (roughness + 1.0) * (roughness + 1.0) / 8.0;
  let geometry = (nl / (nl * (1.0 - k) + k)) * (nv / (nv * (1.0 - k) + k));
  let fresnel = vec3f(0.04) + vec3f(0.96) * pow(1.0 - vh, 5.0);
  let specular = distribution * geometry * fresnel / max(4.0 * nl * nv, 0.001);
  let radiance=primaryRadiance();
  let direct = (base * (1.0 - fresnel) / 3.14159 + specular) * nl * radiance * visibility;
  let bounce=mix(vec3f(.23,.27,.325),vec3f(1.0),sky);
  let ambient = base * bounce * mix(lighting.ambientGround.rgb, lighting.ambientSky.rgb, clamp(n.y * .5 + .5,0.0,1.0));
  let transmitted = base * foliage * pow(max(dot(-n, l), 0.0), 1.5) * radiance * .085 * mix(.5,1.0,visibility);
  return direct + ambient + transmitted + localLighting(base,roughness,n,position,foliage);
}
@fragment fn fragmentMain(v: Interpolated, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  // Capture gradients before any screen-door/alpha discard. Otherwise mip
  // selection in partially covered pixel quads is undefined.
  let uvDx=dpdx(v.uv);let uvDy=dpdy(v.uv);
  let worldDx=dpdx(v.world);let worldDy=dpdy(v.world);
  if(!lodVisible(v.clip.xy,v.fade)){discard;}
  var normal = normalize(v.normal); if (!front) { normal = -normal; }
  var base = vec4f(0.0); var details = vec4f(0.5, 0.5, 1.0, 0.9);
  if (${compact?'false':'material.flags.x < 0.5'}) {
    let terrain=landSurface(v.world,normal,v.weights,v.extraWeights,worldDx,worldDy);
    base=vec4f(terrain.color,1.0);
    details=vec4f(.5,.5,1.0,terrain.roughness);
    normal=normalize(normal+terrain.bump-normal*dot(normal,terrain.bump));
  } else if(material.flags.x==8.0){
    let dye=textureLoad(albedo,vec2i(round(vec2f(v.uv.x,v.weights.x))),0,0);
    base=vec4f(dye.rgb*v.uv.y,1.0);
  } else if(material.flags.x==3.0&&material.tile.y==7.0){
    // Align boulders and their cut faces to the geological bedding. Lichen
    // collects on the upper facets, leaving fresh fracture planes exposed.
    let rock=landSurface(v.world,normal,vec4f(.0,.0,.0,1.0),vec4f(0.0),worldDx,worldDy);
    let speck=worldNoise(v.world.xz*1.41+v.world.y*.23,218u);
    let lichen=smoothstep(.71,.95,normal.y)*smoothstep(.58,.68,speck);
    base=vec4f(mix(rock.color*.78,vec3f(.17,.18,.044),lichen*.69),1.0);
    details=vec4f(.5,.5,1.0,rock.roughness);
    normal=normalize(normal+rock.bump-normal*dot(normal,rock.bump));
  } else {
    base = textureSampleGrad(albedo, materialSampler, v.uv, plantLayer(v.uv),uvDx,uvDy);
    if (base.a < material.flags.w) { discard; }
    let normalLayer = select(i32(material.tile.x), 0, material.flags.x == 2.0 || material.flags.x == 4.0);
    details = textureSampleGrad(normalRoughness, materialSampler, v.uv, normalLayer, uvDx, uvDy);
    // The second tile component identifies the finish of a crafted part.
    let finish=material.tile.y;
    if(finish==1.0){
      let pore=worldNoise(v.uv*vec2f(58.0,3.8),461u);
      let band=worldNoise(v.uv*vec2f(17.0,1.35),674u);
      let fibre=sin(v.uv.x*310.0+band*14.0+sin(v.uv.y*8.0)*1.3);
      let resolved=1.0-smoothstep(.002,.017,max(length(uvDx),length(uvDy)));
      let grade=(band-.5)*.24+((pore-.5)*.19+fibre*.035)*resolved;
      base=vec4f(base.rgb*(1.0+grade),base.a);
      details.x+=grade*.34;
    }else if(finish==2.0){
      // Growth rings on the exposed cross-grain, fibres on the vertical cut.
      let radial=length(v.uv+vec2f(.014,.007));
      let grain=worldNoise(v.uv*vec2f(53.0,8.0),91u);
      let rings=sin(radial*354.0+worldNoise(v.uv*9.0,109u)*6.0);
      let resolved=1.0-smoothstep(.003,.018,max(length(uvDx),length(uvDy)));
      let line=mix((grain-.5)*.36,rings*.14,smoothstep(.22,.85,abs(normal.y)));
      base=vec4f(base.rgb*(1.0+line*resolved),base.a);
      details.y+=line*.55*resolved;
    }else if(finish==8.0||finish==10.0){
      let weathering=worldNoise(v.world.xz*1.74+v.world.y,491u);
      let grain=worldNoise(v.uv*vec2f(32.0,12.0),528u);
      if(finish==8.0){
        let moss=smoothstep(.43,.64,weathering*.79+grain*.21)*smoothstep(-.4,.74,normal.y);
        base=vec4f(mix(base.rgb*.84,vec3f(.15,.199,.043)*(.49+grain),moss),base.a);
      }else{
        let bleached=vec3f(.34,.264,.17)*(.56+.93*grain);
        base=vec4f(mix(base.rgb,bleached,.41+.29*weathering),base.a);
      }
    }else if(finish==9.0){
      let line=length(v.uv)+worldNoise(v.uv*11.4,109u)*.011;
      let rings=sin(line*382.0);
      let resolved=1.0-smoothstep(.002,.016,max(length(uvDx),length(uvDy)));
      base=vec4f(base.rgb*(.85+.22*rings*resolved),base.a);
    }else if(finish>=4.0 && finish<6.0){
      // Threads disappear under minification. Indigo cloth has a narrow gold
      // stripe, offset by a matching pair of lighter yarns.
      let cycles=fract(v.uv.x*1.72);
      let t=abs(cycles-.5);
      let resolved=1.0-smoothstep(.01,.045,max(length(uvDx),length(uvDy)));
      let stripe=(1.0-smoothstep(.016,.022,t))+.7*(1.0-smoothstep(.005,.011,abs(t-.047)));
      let weave=sin(v.uv.x*694.0)*sin(v.uv.y*747.0)*(1.0-smoothstep(.001,.005,max(length(uvDx),length(uvDy))));
      base=vec4f(base.rgb*(1.0+weave*.11),base.a);
      if(finish==4.0){base=vec4f(mix(base.rgb,vec3f(2.6,.97,.45),stripe*resolved*.68),base.a);}
    }
  }
  if (base.a < material.flags.w) { discard; }
  if (material.flags.w > 0.0) { base = vec4f(base.rgb / max(base.a, 0.001), base.a); }
  if (material.flags.x>0.5) {
    if(material.flags.x==4.0){
      // A tuft has a common soft normal on both sides. Shade its roots and
      // let the tips catch warm light without flipping to black from behind.
      normal=normalize(vec3f(normal.x,abs(normal.y)+.42,normal.z));
      let bleach=worldNoise(v.world.xz*.19,437u);
      base=vec4f(mix(base.rgb,vec3f(dot(base.rgb,vec3f(.30,.57,.13))),.17)
        *mix(vec3f(.87,.86,.77),vec3f(1.38,1.11,.82),bleach),base.a);
      let glow=1.0-clamp(v.uv.y,0.0,1.0);
      base=vec4f(base.rgb*mix(vec3f(.56,.61,.48),vec3f(1.17,1.08,.89),glow),base.a);
    }else{
      let tangent = normalize(select(cross(vec3f(0.0, 1.0, 0.0), normal), cross(vec3f(1.0, 0.0, 0.0), normal), abs(normal.y) > 0.95));
      let bitangent = cross(normal, tangent);
      normal = normalize(normal + tangent * (details.x * 2.0 - 1.0) * 0.22 + bitangent * (details.y * 2.0 - 1.0) * 0.22);
    }
  }
  if(lighting.climate.z>0.0 && (material.flags.x<.5||material.flags.x==3.0)){
    var mist=0.0;
    for(var i=0u;i<u32(lighting.climate.z);i++){
      let impact=lighting.spray[i];
      let rel=(v.position-impact.xyz)/impact.w;
      mist=max(mist,(1.0-smoothstep(1.34,3.54,length(rel*vec3f(.92,.61,1.0))))*
        (1.0-smoothstep(54.0,84.0,length(impact.xyz))));
    }
    if(mist>.001){
      let wet=mix(.19,1.0,mist)*smoothstep(.0,.28,mist);
      let breakUp=worldNoise(v.world.xz*.87+v.world.y*.59,837u);
      let moss=smoothstep(.48,.75,breakUp*normal.y*.76+.41*breakUp+.22*worldNoise(v.world.xz*4.8,53u));
      base=vec4f(mix(base.rgb*(1.0-.44*wet),base.rgb*vec3f(.36,.65,.165),moss*wet),base.a);
      details.a=mix(details.a,.38+.38*moss,wet);
    }
  }
  let leaf = select(0.0, 1.0, material.flags.x == 2.0 || material.flags.x == 4.0);
  var visibility=1.0;
  // A backlit surface has zero direct sunlight; its shadow lookup cannot affect the result.
  if(dot(normal,frame.sun.xyz)>0.0) { visibility=shadow(v.position,normal); }
  var light = pbr(base.rgb * material.tint.rgb, clamp(details.a * material.flags.y, 0.35, 1.0), normal, v.position, visibility, leaf);
  if(material.tile.y==3.0){
    let view=normalize(-v.position);
    let reflectDir=reflect(-view,normal);
    let edge=pow(1.0-max(0.0,dot(view,normal)),3.0);
    let reflection=mix(lighting.ambientGround.rgb,lighting.zenith.rgb,smoothstep(-.24,.35,reflectDir.y));
    let highlight=primaryRadiance()*pow(max(0.0,dot(reflectDir,frame.sun.xyz)),64.0)*visibility;
    let steel=mix(reflection,vec3f(dot(reflection,vec3f(.22,.67,.11))),.7);
    light=light*.76+(steel*(.32+edge*.65)+highlight*.35)*material.tint.rgb;
  }
  if(material.flags.x==7.0){
    let core=pow(max(0.0,dot(normal,normalize(-v.position))),1.3);
    light=mix(vec3f(2.5,.76,.14),vec3f(5.5,2.95,.95),core);
  }
  if(material.flags.x==6.0) {
    let phase=frame.time.x*5.0+v.world.x*.71+v.world.z*.37;
    let bend=sin(phase-v.uv.y*8.0)*.10*v.uv.y;
    let x=abs((v.uv.x-.5)*2.0+bend);let width=pow(max(0.0,1.0-v.uv.y),.62)*(.75+.12*sin(phase*1.7+v.uv.y*17.0));
    if(x>width||v.uv.y>.98){discard;}
    let core=pow(max(0.0,1.0-x/max(width,.001)),1.5)*(1.0-v.uv.y*.5);
    light=mix(vec3f(3.8,.55,.035),vec3f(9.0,5.5,1.3),core)*(1.0+.07*sin(phase*2.1));
  }
  return vec4f(fog(light, v.position), 1.0);
}
`; }
export const sceneShader=makeSceneShader(false);
/** The procedural surface is replaced only where a resident voxel cell has
 * finished meshing. Cells without cuts keep the ordinary terrain pipeline. */
export const minedSceneShader=sceneShader
  .replace('@fragment fn shadowFragment(v: Interpolated) {','@fragment fn shadowFragment(v: Interpolated) { if(minedSkin(v.position)){discard;}')
  .replace('@fragment fn fragmentMain(v: Interpolated, @builtin(front_facing) front: bool) -> @location(0) vec4f {','@fragment fn fragmentMain(v: Interpolated, @builtin(front_facing) front: bool) -> @location(0) vec4f { if(minedSkin(v.position)){discard;}')+maskShader;
export const sceneryShader=makeSceneShader(true);
export const buildPreviewShader=sceneryShader.replace('struct Material {', '@group(2) @binding(0) var<uniform> previewColor:vec4f;\nstruct Material {')
  .replace('return vec4f(fog(light, v.position), 1.0);',`let rim=pow(1.0-abs(dot(normal,normalize(-v.position))),2.0);
  return vec4f(previewColor.rgb*(.65+rim*1.6),.22+rim*.28);`);
/** Only provisional skins use this pipeline; ordinary scenery pays no extra
 * fragment work. Replacement regions are object-local, including rotated rocks. */
export const predictedSceneryShader=sceneryShader
  .replace('@location(6) @interpolate(flat) fade: vec3f,','@location(6) @interpolate(flat) fade: vec3f, @location(7) localPosition:vec3f,')
  .replace('out.position = p + anchor;','out.localPosition=v.position; out.position = p + anchor;')
  .replace('@fragment fn shadowFragment(v: Interpolated) {','@fragment fn shadowFragment(v: Interpolated) { if(replacedSkin(v.localPosition)){discard;}')
  .replace('@fragment fn depthFragment(v: Interpolated) {','@fragment fn depthFragment(v: Interpolated) { if(replacedSkin(v.localPosition)){discard;}')
  .replace('@fragment fn fragmentMain(v: Interpolated, @builtin(front_facing) front: bool) -> @location(0) vec4f {','@fragment fn fragmentMain(v: Interpolated, @builtin(front_facing) front: bool) -> @location(0) vec4f { if(replacedSkin(v.localPosition)){discard;}')+`
@group(2) @binding(0) var<storage,read> replacementRegions:array<vec4f>;
fn replacedSkin(p:vec3f)->bool {for(var i=0u;i<u32(replacementRegions[0].w);i++){if(all(p>=replacementRegions[i*2u].xyz)&&all(p<=replacementRegions[i*2u+1u].xyz)){return true;}}return false;}
`;
export const lightingFunctions=sceneryShader.slice(sceneryShader.indexOf('fn shadow(position'),sceneryShader.indexOf('@fragment fn fragmentMain'));
export const octahedral=/*wgsl*/`
fn octEncode(n:vec3f)->vec2f {
  let p=n.xy/(abs(n.x)+abs(n.y)+abs(n.z));
  return select(p,(vec2f(1.0)-abs(p.yx))*select(vec2f(-1.0),vec2f(1.0),p>=vec2f(0.0)),n.z<0.0)*.5+.5;
}
fn octDecode(uv:vec2f)->vec3f {
  let p=uv*2.0-1.0;var n=vec3f(p,1.0-abs(p.x)-abs(p.y));
  if(n.z<0.0){n=vec3f((vec2f(1.0)-abs(n.yx))*select(vec2f(-1.0),vec2f(1.0),n.xy>=vec2f(0.0)),n.z);}
  return normalize(n);
}`;
const bakeStart=sceneryShader.indexOf('  var visibility=1.0;');
export const impostorBakeShader=(sceneryShader.slice(0,bakeStart)+`
  var out:BakeOut;out.color=vec4f(base.rgb*material.tint.rgb,1.0);
  out.surface=vec4f(octEncode(normal),clamp(details.a*material.flags.y,.35,1.0),leaf);return out;
}
`).replace('@fragment fn fragmentMain(v: Interpolated, @builtin(front_facing) front: bool) -> @location(0) vec4f {',`${octahedral}
struct BakeOut {@location(0) color:vec4f,@location(1) surface:vec4f};
@fragment fn fragmentMain(v: Interpolated,@builtin(front_facing) front:bool)->BakeOut {`);
export const skyShader = /* wgsl */`
${common}
${cloudLayer}
struct Out { @builtin(position) clip: vec4f, @location(0) uv: vec2f };
@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> Out {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var out: Out; out.clip = vec4f(p[index], 1.0, 1.0); out.uv = p[index]; return out;
}
@fragment fn fragmentMain(v: Out) -> @location(0) vec4f {
  let world = frame.inverse * vec4f(v.uv, 1.0, 1.0);
  if(frame.camera.w > 0.0){return vec4f(mix(cloudSky(normalize(world.xyz/world.w)),vec3f(.018,.16,.18)*exp(-frame.camera.w*.018)*environmentBrightness(),smoothstep(0.0,.18,frame.camera.w)),1.0);}
  return vec4f(cloudSky(normalize(world.xyz / world.w)), 1.0);
}
`;
export const waterShader = /* wgsl */`
${common}
@group(1) @binding(0) var opaqueColor: texture_2d<f32>;
@group(1) @binding(1) var opaqueDepth: texture_depth_2d;
@group(1) @binding(2) var waterSampler: sampler;
@group(0) @binding(1) var shadowMap:texture_depth_2d;
@group(0) @binding(2) var shadowSampler:sampler_comparison;
${lightingFunctions}
// March a reflected ray through opaque depth. The budget scales with quality,
// with the sky as a continuous fallback off-screen or beyond the draw range.
fn reflectedShore(origin:vec3f,ray:vec3f,sky:vec3f)->vec3f {
  let distance=length(origin);
  if(ray.y<.008||distance>760.0){return sky;}
  let size=vec2f(textureDimensions(opaqueDepth));
  let steps=i32(lighting.climate.y)+1;
  let growth=select(1.59,2.01,steps<=8);
  var travel=max(.28,distance*.052);
  var last=0.0;
  for(var i=0;i<steps;i++){
    let clip=frame.vp*vec4f(origin+ray*travel,1.0);
    let at=clip.xy/clip.w*vec2f(.5,-.5)+vec2f(.5);
    if(clip.w<=0.0||any(at<=vec2f(.001))||any(at>=vec2f(.999))){break;}
    let depth=textureLoad(opaqueDepth,vec2i(at*size),0);
    if(depth<clip.z/clip.w && depth<1.0){
      var low=last;var high=travel;var uv=at;
      let iterations=select(4,3,steps<=8);
      for(var j=0;j<iterations;j++){
        let mid=(low+high)*.5;
        let q=frame.vp*vec4f(origin+ray*mid,1.0);
        let sampleAt=q.xy/q.w*vec2f(.5,-.5)+vec2f(.5);
        let d=textureLoad(opaqueDepth,vec2i(sampleAt*size),0);
        if(d<q.z/q.w){uv=sampleAt;high=mid;}else{low=mid;}
      }
      let hitDepth=textureLoad(opaqueDepth,vec2i(uv*size),0);
      let h=frame.inverse*vec4f((uv-.5)*vec2f(2.0,-2.0),hitDepth,1.0);
      let point=h.xyz/h.w;
      let edge=min(uv,vec2f(1.0)-uv);
      let blend=smoothstep(.0,.075,min(edge.x,edge.y))*
        smoothstep(-.05,.32,point.y-origin.y)*(1.0-smoothstep(460.0,760.0,distance));
      let reflected=textureSampleLevel(opaqueColor,waterSampler,uv,0.0).rgb;
      return mix(sky,reflected,blend*.84);
    }
    last=travel;
    travel=travel*growth+.32;
    if(travel>1900.0){break;}
  }
  return sky;
}

struct Vertex { @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f, @location(3) water: vec4f,
  @location(4) instance: vec4f, @location(6) transitions: vec4f };
struct Out { @builtin(position) clip: vec4f, @location(0) position: vec3f, @location(1) waveNormal: vec3f,
  @location(2) flowUV: vec2f, @location(3) water: vec4f, @location(4) transitions: vec4f };
fn waveAt(xz: vec2f) -> vec3f {
  var height = 0.0; var dx = 0.0; var dz = 0.0;
  let dirs = array<vec2f, 4>(normalize(vec2f(.92,.38)),normalize(vec2f(.67,.74)),normalize(vec2f(-.38,.92)),normalize(vec2f(.85,-.53)));
  let frequencies = array<f32, 4>(.085,.17,.37,.81);
  let amplitudes = array<f32, 4>(.48,.21,.065,.024);
  for (var i = 0u; i < 4u; i++) {
    let phase = dot(xz, dirs[i]) * frequencies[i] - frame.time.x * sqrt(9.81*frequencies[i]);
    height += sin(phase) * amplitudes[i];
    dx += cos(phase) * amplitudes[i] * frequencies[i] * dirs[i].x;
    dz += cos(phase) * amplitudes[i] * frequencies[i] * dirs[i].y;
  }
  return vec3f(height, dx, dz);
}
@vertex fn vertexMain(v: Vertex) -> Out {
  var out: Out;
  out.water = v.water; out.flowUV = v.uv; out.transitions = v.transitions;
  if(v.water.z < .5) {
    let anchor = floor(frame.camera.xz / 12.0) * 12.0 - frame.camera.xz;
    let xz = v.position.xz + anchor;
    let wave = waveAt(xz + frame.camera.xz);
    out.position = vec3f(xz.x,wave.x-frame.camera.y,xz.y);
    out.waveNormal = normalize(vec3f(-wave.y,1.0,-wave.z));
    out.transitions = vec4f(1.0,0.0,0.0,0.0);
  } else if(v.water.z > 2.5) {
    out.position = v.position + v.instance.xyz;
    let flutter = sin(v.uv.x*38.0-frame.time.x*22.0+v.uv.y*8.0);
    out.position.x += flutter*.044*v.uv.x;
    out.waveNormal = normalize(v.normal);
  } else {
    out.position = v.position + v.instance.xyz;
    let world = out.position.xz + frame.camera.xz;
    let lake = clamp(v.transitions.y,0.0,1.0); let mouth = clamp(v.transitions.x,0.0,1.0);
    let lakeWave = waveAt(world*.35);
    let riverWave = sin(v.uv.x*.7-frame.time.x*(1.0+v.water.w)*3.0)*.035;
    let inlandWave = mix(riverWave,lakeWave.x*.025,lake);
    let oceanWave = waveAt(world);
    out.position.y += mix(inlandWave,oceanWave.x,mouth);
    let inlandNormal = normalize(mix(v.normal,vec3f(-lakeWave.y*.025,1.0,-lakeWave.z*.025),lake));
    out.waveNormal = normalize(mix(inlandNormal,vec3f(-oceanWave.y,1.0,-oceanWave.z),mouth));
  }
  out.clip = frame.vp * vec4f(out.position, 1.0);
  return out;
}
@fragment fn fragmentMain(v: Out) -> @location(0) vec4f {
  let pixel = vec2i(v.clip.xy); let dimensions = vec2f(textureDimensions(opaqueColor));
  let uv = v.clip.xy / dimensions;
  let depth = textureLoad(opaqueDepth, pixel, 0);
  if (v.clip.z > depth + 0.000001) { discard; }
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let hit = frame.inverse * vec4f(ndc, depth, 1.0);
  let ground = hit.xyz / hit.w;
  let path=length(ground-v.position);
  let thickness=select(clamp(max(path*.085,v.position.y-ground.y),0.0,80.0),80.0,depth>=1.0);
  let world = v.position.xz + frame.camera.xz;
  if(v.water.z>2.5){
    let t=v.flowUV.x;let side=v.flowUV.y;
    let travel=frame.time.x*sqrt(4.905/v.transitions.x);
    let crossStream=side*v.transitions.w;
    let strand=worldNoise(vec2f(crossStream*1.4,t*2.7),152u);
    let current=vec2f(crossStream*3.1+strand*.36,(t-travel)*7.4);
    let streak=worldNoise(current,382u);
    let lace=worldNoise(current*vec2f(3.9,1.7),946u);
    let split=worldNoise(vec2f(crossStream*.61,t*.83),837u);
    let froth=.35*streak+.28*strand+.14*lace+.23*split;
    let threads=sin(crossStream*39.0+strand*2.7+t*.85+lace*.46);
    if(abs(side)>.51+froth*.92||froth<.17*t+.075||(split<.095&&t>.08)){discard;}
    let sun=shadow(v.position,v.waveNormal);
    let ice=mix(vec3f(.018,.086,.102),vec3f(.28,.58,.61),smoothstep(.25,.68,froth+t*.09));
    let white=smoothstep(.37,.84,froth+threads*.062+sqrt(t)*.038+t*t*t*.20);
    let color=mix(ice,vec3f(.88,.965,1.0),white)*environmentBrightness()*(.48+.38*sun)*(.76+.26*split);
    return vec4f(fog(color,v.position),0.0);
  }
  let ocean = v.water.z < .5; let river = v.water.z > .5 && v.water.z < 1.5;
  let oceanAmount = clamp(v.transitions.x,0.0,1.0); let lakeAmount = clamp(v.transitions.y,0.0,1.0);
  let riverAmount = select(0.0,(1.0-oceanAmount)*(1.0-lakeAmount),river);
  // The opaque depth test already clips the shoreline at the actual mesh.
  // The broad offshore mask only rejects ocean beneath inland excavations.
  if(ocean){
    let delta=abs(world-lighting.coast.xy);
    let atInlet=lighting.coast.z>0.0 && max(delta.x,delta.y)<640.0*lighting.coast.z;
    if(!atInlet && oceanCoast(world)>24.0+92.0*lighting.coast.w){discard;}
  }
  var rippleUV = world;
  if(river) {rippleUV=vec2f(v.flowUV.x-frame.time.x*(1.0+v.water.w)*1.8,v.flowUV.y*8.0);}
  let fineWave = waveAt(rippleUV*3.7); let stillWave = waveAt(world*3.7);
  var flowNormal = vec2f(fineWave.y,fineWave.z);
  if(river) {flowNormal=v.water.xy*fineWave.y+vec2f(-v.water.y,v.water.x)*fineWave.z;}
  let rippleNormal = mix(vec2f(stillWave.y,stillWave.z),flowNormal,riverAmount);
  let chop=lighting.weather.z;
  let capillary=vec2f(worldNoise(rippleUV*vec2f(3.1,8.2)+frame.time.x*.47,222u),
    worldNoise(rippleUV*vec2f(1.7,6.1)-frame.time.x*.53,225u))-.5;
  let disturbance=(rippleNormal*mix(.18,.49,oceanAmount)+capillary*.051)*chop;
  let n=normalize(v.waveNormal-vec3f(disturbance.x,0.0,disturbance.y));
  let view=normalize(-v.position);let fresnel=.035+.765*pow(1.0-clamp(dot(n,view),.0,1.0),4.6);
  if(frame.camera.w > .04) {
    let upward=max(dot(-n,view),0.0);
    let window=smoothstep(.62,.78,upward);
    let reflection=(vec3f(.035,.20,.22)+vec3f(.025,.04,.025)*sin(rippleUV.x*.9+frame.time.x))*environmentBrightness();
    let transmittedSky=skyColor(normalize(vec3f(-view.x*.75,upward,-view.z*.75)))*vec3f(.65,.88,.92);
    return vec4f(fog(mix(reflection,transmittedSky,window),v.position),1.0);
  }
  let sun=shadow(v.position,vec3f(0.0,1.0,0.0));
  let transmission=exp(-vec3f(.413,.167,.119)*min(48.0,path));
  let shallow=mix(vec3f(.061,.208,.151),vec3f(.044,.358,.282),oceanAmount);
  let deep=mix(vec3f(.022,.072,.077),vec3f(.006,.077,.131),oceanAmount);
  // A grazing ray travels farther through the water than the vertical
  // depth alone suggests. Attenuate distant bottom silhouettes gradually.
  let optical=mix(thickness,min(path,48.0),.36*smoothstep(.35,2.4,thickness));
  let water=mix(shallow,deep,1.0-exp(-optical*.37))*environmentBrightness()*(.56+.44*sun);
  let refractedUV=clamp(uv+n.xz*.011*min(thickness,1.7),vec2f(.001),vec2f(.999));
  let refraction=select(uv,refractedUV,textureLoad(opaqueDepth,vec2i(refractedUV*dimensions),0)>v.clip.z);
  let terrainColor=textureSampleLevel(opaqueColor,waterSampler,refraction,0.0).rgb;
  let transmitted=mix(water,terrainColor*vec3f(.70,.91,.87),transmission);
  let ray=reflect(-view,n);
  let above=normalize(vec3f(ray.x,max(.08,ray.y),ray.z));
  let sky=skyColor(above)*vec3f(.53,.76,.87);
  let mirror=reflectedShore(v.position,above,sky);
  var color=mix(transmitted,mirror*vec3f(.74,.87,.94),fresnel);
  let h=normalize(view+frame.sun.xyz);
  color+=primaryRadiance()*.96*pow(max(dot(n,h),0.0),mix(780.0,420.0,oceanAmount))*sun;
  let flowFoam = worldNoise(rippleUV*1.8,41u)*.65+worldNoise(rippleUV*5.3,71u)*.35;
  let stillFoam = worldNoise(world*1.8,41u)*.65+worldNoise(world*5.3,71u)*.35;
  let foamNoise = mix(stillFoam,flowFoam,riverAmount);
  let wash = sin(thickness*3.5-frame.time.x*1.45+worldNoise(world*.12,83u)*4.0)*.5+.5;
  let line=1.0-smoothstep(.024,.29,abs(thickness-.32-wash*.28));
  var foam=(1.0-smoothstep(.12,1.63,thickness))*smoothstep(.43,.75,foamNoise+wash*.22+line*.11)*mix(.14,.81,oceanAmount);
  foam=max(foam,line*oceanAmount*smoothstep(.32,.79,foamNoise)*.67);
  if(river) {
    let streak = smoothstep(.52,.77,foamNoise+sin(v.flowUV.x*.38-frame.time.x*(2.0+v.water.w)*2.3)*.15);
    foam=max(foam,streak*smoothstep(.75,2.5,v.water.w)*.85*riverAmount*(1.0-max(0.0,v.transitions.z)*.5));
    foam=max(foam,smoothstep(.65,.97,abs(v.flowUV.y))*streak*.25*riverAmount);
    if(v.transitions.z<0.0){
      let impact=-v.transitions.z*(1.0-smoothstep(.14,.81,abs(v.flowUV.y)));
      let bubbles=worldNoise(world*4.4+vec2f(frame.time.x*2.0,0.0),171u);
      foam=max(foam,smoothstep(.52,1.27,impact+foamNoise*.51+bubbles*.37));
    }
  }
  foam=max(foam,smoothstep(.14,.23,length(n.xz))*smoothstep(.63,.82,foamNoise)*.20*oceanAmount);
  let caustic = pow(max(0.0,sin(world.x*2.1+sin(world.y*1.9+frame.time.x)) * sin(world.y*2.3-world.x*.3)),10.0);
  color += vec3f(.12,.15,.11)*caustic*exp(-thickness*.7)*(1.0-fresnel)*lighting.ambientSky.w;
  color=mix(color,vec3f(.86,.95,.94)*environmentBrightness()*(.47+.53*sun),foam);
  color+=localLighting(water,.3,n,v.position,0.0)*.35;
  return vec4f(fog(color, v.position), 0.0);
}
`;
export const postShader = /* wgsl */`
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var sceneSampler: sampler;
@group(0) @binding(2) var<uniform> waterView:vec4f;
@group(0) @binding(3) var sceneDepth:texture_depth_2d;
// View-space obscurance from the existing depth texture. Reconstruct the
// shallower local gradient at silhouettes to keep the horizon off the subject.
fn viewPixel(px:vec2i,center:vec2f,scale:f32)->vec3f {
  let z=.06/max(1.0-textureLoad(sceneDepth,px,0),.00001);
  return vec3f((vec2f(px)-center)*scale,1.0)*z;
}
fn contactLight(uv:vec2f)->f32 {
  let dims=vec2f(textureDimensions(sceneDepth));
  let px=vec2i(uv*dims);let center=dims*.5-.5;let scale=1.1547005/dims.y;
  let p=viewPixel(px,center,scale);
  if(p.z>32.0||p.z<.15||any(px<vec2i(1))||any(px>=vec2i(dims)-1)){return 1.0;}
  let xl=p-viewPixel(px-vec2i(1,0),center,scale);
  let xr=viewPixel(px+vec2i(1,0),center,scale)-p;
  let yu=p-viewPixel(px-vec2i(0,1),center,scale);
  let yd=viewPixel(px+vec2i(0,1),center,scale)-p;
  let dx=select(xl,xr,abs(xl.z)>abs(xr.z));let dy=select(yu,yd,abs(yu.z)>abs(yd.z));
  let n=-normalize(cross(dx,dy));
  let span=clamp(.32/(p.z*scale),3.0,40.0);
  let angle=6.283185*fract(52.982*fract(dot(vec2f(px),vec2f(.06711056,.00583715))));
  var spiral=vec2f(cos(angle),sin(angle));
  var occlusion=0.0;
  let count=u32(waterView.w);
  for(var i=0u;i<count;i++){
    let f=(f32(i)+.5)/f32(count);
    let at=px+vec2i(round(spiral*(1.0+span*f*f)));
    spiral=vec2f(-spiral.x*.7374-spiral.y*.67549,spiral.x*.67549-spiral.y*.7374);
    if(any(at<vec2i(0))||any(at>=vec2i(dims))){continue;}
    let v=viewPixel(at,center,scale)-p;
    let r2=dot(v,v);
    let horizon=(dot(v,n)-.0012)*inverseSqrt(max(.000001,r2));
    occlusion+=max(0.0,horizon-.07)*max(0.0,1.0-r2*5.0);
  }
  return 1.0-min(.56,occlusion*1.72/f32(count))*(1.0-smoothstep(14.0,32.0,p.z));
}

struct Out { @builtin(position) clip: vec4f, @location(0) uv: vec2f };
@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> Out {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var out: Out; out.clip = vec4f(p[index], 0.0, 1.0); out.uv = vec2f(p[index].x * 0.5 + 0.5, 0.5 - p[index].y * 0.5); return out;
}
fn tone(x: vec3f) -> vec3f { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)); }
fn luminance(x: vec3f) -> f32 { return dot(x, vec3f(0.299, 0.587, 0.114)); }
@fragment fn fragmentMain(v: Out) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(scene));
  let wet=smoothstep(0.0,.18,waterView.x);
  let warp=vec2f(sin(v.uv.y*32.0+waterView.y*1.4),cos(v.uv.x*27.0+waterView.y*1.1))*.0009*wet;
  let uv=clamp(v.uv+warp,vec2f(.001),vec2f(.999));
  let centerSample=textureSample(scene,sceneSampler,uv);
  let c=centerSample.rgb;
  let n = textureSample(scene, sceneSampler, uv + vec2f(0.0, -texel.y)).rgb;
  let s = textureSample(scene, sceneSampler, uv + vec2f(0.0, texel.y)).rgb;
  let e = textureSample(scene, sceneSampler, uv + vec2f(texel.x, 0.0)).rgb;
  let w = textureSample(scene, sceneSampler, uv + vec2f(-texel.x, 0.0)).rgb;
  let range = max(max(luminance(n), luminance(s)), max(luminance(e), luminance(w))) - min(min(luminance(n), luminance(s)), min(luminance(e), luminance(w)));
  let blend = smoothstep(0.08, 0.3, range) * 0.40;
  var filtered = mix(c, (n + s + e + w) * 0.25, blend);
  // Restrained HDR bloom: distant flames and the sun retain a soft glow.
  var glow=max(c-vec3f(1.4),vec3f(0.0))*.18;
  for(var i=0u;i<4u;i++) {
    let offsets=array<vec2f,4>(vec2f(-4.0,-4.0),vec2f(4.0,-4.0),vec2f(-4.0,4.0),vec2f(4.0,4.0));
    glow+=max(textureSample(scene,sceneSampler,clamp(uv+offsets[i]*texel,vec2f(.001),vec2f(.999))).rgb-vec3f(1.4),vec3f(0.0))*.045;
  }
  if(centerSample.a>.5 && waterView.w>0.0){filtered*=contactLight(uv);}
  filtered+=glow;
  let edge=smoothstep(.2,.7,length(v.uv-vec2f(.5)));
  filtered*=mix(vec3f(1.0),vec3f(.83,.96,.98)*(1.0-edge*.20),wet);
  return vec4f(pow(tone(filtered*waterView.z), vec3f(1.0 / 2.2)), 1.0);
}
`;
