/** Uses the same eight painted materials for generated hills and the faces
 * cut into them. Projection gradients are taken in world space before discard.
 * Rotating each tangent perturbation into its own plane keeps cliff detail
 * independent of the slope and the camera. */
export const terrainSurface=/*wgsl*/`
struct LandSample { color:vec3f, bump:vec3f, roughness:f32 };
fn landSample(uv:vec2f,dx:vec2f,dy:vec2f,layer:i32,axis:i32)->LandSample{
  var texel:vec4f;
  var relief:vec4f;
  if(layer<4){
    texel=textureSampleGrad(albedo,materialSampler,uv,layer,dx,dy);
    relief=textureSampleGrad(normalRoughness,materialSampler,uv,layer,dx,dy);
  }else{
    texel=textureSampleGrad(groundAlbedo,materialSampler,uv,layer-4,dx,dy);
    relief=textureSampleGrad(groundNormal,materialSampler,uv,layer-4,dx,dy);
  }
  let n=relief.xy*2.0-1.0;
  let bump=select(select(vec3f(n.x,n.y,0.0),vec3f(n.x,0.0,n.y),axis==1),vec3f(0.0,n.y,n.x),axis==0);
  return LandSample(texel.rgb,bump,relief.w);
}
fn addSample(base:LandSample,d:LandSample,strength:f32)->LandSample{
  return LandSample(base.color+d.color*strength,base.bump+d.bump*strength,base.roughness+d.roughness*strength);
}
fn coastalPath(p:vec3f,scramble:f32)->f32{
  let c=lighting.coast;
  if(c.z<.70||abs(p.x-c.x)>96.0){return 0.0;}
  let t=(c.y-p.z)/c.z-64.0;
  if(t< -32.0||t>328.0){return 0.0;}
  let u=.115*t+1.9*sin(.149*t)+1.4*sin(.044*t)+24.0*smoothstep(38.0,97.0,t)-18.0*smoothstep(157.0,226.0,t);
  let edge=length(vec2f(p.x-c.x-u*c.z,max(0.0,max(-25.0-t,t-322.0))));
  return 1.0-smoothstep(.41,1.21,edge+.45*(scramble-.5));
}
fn landSurface(p:vec3f,n:vec3f,weights:vec4f,extra:vec4f,dx:vec3f,dy:vec3f)->LandSample{
  let cover=max(vec4f(0.0),weights);
  let ground=max(vec4f(0.0),extra);
  let resolution=max(length(dx),length(dy));
  let seed=bitcast<u32>(frame.settings.w);
  let low=worldNoise(p.xz*.011+vec2f(.032*p.y),seed+424u);
  let medium=worldNoise(p.xz*.114+vec2f(.27,-.11)*p.y,seed+425u);
  let broken=worldNoise(p.xz*.53+vec2f(.41,-.49)*p.y,seed+426u);
  let path=coastalPath(p,broken)*smoothstep(.72,.96,n.y)*(1.0-cover.w);
  let soil=mix(cover,vec4f(.05,.0,.61,.0),path);
  let secondary=mix(ground,vec4f(.08,.26,0.0,0.0),path);
  let scaleSet=array<f32,8>(.177,.153,.177,.080,.158,.467,.177,.159);
  // Trim the minor axes on nearly level terrain. In a meadow this takes two
  // fetches per active material and retains full triplanar cliffs.
  let a=max(pow(abs(n),vec3f(4.0))-vec3f(.009),vec3f(0.0));
  let axes=a/max(.001,a.x+a.y+a.z);
  var land=LandSample(vec3f(0.0),vec3f(0.0),0.0);
  let warp=vec3f(low*3.1+medium*.28,low*.68,medium*.38-low*1.52);
  let v=p+warp;
  var sum=0.0;
  for(var i=0;i<8;i++){
    var fraction=0.0;
    if(i<4){fraction=soil[i];}else{fraction=secondary[i-4];}
    if(fraction<.011){continue;}
    sum+=fraction;
    let s=scaleSet[i];
    if(axes.x>0.0){land=addSample(land,landSample(v.zy*s,dx.zy*s,dy.zy*s,i,0),axes.x*fraction);}
    if(axes.y>0.0){land=addSample(land,landSample(v.xz*s,dx.xz*s,dy.xz*s,i,1),axes.y*fraction);}
    if(axes.z>0.0){land=addSample(land,landSample(v.xy*s,dx.xy*s,dy.xy*s,i,2),axes.z*fraction);}
  }
  let total=1.0/max(.01,sum);
  var col=land.color*total;
  var rough=land.roughness*total;
  let stone=soil.w;
  let turf=soil.y+secondary.w;
  let sand=soil.x;
  let broad=.66*low+.34*medium;
  let variation=.69+.52*broad+.19*(broken-.5);
  let pasture=mix(vec3f(.67,1.11,.88),vec3f(1.47,1.07,.62),smoothstep(.28,.69,broad));
  col*=mix(vec3f(1.0),pasture,turf);
  col*=mix(vec3f(1.0),vec3f(1.23,1.08,.94),sand+soil.z*.8);
  col*=variation;
  let wetSand=sand*(1.0-smoothstep(.28,1.75,p.y+.15*broken));
  // Rain film is applied once in the lighting pass, after the overhead test.
  let wet=clamp(wetSand+path*.43*smoothstep(.23,.89,medium),0.0,1.0);
  col*=1.0-.33*wet;
  rough=mix(rough,.32,wet);
  var bump=land.bump*total*(.36+.44*stone);

  if(stone>.045){
    // Sediment beds follow the geological tilt. Fade the narrow bands at
    // distance instead of shimmering along the mountain skyline.
    let seam=p.y+.18*p.x-.11*p.z+low*1.34+.31*medium+.064*broken;
    let ridge=abs(fract(seam*.78)-.5);
    let joint=(1.0-smoothstep(.006,.069,ridge))*(1.0-smoothstep(.02,.43,resolution));
    let white=.15*pow(.5+.5*sin(seam*.73),5.0);
    let shale=worldNoise(vec2f(p.x*.07+p.z*.051,seam*.43),seed+431u);
    let shelf=.69+.48*shale+white-.38*joint;
    let salt=1.0-smoothstep(.26,2.4,p.y+broken*.64);
    let moss=smoothstep(.69,.98,n.y)*smoothstep(.51,.68,.67*medium+.33*broken);
    let mineral=mix(vec3f(.53,.61,.75),vec3f(.96,.75,.56),smoothstep(.39,.61,low));
    let rockTint=mix(mineral,vec3f(.69,.91,.34),moss);
    col*=mix(vec3f(1.0),rockTint*(shelf-.29*salt),stone);
    bump.y+=joint*.62*stone;
  }
  if(p.y>65.0){
    let h=clamp(frame.settings.y/16384.0,.13,1.35);
    var line=935.0*h;
    // The high coastal saddle catches cold air from the bay.
    let c=lighting.coast;
    if(c.z>.56){
      let relative=(p.xz-c.xy)/c.z-vec2f(0.0,-1440.0);
      let cirque=1.0-smoothstep(780.0,1650.0,length(relative));
      line=mix(line,408.0*c.z,cirque);
    }
    let deposit=p.y-line+(low-.5)*line*.32+(medium-.5)*line*.14+broken*6.0;
    let snow=smoothstep(-.072*line,.115*line,deposit)*smoothstep(.40,.81,n.y+broken*.13);
    col=mix(col,vec3f(.64,.74,.87)*(.91+.14*medium),snow);
    rough=mix(rough,.81,snow);
    bump*=1.0-.79*snow;
  }
  return LandSample(col,bump,rough);
}
`;
