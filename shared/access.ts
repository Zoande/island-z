import type {JoineryKit} from './joinery';

/** Secondary model IDs live only on the client and the deterministic solid
 * source. A shutter is a single saved object whichever pose it is in. */
export function poseKit(id:string,model:number){return model===1?id+'-open':id;}

const wood='wall-wood',cedar='deck-cedar',dark='wood-oiled',honey='wood-honey';
const sides=[-1,1];
export function registerAccess(kit:(id:string)=>JoineryKit){
  for(const open of [false,true]){
    const {board,pin}=kit(poseKit('shutters',Number(open)));
    for(const sign of sides){
      board(.609*sign,.525,0,.079,1.046,.134,dark);
      for(const y of [.123,.92])pin(.561*sign,y,.041,.021,.131,1,'brass');
      for(const i of [0,1]){
        // Two pairs of narrow folding leaves stay inside a standard window.
        const x=sign*(open?.528-i*.089:.4245-i*.283),z=open?.132:0;
        board(x,.524,z,open?.063:.284,.931,open?.272:.063,'paint-sea');
        for(const y of [.135,.913]){
          board(x,y,z,open?.082:.281,.103,open?.274:.084,wood,.006,true);
        }
        for(const side of sides){
          board(x+(open?0:side*.12),.525,z+(open?side*.12:0),open?.078:.034,.934,open?.034:.078,dark,.004,true);
          for(let j=0;j<6;j++){
            const louver=j*.105+.258;
            board(x+(open?side*.036:0),louver,z+(open?0:side*.036),
              open?.017:.21,.056,open?.21:.017,'paint-sea',.005,true);
          }
        }
        if(i===1)pin(x,.518,z+(open?-.145:0),.02,.108,open?0:2,'brass');
      }
    }
    for(const y of [.027,1.022])board(0,y,0,1.292,.051,.129,honey);
  }
  for(const open of [false,true]){
    const {board,pin}=kit(poseKit('loft-hatch',Number(open)));
    // Two recessed leaves slide into pockets. Standing on the rim remains
    // safe. The clear opening is wider than a player and a ladder.
    for(const sign of sides){
      board(0,.1,sign*1.05,3,.2,.9,cedar);
      board(sign*1.025,.1,0,.95,.20,1.204,wood);
      for(const y of [.019,.182])board(0,y,sign*.627,1.39,.05,.083,dark,.009,true);
      board(sign*.574,.105,0,.064,.209,1.19,dark,.007,true);
      if(!open){
        board(.274*sign,.103,0,.55,.186,1.189,dark);
        for(let i=0;i<3;i++)board(sign*(.094+i*.18),.18,0,.175,.038,1.162,honey,.006,true);
        for(const z of sides)board(.274*sign,.055,.444*z,.538,.111,.063,'iron',.007,true);
      }
      const pull=sign*(open?.634:.116);
      board(pull,.204,0,.097,.022,.184,'iron',.008,true);
      for(const z of sides)pin(pull,.21,.069*z,.011,.014,1,'brass');
      pin(pull,.228,0,.019,.136,2,'brass');
      for(let j=0;j<5;j++)board(0,.194,(.696+j*.176)*sign,2.994,.019,.17,j%3===0?wood:cedar,.004,true);
    }
  }
}
