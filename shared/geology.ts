import type {SolidPrimitive} from './volume';

type TerrainField=Extract<SolidPrimitive,{type:'heightfield'}>;
type Output=number[]|Float32Array;
function ramp(a:number,b:number,x:number){
  const t=Math.max(0,Math.min(1,(x-a)/(b-a)));
  return t*t*(3-2*t);
}

/** The visual and harvest layer share one stratigraphy. Soil depth changes
 * gradually across the landscape, including cell and world-origin boundaries.
 * Texture channels are sand, grass, soil, rock, mud, gravel, moss and dry grass. */
export function writeStrata(field:TerrainField,x:number,y:number,z:number,out:Output,offset:number){
  const u=Math.max(0,Math.min(field.grid-1e-8,(x-field.bounds[0][0])/field.spacing));
  const v=Math.max(0,Math.min(field.grid-1e-8,(z-field.bounds[0][2])/field.spacing));
  const i=Math.floor(u),j=Math.floor(v),f=u-i,g=v-j,n=field.grid+1,q=j*n+i,lower=f+g<=1;
  const a=lower?q:q+1,b=lower?q+1:q+n+1,c=q+n;
  const fa=lower?1-f-g:1-g,fb=lower?f:f+g-1,fc=lower?g:1-f;
  const surface=field.heights[a]*fa+field.heights[b]*fb+field.heights[c]*fc;
  const depth=surface-y;
  const wa=field.weights?.[a],wb=field.weights?.[b],wc=field.weights?.[c];
  for(let k=0;k<8;k++)out[offset+k]=wa&&wb&&wc?(wa[k]??0)*fa+(wb[k]??0)*fb+(wc[k]??0)*fc:+(k===1);
  if(depth<=.028)return;
  const sand=out[offset],rock=out[offset+3],wet=out[offset+4];
  const wx=x+(field.origin?.[0]??0),wz=z+(field.origin?.[2]??0),wy=y+(field.origin?.[1]??0);
  // Dunes give way to a thin gravel bed. Deep loam collects on sheltered
  // slopes, while exposed stone ridges have very little overburden.
  const roll=Math.sin(wx*.083+wz*.147)+.42*Math.sin(wx*.37-wz*.2);
  const upland=ramp(105,288,surface+(field.origin?.[1]??0));
  const thickness=(1-rock)*(1-.83*upland)*((1-sand)*(.89+roll*.21+wet*.39)+sand*(.57+roll*.11))+.045;
  const soil=ramp(.028,.155,depth);
  const bed=ramp(thickness,thickness+.16,depth);
  const gravel=ramp(thickness-.21,thickness-.01,depth)*(1-bed);
  const fine=soil*(1-gravel-bed),mud=wet*.55;
  const seam=ramp(.82,.99,Math.sin(wy*5.2+wx*.21+wz*.31+roll))*.16*bed*(1-upland);
  for(let k=0;k<8;k++)out[offset+k]*=1-soil;
  out[offset]+=fine*sand;
  out[offset+2]+=fine*(1-sand)*(1-mud);
  out[offset+3]+=soil*(bed-seam);
  out[offset+4]+=fine*(1-sand)*mud;
  out[offset+5]+=soil*(gravel+seam);
}

export function groundLayer(field:TerrainField,x:number,y:number,z:number){
  const weights:number[]=[];
  writeStrata(field,x,y,z,weights,0);
  const dominant=weights.indexOf(Math.max(...weights));
  return {
    name:['Sand','Turf','Loam','Bedrock','Clay','Gravel','Forest floor','Dry grass'][dominant],
    item:dominant===0?'sand' as const:dominant===3||dominant===5?'stone' as const:'dirt' as const,
    weights,
  };
}
