import type {JoineryKit} from './joinery';

const wood='wall-wood',dark='wood-oiled',honey='wood-honey',cedar='deck-cedar';
const sides=[-1,1];
export function registerCabinetry(kit:(id:string)=>JoineryKit){
  {
    const {board,pin}=kit('sea-chest');
    // Through-tenoned feet, tongue and groove sides, iron hoops, brass hasp.
    for(const x of sides){
      for(const z of sides){
        board(x*.502,.266,z*.263,.104,.532,.11,dark,.009);
        board(x*.502,.061,z*.263,.135,.122,.136,cedar,.01);
      }
      board(x*.517,.321,0,.088,.444,.594,wood,.008);
      for(const z of sides)pin(x*.56,.362,z*.114,.032,.069,0);
      board(x*.594,.35,0,.03,.046,.255,'brass',.011,true);
    }
    board(0,.122,0,1.072,.125,.594,cedar,.008);
    for(const z of sides){
      for(let j=0;j<3;j++)board(0,.207+j*.128,z*.268,.997,.126,.092,j===1?wood:honey,.008);
      board(0,.51,z*.263,1.143,.092,.122,dark);
    }
    for(let i=-2;i<=2;i++){
      const y=.62-Math.abs(i)*.027;
      board(0,y,i*.128,1.157,.112,.127,i===0?honey:wood,.009);
      for(const x of sides)board(x*.388,y+.056,i*.128,.076,.022,.129,'iron',.004,true);
    }
    for(const x of sides)for(const z of sides){
      board(x*.388,.359,z*.318,.074,.53,.028,'iron',.006,true);
      for(const y of [.14,.27,.468,.553])pin(x*.388,y,z*.335,.013,.011,2,'brass');
    }
    board(0,.432,.327,.134,.146,.039,'brass',.009);
    board(0,.541,.334,.059,.19,.041,'iron',.008,true);
    pin(0,.469,.358,.023,.039,2,'brass');
    pin(0,.407,.347,.015,.013,2);
  }
  {
    const {board,pin,pillow}=kit('shelves');
    for(const x of sides){
      for(const z of sides){
        board(.588*x,.952,.181*z,.097,1.904,.092,dark,.009);
        board(.588*x,.064,.181*z,.108,.128,.107,honey,.008);
        for(let i=0;i<5;i++)pin(.642*x,.165+.419*i,.181*z,.014,.025,0,'brass');
      }
      for(const y of [.231,1.782])board(.591*x,y,0,.086,.165,.437,dark);
    }
    for(let j=0;j<5;j++)board(0,.165+.419*j,0,1.304,.083,.46,j===4?honey:wood,.009);
    for(let j=0;j<8;j++)board((j-3.5)*.148,.991,-.191,.145,1.719,.071,dark,.007);
    // Folded blankets and turned vessels sit on the back of the shelves.
    for(let j=0;j<3;j++)pillow(-.29,.657+.081*j,.015,.406,.086,.295,j===1?'linen':'canvas-blue');
    for(const [x,h,r] of [[.244,.213,.086],[.437,.151,.078],[-.005,.177,.067]]){
      pin(x,1.037+h*.5,0,r,h,1,'paint-sea',false);
      pin(x,1.046+h,0,.061,.061,1,'paint-sea',false);
      pin(x,1.08+h,0,.069,.021,1,'brass');
    }
  }
  {
    const {board,pin}=kit('bench');
    for(const x of sides){
      board(x*.593,.223,0,.116,.446,.379,dark,.012);
      board(x*.593,.05,0,.134,.10,.465,cedar,.01);
      pin(x*.643,.245,0,.036,.068,0,honey);
    }
    board(0,.235,0,1.23,.118,.10,cedar);
    for(const i of [-1,0,1])board(0,.459,.157*i,1.555,.102,.155,i===0?honey:wood,.012);
    for(const x of sides)for(const z of sides)pin(x*.594,.507,z*.16,.018,.012,1,dark);
  }
  for(const lit of [false,true]){
    const {board,pin}=kit(lit?'lantern-open':'lantern');
    pin(0,.046,0,.141,.092,1,'iron',false);
    pin(0,.099,0,.121,.046,1,'brass',false);
    pin(0,.208,0,.092,.221,1,lit?'lamp-glass':'lamp-off',false);
    pin(0,.327,0,.128,.052,1,'brass',false);
    pin(0,.358,0,.093,.076,1,'iron',false);
    pin(0,.395,0,.061,.032,1,'brass',false);
    for(const x of sides){
      for(const z of sides)board(x*.076,.209,z*.076,.018,.207,.018,'iron',.005,true);
      board(x*.113,.393,0,.018,.185,.021,'brass',.005,true);
    }
    pin(0,.476,0,.014,.238,0,'brass');
  }
}
