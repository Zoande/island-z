import type {SolidRecord} from '../shared/destruction';

type MovingState=Pick<SolidRecord,'id'|'revision'|'pose'|'fall'>;
type Frame={type:'motion';states:MovingState[];tick:number;time:number};
type Edit={type:'world'};
type Group={frame:Frame;latest:Map<string,MovingState>;bytes:number};
type Entry=Group|{frame:Edit;bytes:number};

/** Only changes to the loaded scene have to wait behind its snapshot.
 * Collapse consecutive poses of a falling piece. A cut or other world event
 * is an ordering barrier, even if the piece retains the same ID. */
export class RegionReplay {
  private entries=new Set<Entry>();
  private motion?:Group;
  private bytes=0;
  get pending(){return this.entries.size;}
  push(frame:Frame|Edit,bytes:number){
    if(this.bytes+bytes>16*1024*1024||this.entries.size>=8192)return false;
    this.bytes+=bytes;
    if(frame.type==='world'){
      this.motion=undefined;
      this.entries.add({frame,bytes});
    }else{
      if(!this.motion){
        this.motion={frame,bytes:0,latest:new Map()};
        this.entries.add(this.motion);
      }
      this.motion.frame=frame;
      this.motion.bytes+=bytes;
      for(const state of frame.states)this.motion.latest.set(state.id,state);
    }
    return true;
  }
  shift(){
    const entry=this.entries.values().next().value;
    if(!entry)return;
    this.entries.delete(entry);
    this.bytes-=entry.bytes;
    if(entry===this.motion)this.motion=undefined;
    if('latest' in entry)return {...entry.frame,states:[...entry.latest.values()]};
    return entry.frame;
  }
}
