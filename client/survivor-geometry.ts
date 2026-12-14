import {mergeGeometry} from './catalogue-geometry';
import {spindle,turned,rail,type Ring} from './craft-geometry';
import type {GeometryData} from './geometry';
import {toolGeometry} from './tool-geometry';
import type {ToolId} from '../shared/tools';

// The strips are in sRGB. Varying the last five swatches per islander keeps
// each piece instanced across all outfits and all complexion / hair colours.
const common={
  boots:0x372b2a,sole:0x231e21,leather:0x835134,edging:0xaf794c,metal:0xe9b164,
  pack:0x927752,roll:0xd9bf8e,trousers:0x404c51,patch:0x2a373e,
  eye:0x211c20,white:0xfff0ce,nose:0xa05039,stone:0x585f64,flint:0xbfc6bf,
  'tool-ash':0xb58654,'chert-edge':0xadb4bc,chert:0x495366,binding:0xce6536,hide:0x492f20,
};
const outfits=[
  // Oilskin, yoke, watch cap, face, hair, scarf
  [0x28625f,0x184443,0xd35829,0xcb8359,0x301c19,0xe29b38],
  [0xe29a31,0xb55d27,0x26373e,0x8c4c30,0x20161a,0x942d31],
  [0x48677f,0x263853,0x852d32,0xdd966b,0x702e1b,0xe8c887],
  [0x9d4533,0x572a29,0x30595a,0x713b29,0x241a1c,0x67a8a4],
  [0x616d41,0x323d2c,0xf0af45,0xc17c4c,0x3e231d,0xbc4b2e],
  [0x415073,0x202c44,0x488988,0xa3613d,0x2a1914,0xe07542],
  [0xb76332,0x713329,0x3e5057,0xf1ad82,0x805436,0x85a69f],
  [0x356073,0x254058,0xc8924f,0x9c5e40,0x271e24,0xb7352b],
];
const tones=[...Object.keys(common),'coat','yoke','cap','skin','hair','scarf'];
export const crewColors={
  width:tones.length,height:outfits.length,
  data:new Uint8Array(outfits.flatMap(outfit=>[...Object.values(common),...outfit].flatMap(c=>[c>>16,c>>8&255,c&255,255]))),
};
export function outfitIndex(id:string){
  let h=0;
  for(let i=0;i<id.length;i++)h=Math.imul(31,h)+id.charCodeAt(i)|0;
  return (h>>>0)%outfits.length;
}
export const crewJoints=['coat','head','arm','sleeve','leg','shin','boot'] as const;
export type Joint=typeof crewJoints[number]|'rest-coat'|ToolId;

/** Joint-local geometry in metres. The forward axis points down -Z.
 * A single palette lookup replaces a material switch for each small part.
 * Bake gentle occlusion at hems, cuffs and ring transitions in UV.y. */
