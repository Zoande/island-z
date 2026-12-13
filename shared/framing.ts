import type {JoineryKit} from './joinery';

/** All distances are metres. The top of a deck meets a wall at y = .2.
 * Posts extend below y = 0 and never stamp the soil. */
export const deckClearance=.64,postDepth=1.44;
export const construction=[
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
