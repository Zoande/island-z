/** Two projected banks at different altitudes. Only pixels left by the opaque
 * depth pass pay for this. A second sample towards the sun gives the upper
 * surface light and lets the lower parts fall into the shadow of each billow. */
export const cloudLayer=/* wgsl */`
fn bankNoise(p:vec2f,seed:u32)->f32{
  let q=mat2x2f(.8,.6,-.6,.8)*p;
  return worldNoise(p,seed)*.50+worldNoise(q*2.15,seed+7u)*.275
    +worldNoise(p*4.52,seed+14u)*.145+worldNoise(q*9.65,seed+21u)*.08;
}
fn cloudSky(dir:vec3f)->vec3f{
  let clear=skyColor(dir);
  if(dir.y<.006){return clear;}
  let wet=lighting.weather.y;
  let coverage=lighting.weather.x;
  let day=lighting.ambientSky.w;
  let twilight=lighting.ambientGround.w;
  let seed=bitcast<u32>(frame.settings.w);
  let ray=dir.xz/max(.065,dir.y+.061);
  let wind=skyDrift();
  let projected=frame.camera.xz*.00078+ray*max(.42,1.28-frame.camera.y*.00078)-wind;
  let cirrus=mat2x2f(.9,.48,-.48,.9)*(ray*.53+frame.camera.xz*.00018-wind*1.35);
  let stria=worldNoise(cirrus*vec2f(2.6,13.0)+vec2f(0.0,worldNoise(cirrus*2.1,seed)*2.0),seed+33u);
  let veil=vec3f(.7,.82,.96)*mix(.018,.73,day);
  var sky=mix(clear,veil,smoothstep(.57,.98,stria)*smoothstep(.06,.31,dir.y)*.19);
  let floor=mix(.688,.288,coverage);
  let sun=lighting.sunDirection.xyz;
  let glint=pow(max(0.0,dot(dir,sun)),6.0);
  let grain=worldNoise(projected*19.7,seed+32u)-.5;
  let body=bankNoise(projected,seed+51u)+grain*.046;
  let bank=smoothstep(floor-.045,floor+.068,body);
  if(bank<.001){return sky;}
  let away=normalize(sun.xz+vec2f(.0001));
  let occluder=bankNoise(projected+away*.095+ray*.024,seed+51u);
  let slope=clamp(.65+(body-occluder)*3.95-(body-floor)*1.48,.0,1.0);
  let silver=pow(1.0-bank,2.0)*(.23+.82*glint);
  let light=mix(vec3f(.026,.037,.065),mix(vec3f(1.6,1.50,1.39),vec3f(.64,.77,.94),wet),day);
  let base=mix(vec3f(.009,.015,.029),mix(vec3f(.29,.385,.53),vec3f(.076,.097,.14),wet),day);
  var scatter=mix(base,light,slope)+lighting.sunColor.rgb*silver*day;
  let sunset=vec3f(1.4,.46,.20)*(.37+.64*slope)*(.55+glint);
  scatter=mix(scatter,sunset,.74*twilight*smoothstep(-.19,.04,sun.y));
  let opacity=bank*smoothstep(.012,.135,dir.y)*(.74+.26*smoothstep(.02,.4,dir.y));
  return mix(sky,scatter,opacity);
}
`;
