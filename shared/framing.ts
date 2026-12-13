import type {JoineryKit} from './joinery';

/** All distances are metres. The top of a deck meets a wall at y = .2.
 * Posts extend below y = 0 and never stamp the soil. */
export const deckClearance=.64,postDepth=1.44;
export const construction=[
  {id:'ladder',label:'Ash ladder',fit:'ladder',wood:5,station:'hand'},
  {id:'porch-steps',label:'Porch steps',fit:'steps',wood:4,station:'hand'},
  {id:'stairs',label:'Loft staircase',fit:'stairs',wood:9,station:'desk'},
  {id:'roof-cedar',label:'Cedar shingle roof',fit:'ridge',wood:10,station:'desk'},
  {id:'roof-lean',label:'Lean-to roof',fit:'shed',wood:9,station:'desk'},
  {id:'gable-vent',label:'Louvred gable',fit:'gable',wood:4,station:'desk'},
  {id:'stilt-deck',label:'Piled cedar deck',fit:'deck',wood:12,station:'hand'},
  {id:'porch-frame',label:'Braced timber bay',fit:'portal',wood:7,station:'hand'},
  {id:'mine-support',label:'Mine support',fit:'shore',wood:5,station:'hand'},
  {id:'porch-rail',label:'Split rail fence',fit:'rail',wood:4,station:'hand'},
] as const;
export type BuildModule=typeof construction[number]['id'];
export type FrameFit=typeof construction[number]['fit'];

const wood='wall-wood',cedar='deck-cedar',dark='wood-oiled',honey='wood-honey';
const sides=[-1,1];
export function registerFrames(kit:(id:string)=>JoineryKit){
  roofKit(kit);
  registerStairs(kit);
  registerLadder(kit);
  {
    const {board,pin,incline}=kit('stilt-deck');
    // Continuous plank bed. Individual top planks share the tongue.
    board(0,.096,0,3,.116,3,cedar);
    for(let i=0;i<15;i++){
      const x=(i-7)*.2;
      board(x,.168,0,.197,.064,2.994,i%4===0?wood:cedar,.005);
      for(const z of sides)pin(x-.04,.198,z*1.35,.012,.008,1);
    }
    for(const z of sides){
      board(0,-.011,z*1.344,2.992,.224,.19,dark,.011);
      for(const x of sides){
        board(x*1.338,-postDepth*.5+.032,z*1.344,.22,postDepth+.064,.22,wood,.014);
        for(const y of [-.235,-.72])board(x*1.338,y,z*1.344,.236,.065,.235,'iron',.007,true);
        incline(2,x*-Math.PI/4,x*1.1,-.314,z*1.33,.79,.124,.139,cedar,.009);
        pin(x*1.36,-.036,z*1.449,.027,.049,2);
      }
    }
    for(const x of [-1.416,0,1.416])board(x,.011,0,.153,.177,2.996,dark,.012);
  }
  for(const mine of [false,true]){
    const {board,pin,incline}=kit(mine?'mine-support':'porch-frame');
    const height=mine?2.45:2.5,width=mine?2.32:3,post=mine?.25:.212;
    const run=width/2-.155;
    board(0,height-.103,0,width,.206,post+.05,dark,.013);
    for(const sign of sides){
      const x=sign*run;
      board(x,(height-.085)*.5,0,post,height-.085,post,mine?cedar:wood,.014);
      board(x,.099,0,post+.045,.198,post+.044,dark,.012);
      board(x,height-.218,0,post+.08,.176,post+.07,honey,.012);
      incline(2,sign*-Math.PI/4,x-sign*.244,height-.399,0,.82,.138,post-.051,cedar,.011);
      for(const z of sides){
        for(const y of [height-.11,height-.63,.122])pin(x,y,z*(post/2+.009),.023,.085,2);
      }
      if(mine)for(const y of [.36,1.81])board(x,y,0,post+.013,.079,post+.013,'iron',.006,true);
    }
  }
  {
    const {board,pin}=kit('porch-rail');
    for(const x of [-1.408,0,1.408]){
      board(x,.508,0,.141,1.016,.138,dark,.011);
      board(x,1.036,0,.178,.095,.173,honey,.019);
      for(const y of [.315,.844])for(const z of sides)pin(x,y,z*.091,.02,.036,2);
    }
    for(const y of [.315,.844])board(0,y,0,2.985,.15,.166,wood,.012);
    board(0,.932,0,2.987,.075,.19,cedar,.009);
  }
}

/** One profile repeated along X. The shingle lips and weather variation
 * are cosmetic. The sheathing, ridge, ties and rafters all carry loads. */
