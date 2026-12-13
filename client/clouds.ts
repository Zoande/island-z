/** Cloud depth is integrated only over the visible sky. The deck is a layer
 * in world space with a broken, nearly level base, rounded upper lobes and
 * lower banks of haze. The top and base drift at slightly different rates. */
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
  let ray=dir.xz/max(.055,dir.y+.04);
  let wind=skyDrift();
  let projected=frame.camera.xz*.00071+ray*max(.31,1.21-frame.camera.y*.00071)-wind;
  let cirrus=mat2x2f(.9,.48,-.48,.9)*(ray*.53+frame.camera.xz*.00018-wind*1.35);
  let stria=worldNoise(cirrus*vec2f(2.6,13.0)+vec2f(0.0,worldNoise(cirrus*2.1,seed)*2.0),seed+33u);
  let veil=vec3f(.7,.82,.96)*mix(.018,.73,day);
  let sky=mix(clear,veil,smoothstep(.57,.98,stria)*smoothstep(.06,.31,dir.y)*.17);
  let threshold=mix(.73,.268,coverage);
  let sun=lighting.sunDirection.xyz;
  let glint=pow(max(0.0,dot(dir,sun)),6.0);
  let away=normalize(sun.xz+vec2f(.0001));
  let light=mix(vec3f(.026,.037,.065),mix(vec3f(1.43,1.40,1.35),vec3f(.64,.77,.94),wet),day);
  let shadowColor=mix(vec3f(.012,.018,.034),mix(vec3f(.19,.278,.42),vec3f(.076,.097,.14),wet),day);
  let steps=select(6,4,lighting.climate.y<9.0);
  var through=1.0;
  var scatter=vec3f(0.0);
  for(var i=0;i<steps;i++){
    let t=(f32(i)+.33)/f32(steps);
    let at=projected+t*(ray*.294+vec2f(.057,-.039));
    let bank=bankNoise(at,seed+51u);
    let thickness=bank-threshold-.18*t*t+.06*(1.0-smoothstep(.0,.50,t));
    if(thickness< -.055){continue;}
    let wisps=(worldNoise(at*22.0+vec2f(t*3.0),seed+32u)-.5)*.064;
    let density=smoothstep(-.032,.094,thickness+wisps);
    if(density<.001){continue;}
    let occluder=bankNoise(at+away*.102,seed+51u);
    let edge=1.0-smoothstep(.0,.175,thickness);
    let lobe=clamp(.24+.91*t+(bank-occluder)*3.1+.36*edge-.44*wet,.02,1.0);
    let silver=edge*(.17+.84*glint)*day;
    let warm=vec3f(1.64,.52,.17)*(.32+.73*lobe)*(.58+glint);
    let lit=mix(shadowColor,light,lobe)+lighting.sunColor.rgb*silver;
    let color=mix(lit,warm,.81*twilight*smoothstep(-.19,.04,sun.y));
    let opacity=density*(4.1/f32(steps))*.82;
    scatter+=through*color*opacity;
    through*=1.0-opacity;
    if(through<.02){break;}
  }
  let air=smoothstep(.016,.145,dir.y)*(.74+.26*smoothstep(.02,.4,dir.y));
  return mix(sky,scatter+through*sky,air);
}
`;