export function survivorGeometry(joint:Joint,distant=false):GeometryData {
  const parts:GeometryData[]=[];
  const shape=(dye:string,profile:Ring[],n=12,round=1)=>
    parts.push(turned(dye,profile,distant?6:n,round));
  switch(joint){
    case 'rest-coat':
    case 'coat':
      shape('coat',[[-.129,.216,.159],[-.089,.245,.174],[.125,.199,.143],
        [.26,.207,.142],[.5,.269,.17],[.567,.262,.155],[.615,.195,.127],[.647,.11,.10]],16,.83);
      shape('yoke',[[.5,.275,.173],[.566,.269,.163],[.625,.205,.135],[.662,.123,.104]]);
      shape('leather',[[.053,.223,.165],[.13,.221,.162]]);
      shape('scarf',[[.595,.13,.162,0,-.021],[.63,.163,.17,0,-.019],[.696,.15,.145],[.73,.136,.128]],14,.85);
      if(joint==='coat')shape('pack',[[.095,.174,.075,0,.209],[.163,.226,.103,0,.211],[.46,.234,.12,0,.211],[.563,.2,.107,0,.217]],12,.55);
      if(distant)break;
      if(joint==='coat')shape('leather',[[.455,.235,.122,0,.212],[.512,.24,.13,0,.213],[.568,.21,.115,0,.217]],12,.52);
      // A rolled sleeping mat and paired leather stays.
      if(joint==='coat')parts.push(spindle('roll',[-.306,.56,.225],[.306,.56,.225],.104,.104,16));
      parts.push(rail('edging',[0,.127,-.149],[0,.591,-.169],.019,.011),
        rail('metal',[0,.052,-.164],[0,.126,-.164],.08,.015));
      for(const f of [-1,1]){
        const x=f*.16;
        if(joint==='coat')parts.push(spindle('boots',[x-.021,.56,.225],[x+.021,.56,.225],.109,.109,14),
          rail('leather',[x,.16,.315],[x,.52,.339],.043,.014),
          rail('metal',[x,.322,.337],[x,.36,.34],.052,.011));
        parts.push(
          rail('leather',[x,.661,.19],[x,.634,-.095],.075,.034),
          rail('leather',[x,.645,-.101],[x*.87,.375,-.146],.07,.037),
          rail('leather',[x*.87,.385,-.146],[x*1.17,.124,-.08],.064,.035),
          rail('metal',[x*.87,.397,-.167],[x*.885,.448,-.166],.071,.009));
        shape('leather',[[-.061,.069,.049,x,-.116],[.095,.073,.052,x,-.108]],8,.37);
        shape('edging',[[.012,.077,.055,x,-.117],[.096,.076,.056,x,-.111]],8,.37);
        shape('metal',[[.01,.012,.008,x,-.173],[.04,.012,.008,x,-.173]],6);
        for(let i=0;i<3;i++)shape('metal',[[.21+i*.118,.008,.009,f*.014,-.154-i*.011],[.222+i*.118,.008,.009,f*.014,-.154-i*.011]],6);
      }
      break;
    case 'head':
      shape('skin',[[-.06,.08,.08],[.002,.087,.094],[.042,.084,.094,0,-.057],
        [.077,.111,.117,0,-.037],[.16,.135,.145,0,-.02],[.237,.139,.149],[.29,.118,.129]],16,.79);
      shape('cap',[[.204,.15,.16],[.27,.157,.16],[.336,.138,.143,0,.012],[.391,.084,.088,0,.021],[.406,.036,.038,0,.027]],16);
      if(distant)break;
      shape('cap',[[.207,.153,.165],[.217,.164,.175],[.269,.165,.173],[.28,.157,.164]],18);
      shape('hair',[[.033,.084,.048,0,.075],[.111,.128,.096,0,.068],[.227,.146,.119,0,.04]],14);
      shape('skin',[[.113,.023,.02,0,-.168],[.131,.031,.024,0,-.17],[.169,.018,.012,0,-.16]],9);
      parts.push(spindle('nose',[-.026,.091,-.155],[.026,.091,-.155],.005,.004,6));
      for(const f of [-1,1]){
        shape('skin',[[.107,.018,.022,.132*f,-.001],[.152,.026,.031,.132*f,-.006],[.177,.017,.024,.131*f,-.012]],8);
        shape('hair',[[.129,.014,.025,.125*f,-.065],[.229,.029,.045,.123*f,-.052]],8);
        shape('eye',[[.142,.011,.006,.056*f,-.165],[.151,.016,.009,.056*f,-.165],
          [.164,.014,.008,.056*f,-.165],[.17,.01,.006,.056*f,-.164]],8);
        shape('white',[[.158,.004,.004,.056*f-.004,-.173],[.164,.004,.004,.056*f-.004,-.173]],6);
        parts.push(spindle('hair',[.027*f,.184,-.166],[.087*f,.191,-.151],.012,.008,7));
      }
      parts.push(rail('roll',[.084,.222,-.148],[.084,.261,-.148],.034,.021));
      break;
    case 'arm':
      shape('coat',[[-.414,.076,.08],[-.356,.099,.098],[-.234,.091,.092],[-.095,.114,.119],[.007,.106,.107],[.078,.064,.071]]);
      if(!distant)shape('yoke',[[-.142,.116,.117],[-.07,.119,.122],[.02,.108,.108],[.086,.066,.071]]);
      break;
    case 'sleeve':
      shape('coat',[[-.315,.079,.077],[-.241,.091,.094],[-.076,.103,.101],[.027,.087,.084]]);
      shape('boots',[[-.347,.065,.063],[-.267,.087,.084]]);
      shape('leather',[[-.487,.046,.048],[-.452,.064,.07],[-.376,.062,.072],[-.307,.056,.055]],10,.78);
      if(!distant){
        shape('edging',[[-.314,.078,.078],[-.295,.084,.082]]);
        parts.push(spindle('edging',[0,-.352,-.05],[0,-.411,-.066],.032,.024,8));
      }
      break;
    case 'leg':
      shape('trousers',[[-.535,.087,.087],[-.484,.109,.115],[-.389,.112,.119],[-.21,.133,.137],[-.076,.135,.154],[.066,.129,.125]],12,.85);
      if(!distant){
        shape('patch',[[-.512,.093,.063,0,-.061],[-.446,.105,.069,0,-.063],[-.375,.097,.06,0,-.067]],10,.76);
        shape('leather',[[-.342,.114,.127],[-.314,.123,.132]]);
      }
      break;
    case 'shin':
      shape('trousers',[[-.333,.079,.09],[-.19,.108,.118],[-.098,.097,.105],[.036,.092,.096]]);
      shape('boots',[[-.462,.083,.091],[-.392,.093,.101,0,-.007],[-.315,.091,.106],[-.209,.103,.117]],12,.67);
      if(!distant){
        shape('leather',[[-.283,.11,.117],[-.22,.119,.127],[-.199,.11,.12]]);
        for(let j=0;j<3;j++)parts.push(spindle('edging',[-.049,-.341-.031*j,-.099],[.049,-.341-.031*j,-.099],.006,.006,6));
      }
      break;
    case 'boot':
      shape('boots',[[distant?-.1:-.068,.103,.168,0,-.053],[-.029,.11,.172,0,-.055],
        [.007,.105,.156,0,-.048],[.069,.083,.101,0,-.007]],12,.67);
      if(!distant)shape('sole',[[-.1,.106,.175,0,-.052],[-.089,.112,.181,0,-.052],[-.056,.112,.178,0,-.053]],12,.65);
      break;
    default:parts.push(...toolGeometry(joint,false));
  }
  for(const g of parts){
    const swatch=tones.indexOf(g.material);
    if(swatch<0)throw Error('Missing outfit dye '+g.material);
    g.material='crew';
    const a=g.vertices;
    for(let i=0;i<a.length;i+=16){
      a[i+6]=swatch;
      a[i+7]=.95+.13*a[i+4];
    }
  }
  return mergeGeometry(parts)[0];
}