function roofKit(kit:(id:string)=>JoineryKit){
  const pitch=.63;
  for(const shed of [false,true]){
    const {board,incline}=kit(shed?'roof-lean':'roof-cedar');
    const slope=shed?.32:pitch,angle=Math.atan(slope),scale=Math.hypot(slope,1);
    const y=(distance:number)=>.228+(1.5-distance)*slope;
    const start=shed?-1.455:.017,end=1.742;
    for(const z of sides){
      board(0,.084,z*1.418,3,.168,.143,dark,.009);
      if(shed&&z<0)board(0,.602,-1.416,3,1.128,.104,cedar);
    }
    for(const x of sides)board(1.358*x,.08,0,.123,.16,2.973,cedar);
    if(!shed)board(0,y(0)-.02,0,3,.26,.216,dark,.015);
    for(const sign of shed?[1]:sides){
      const midpoint=(start+end)/2,length=(end-start)*scale;
      incline(0,sign*angle,0,y(midpoint),midpoint*sign,3,.145,length,cedar,.005);
      for(const x of [-1.4,0,1.4]){
        const mid=(start+1.505)/2;
        incline(0,sign*angle,x,y(mid)-.10,mid*sign,.126,.118,(1.505-start)*scale,wood,.009);
      }
      board(0,y(end)-.014,(end-.002)*sign,3,.199,.085,dark,.011);
      // A broken bond and slight differences in exposure keep long verandas
      // from reading as a single corrugated sheet.
      const rows=shed?13:8,step=(end-start)/rows;
      for(let j=0;j<rows;j++){
        const w=.375;
        for(let i=0;i<8+(j%2);i++){
          const a=Math.max(-1.5,-1.5+(i-(j%2)*.5)*w),b=Math.min(1.5,-1.5+(i+1-(j%2)*.5)*w);
          const z=start+step*(j+.5)+((i*3+j*5)%4-1.5)*.003;
          incline(0,sign*(angle-.066),(a+b)/2,y(z)+.089*scale,z*sign,
            b-a-.004,.045,step*scale+.042,(i*7+j*3)%11<4?'wood-shake-light':'wood-shake',.005,true);
        }
      }
      incline(0,sign*angle,0,y(start+.066)+.119*scale,(start+.066)*sign,3,.071,.222,dark,.008);
    }
    if(!shed)board(0,y(0)+.098,0,3,.199,.108,dark,.013);
  }
  {
    const {board,incline,pin}=kit('gable-vent');
    board(0,.083,0,3,.166,.162,dark,.009);
    for(let i=-7;i<=7;i++){
      const x=i*.194,h=.101+(1.5-Math.abs(x))*pitch;
      board(x,h/2+.065,0,.19,h,.099,i%4===0?honey:wood,.005);
    }
    for(const sign of sides){
      incline(2,-sign*Math.atan(pitch),sign*.731,.129+(1.5-.731)*pitch,0,
        1.51*Math.hypot(1,pitch),.121,.164,dark,.009);
      for(const x of sides)pin(x*1.264,.099,.085*sign,.025,.025,2);
      board(0,.571,.056*sign,.526,.414,.03,dark,.007,true);
      for(let j=0;j<4;j++)incline(0,sign*.46,0,.418+j*.097,.096*sign,.472,.047,.106,cedar,.006,true);
      for(const x of sides)board(x*.257,.571,.067*sign,.04,.45,.048,honey,.006,true);
    }
  }
}

export function flightDimensions(tall:boolean){
  return tall?{height:2.7,length:2.94,width:1.28,count:13}:
    {height:deckClearance+.2,length:1.25,width:1.58,count:4};
}
function registerStairs(kit:(id:string)=>JoineryKit){
  for(const tall of [false,true]){
    const {board,incline,pin}=kit(tall?'stairs':'porch-steps');
    const {height,length,width,count}=flightDimensions(tall);
    const step=height/count,run=length/count,angle=Math.atan2(step,run);
    // The top tread butts into the edge of the landing. Each tread has
    // a projecting nose and is tenoned into both diagonal stringers.
    for(let i=0;i<count;i++){
      const y=-step*i;
      board(0,y-.052,(i+.5)*run,width,.104,run+.009,i%3===0?wood:cedar,.009);
      for(const x of sides)pin(x*(width/2-.117),y-.003,(i+.68)*run,.015,.013,1);
    }
    for(const sign of sides){
      const x=sign*(width/2-.116);
      incline(0,angle,x,-height/2-.027,length/2,.137,.17,Math.hypot(length-run*.7,height-step*.7),dark,.012);
      if(!tall)continue;
      for(const i of [0,6,count-1]){
        board(x,-step*i+.359,(i+.5)*run,.088,.944,.092,dark,.009);
        pin(x+sign*.046,-step*i+.775,(i+.5)*run,.016,.03,0);
      }
      incline(0,angle,x,-step*(count-1)/2+.821,length/2,.116,.107,Math.hypot(length-.11,height-.10),honey,.014);
    }
  }
}

function registerLadder(kit:(id:string)=>JoineryKit){
  const {board,pin}=kit('ladder');
  for(const sign of sides){
    const x=sign*.347;
    board(x,-1.45,0,.097,2.48,.104,dark,.011);
    board(x,-.265,-.067,.116,.122,.201,'iron');
    board(x,-.296,0,.121,.078,.115,honey,.006,true);
    board(x,-2.564,0,.113,.087,.123,'iron',.007,true);
  }
  for(let i=0;i<9;i++){
    const y=-.329-i*.274;
    pin(0,y,.003,.045,.749,0,wood,false);
    for(const sign of sides)pin(sign*.39,y,.003,.018,.02,0,'brass');
  }
}
