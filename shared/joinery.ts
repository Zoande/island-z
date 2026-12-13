import {registerCabinetry} from './cabinetry';
import {registerAccess} from './access';
import {registerFrames} from './framing';
import {boxSource,type Box} from './inclined-box';
import type {Point3} from './rocks';
import {solidSource,type SolidPrimitive,type SolidSource} from './volume';

/** The same joinery describes the rendered item and the carveable wood.
 * Hardware below the voxel spacing stays attached to the neighbouring board.
 * Structural rails overlap their mortises by at least one native sample. */
export interface Part extends Box {
  material:string;
  bevel?:number;
  axis?:0|1|2;
  soft?:boolean;
  detail?:boolean;
}
const wood='wall-wood',dark='wood-oiled',honey='wood-honey';
const pieces=new Map<string,Part[]>(),sources=new Map<string,SolidSource>();
export function partsFor(id:string):readonly Part[]|undefined{return pieces.get(id);}
export function kitSource(id:string){
  const cached=sources.get(id);if(cached)return cached;
  const kit=pieces.get(id);if(!kit)return;
  const shapes:SolidPrimitive[]=kit.filter(p=>!p.detail).map(part=>{
    const {center,size,material,axis}=part;
    if(axis===undefined)return boxSource(part);
    const a=center.slice() as Point3,b=center.slice() as Point3;
    a[axis]-=size[axis]*.5;b[axis]+=size[axis]*.5;
    const r=size[(axis+1)%3]*.5;
    return {type:'cylinder',a,b,r0:r,r1:r,material};
  });
  const result=solidSource(shapes);sources.set(id,result);return result;
}
function kit(id:string){
  const parts:Part[]=[];
  pieces.set(id,parts);
  const board=(x:number,y:number,z:number,w:number,h:number,d:number,material=wood,bevel=.007,detail=false)=>
    parts.push({center:[x,y,z],size:[w,h,d],material,bevel,detail});
  const pin=(x:number,y:number,z:number,r:number,length:number,axis:0|1|2,material='iron',detail=true)=>{
    const size:Point3=[r*2,r*2,r*2];size[axis]=length;
    parts.push({center:[x,y,z],size,material,axis,detail});
  };
  const pillow=(x:number,y:number,z:number,w:number,h:number,d:number,material='linen',detail=false)=>
    parts.push({center:[x,y,z],size:[w,h,d],material,soft:true,detail});
  const incline=(axis:0|2,angle:number,x:number,y:number,z:number,w:number,h:number,d:number,material=wood,bevel=.007,detail=false)=>
    parts.push({center:[x,y,z],size:[w,h,d],material,bevel,detail,incline:{axis,angle}});
  return {board,pin,pillow,incline};
}
const sides=[-1,1];
{
  const {board,pin}=kit('table');
  for(let i=0;i<5;i++)board(0,.777,(i-2)*.17,1.6,.086,.168,i%3===0?wood:honey,.006);
  for(const x of sides){
    board(.65*x,.683,0,.147,.162,.797,dark);
    board(.65*x,.071,0,.15,.142,.785,dark);
    board(.65*x,.206,0,.134,.247,.131,wood);
    for(const z of sides){
      board(.65*x,.376,.3*z,.115,.70,.108,wood,.01);
      board(.65*x,.672,.3*z,.134,.097,.126,honey);
      pin(.65*x,.667,.395*z,.017,.024,2,'brass');
      pin(.65*x,.822,.3*z,.012,.008,1,dark);
    }
    pin(.731*x,.25,0,.037,.044,0,wood);
  }
  board(0,.25,0,1.41,.12,.105,honey);
  for(const z of sides)board(0,.702,.307*z,1.29,.135,.079,dark);
}
{
  const {board,pin,pillow}=kit('chair');
  for(const x of sides){
    for(const z of sides){
      const rear=z<0,h=rear?.97:.465;
      board(x*.222,h/2,z*.215,.082,h,.082,dark,.009);
      board(x*.222,.064,z*.215,.09,.058,.094,honey,.006,true);
      pin(x*.222,.36,z*.26,.013,.022,2,'brass');
    }
    board(x*.215,.193,0,.047,.063,.443,honey);
    board(x*.215,.383,0,.079,.119,.466,wood);
    pin(x*.222,.975,-.215,.034,.024,1,honey);
  }
  for(const z of sides)board(0,.383,z*.215,.46,.112,.075,wood);
  for(let i=-1;i<=1;i++)board(0,.448,i*.17,.562,.076,.168,honey);
  board(0,.594,-.215,.48,.091,.068,honey);
  board(0,.895,-.215,.556,.142,.084,honey,.013);
  for(let i=-2;i<=2;i++)pin(i*.074,.742,-.215,.024,.274,1,wood,false);
  pillow(0,.494,.03,.472,.067,.384,'canvas-blue');
}
{
  const {board,pin,pillow}=kit('bed');
  for(const x of sides){
    board(.592*x,.386,0,.117,.26,2.06,wood,.013);
    for(const z of sides){
      const h=z<0?1.18:.68;
      board(.602*x,h/2,.963*z,.129,h,.132,dark,.01);
      board(.602*x,h,.963*z,.15,.07,.155,honey,.012);
      pin(.602*x,.42,1.026*z,.022,.026,2,'brass');
    }
    pin(.66*x,.42,.90,.021,.022,0,'brass');
  }
  for(const z of sides)board(0,.385,z*.957,1.21,.255,.112,wood);
  for(let j=0;j<4;j++)board(0,.602+j*.139,-.967,1.16,.135,.088,j===3?honey:wood);
  board(0,1.157,-.967,1.30,.091,.16,honey);
  for(let j=0;j<7;j++)board(0,.432,(j-3)*.255,1.19,.082,.211,dark);
  pillow(0,.552,0,1.158,.213,1.85);
  pillow(0,.673,-.612,.856,.16,.41);
  pillow(0,.668,.285,1.214,.11,1.242,'canvas-blue');
  pillow(0,.717,-.24,1.228,.108,.174,'canvas-blue');
  for(const z of [.62,.654,.784])board(0,.725,z,1.084,.008,z===.654?.04:.012,'binding',.003,true);
  board(0,.735,.799,1.18,.065,.132,'binding',.016,true);
}
{
  const {board,pin}=kit('crafting-desk');
  for(let i=-1;i<=1;i++)board(0,.921,i*.30,1.65,.138,.298,wood,.009);
  for(const x of sides){
    for(const z of sides){
      board(.698*x,.455,.337*z,.144,.91,.142);
      board(.698*x,.118,.337*z,.152,.064,.152,'iron',.007,true);
      pin(.698*x,.81,.408*z,.019,.025,2);
      pin(.698*x,.27,.405*z,.022,.03,2);
      pin(.698*x,.985,.337*z,.015,.01,1);
    }
    board(.682*x,.269,0,.127,.106,.665);
    board(.682*x,.813,0,.127,.145,.692);
    board(.638*x,1.195,-.38,.103,.51,.096);
  }
  for(const z of sides){
    board(0,.273,.337*z,1.39,.116,.115);
    board(0,.79,.331*z,1.39,.193,.111);
  }
  for(let i=-1;i<=1;i++)board(0,.319,i*.162,1.288,.057,.16);
  for(let i=0;i<3;i++)board(0,1.054+i*.146,-.379,1.33,.142,.079);
  board(0,1.417,-.36,1.38,.066,.148);
  board(0,1.028,-.258,1.27,.091,.231);
  // Individual chisels, a mallet, pegs and bench dog holes.
  for(const [i,x] of [-.49,-.335,-.18,.13,.32].entries()){
    const width=.028+i*.006;
    pin(x,1.143,-.292,.024,.179,1,wood);
    pin(x,1.206,-.292,.026,.023,1);
    board(x,1.28,-.291,width,.128,.021,'iron',.004,true);
    pin(x,1.204,-.33,.012,.093,2);
  }
  board(.506,1.205,-.29,.041,.262,.041,wood,.005,true);
  pin(.50,1.305,-.29,.046,.16,0,wood);
  for(let i=0;i<6;i++)pin(i*.205-.705,.987,.319,.018,.006,1);
  // Flush vise, lead screw and sliding handle.
  board(.46,.867,.466,.364,.194,.182,wood,.012);
  board(.46,.854,.563,.107,.099,.08,'iron',.01);
  pin(.46,.855,.56,.052,.049,2);
  pin(.46,.835,.578,.014,.286,1);
  for(const y of [.70,.965])pin(.46,y,.578,.023,.028,1,wood);
}

export type JoineryKit=ReturnType<typeof kit>;
registerFrames(kit);
registerAccess(kit);
registerCabinetry(kit);
