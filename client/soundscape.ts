import type {Cascade} from '../shared/spring';
import type {Resource} from '../shared/inventory';
import type {Character} from '../shared/character';

type Sound=Resource|'pack'|'foot'|'splash'|'creak'|'bell'|'wind'|'surf'|'rain'|'falls';

/** Short, reusable procedural samples. A wooden knock has a few damped body
 * modes, stone has a much brighter attack and soil is mostly grains of noise. */
export function synthesize(kind:Sound,rate:number){
  const loop=kind==='wind'||kind==='surf'||kind==='rain'||kind==='falls';
  const duration=loop?7:kind==='bell'?1.5:kind==='creak'?.62:.46;
  const data=new Float32Array(Math.ceil(duration*rate));
  let seed=kind.charCodeAt(0)*937+kind.length,low=0,mid=0,previous=0;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/2147483648-1;
  for(let i=0;i<data.length;i++){
    const t=i/rate,n=random();
    low+=.032*(n-low);
    mid+=.27*(n-mid);
    const high=n-previous;previous=n;
    const ring=(hz:number,decay:number)=>Math.sin(Math.PI*2*hz*t)*Math.exp(-t*decay);
    const crunch=(tween:number)=>Math.abs(Math.sin(t*tween+Math.sin(47*t)*3));
    let value=0;
    switch(kind){
      case 'wood':value=.47*ring(159,29)+.23*ring(321,32)+.16*ring(690,41)+mid*Math.exp(-t*55)+.13*high*Math.exp(-t*15)*crunch(119);break;
      case 'stone':value=.21*ring(740,25)+.16*ring(1728,17)+.13*ring(2930,14)+.18*ring(235,50)+.33*high*Math.exp(-t*42)+mid*crunch(55)*Math.exp(-t*17);break;
      case 'sand':value=mid*.9*Math.exp(-t*12)+high*.10*crunch(93)*Math.exp(-t*9)+low*Math.exp(-t*22);break;
      case 'dirt':value=low*2.7*Math.exp(-t*18)+.35*ring(76,28)+mid*.90*crunch(112)*Math.exp(-t*11);break;
      case 'foot':value=low*2.9*Math.exp(-t*33)+.22*ring(63,31)+mid*.45*crunch(107)*Math.exp(-t*19);break;
      case 'splash':value=mid*.84*crunch(56)*Math.exp(-t*8)+.06*ring(900+550*t,12);break;
      case 'pack':value=.51*ring(108,28)+low*1.65*Math.exp(-t*23)+mid*.43*Math.exp(-t*19);break;
      case 'creak':value=.12*ring(121+t*91,5)*crunch(57)+low*.83*Math.exp(-t*6)+mid*.18*crunch(67)*Math.exp(-t*5);break;
      case 'bell':value=.22*ring(685,3)+.13*ring(1029,4)+.04*ring(2123,7);break;
      case 'wind':value=(low+.023*mid)*(.76+.23*Math.sin(Math.PI*4*t/duration));break;
      case 'surf':value=(low+mid*.17)*(.61+.38*Math.sin(Math.PI*2*t/duration+.35*Math.cos(Math.PI*4*t/duration)));break;
      case 'falls':value=(low*1.35+mid*.28+high*.018)*(.87+.07*Math.sin(t*7)+.06*crunch(2));break;
      case 'rain':value=(mid*.22+high*.026+low*.3)*(.83+.17*crunch(3));break;
    }
    const edge=Math.min(1,t*(loop?7:1200),Math.max(0,duration-t)*(loop?7:75));
    data[i]=Math.max(-1,Math.min(1,value*edge));
  }
  return data;
}

// Blend the two impact zones by energy. Broad, nearby foam should fill
// both ears. The more distant one should still be audible round a bend.
export function cascadeMix(falls:Cascade[],listener:ArrayLike<number>,yaw:number){
  let total=0,balance=0;
  for(const {lip,run,pool,height} of falls){
    const dx=lip.x-run-listener[0],dy=pool.level-listener[1],dz=lip.z-listener[2];
    const distance=Math.hypot(dx,dy,dz);
    if(distance>=95)continue;
    const gain=(1-distance/95)*Math.sqrt(height/12)/(1+(distance/24)**2);
    total+=gain*gain;
    balance+=gain*gain*(dx*Math.cos(yaw)+dz*Math.sin(yaw))/Math.max(lip.width*1.5,distance);
  }
  return {gain:Math.min(1,Math.sqrt(total)),pan:total ? .78*balance/total:0};
}

type Channel={source:AudioBufferSourceNode;gain:GainNode;stereo?:StereoPannerNode};
export class IslandAudio {
  private ctx?:AudioContext;
  private master?:GainNode;
  private filter?:BiquadFilterNode;
  private samples=new Map<Sound,AudioBuffer>();
  private prepared=new Map<Sound,Float32Array<ArrayBuffer>>();
  prepare(signal:AbortSignal){
    const sounds:Sound[]=['wind','surf','rain','falls','wood','stone','dirt','sand'];
    const next=()=>{
      if(signal.aborted||!sounds.length)return;
      const sound=sounds.shift()!;
      if(!this.samples.has(sound))this.prepared.set(sound,synthesize(sound,24000));
      if('requestIdleCallback' in window)window.requestIdleCallback(next);
      else setTimeout(next,80);
    };
    next();
  }
  private loops=new Map<Sound,Channel>();
  private stride=0;
  private nextAmbient=0;
  private hidden=false;
  volume=.45;
  /** A user gesture is required. Never prevent play when audio is unavailable. */
  unlock(){
    if(!this.volume||!globalThis.AudioContext)return;
    try{
      if(!this.ctx){
        const ctx=this.ctx=new AudioContext({latencyHint:'interactive'});
        this.master=ctx.createGain();this.master.gain.value=this.volume;this.master.connect(ctx.destination);
        this.filter=ctx.createBiquadFilter();this.filter.type='lowpass';this.filter.frequency.value=17000;this.filter.connect(this.master);
      }
      if(this.ctx.state==='suspended')void this.ctx.resume().catch(()=>{});
    }catch{/* Continue with visual feedback only. */}
  }
  setVolume(value:number){
    this.volume=Math.max(0,Math.min(1,value));
    if(this.ctx&&this.master)this.master.gain.setTargetAtTime(this.hidden?0:this.volume,this.ctx.currentTime,.025);
  }
  private play(kind:Sound,volume:number,speed:number,loop=false){
    const c=this.ctx;if(!c||!this.filter||!this.volume||this.hidden)return;
    let buffer=this.samples.get(kind);
    if(!buffer){
      const samples=this.prepared.get(kind)??synthesize(kind,24000);
      this.prepared.delete(kind);
      buffer=c.createBuffer(1,samples.length,24000);
      buffer.copyToChannel(samples,0);
      this.samples.set(kind,buffer);
    }
    const source=c.createBufferSource(),gain=c.createGain();
    source.buffer=buffer;source.loop=loop;source.playbackRate.value=speed;
    gain.gain.value=volume;
    const stereo=kind==='falls'?c.createStereoPanner():undefined;
    source.connect(gain);
    if(stereo)gain.connect(stereo).connect(this.filter);
    else gain.connect(this.filter);
    source.onended=()=>{source.disconnect();gain.disconnect();stereo?.disconnect();};
    source.start();
    if(loop)this.loops.set(kind,{source,gain,stereo});
  }
  strike=(kind:Resource,seed:number,repair:boolean)=>{
    this.play(repair?'pack':kind,.82,.86+((seed>>>0)%43)/143);
  };
  action(kind:'creak'|'bell'|'pack'){this.play(kind,.56,1);}
  update(player:Character,dt:number,active:boolean,coast:number,wind=.4,rain=0,shelter?:()=>number,falls?:Cascade[],yaw=0){
    const ctx=this.ctx;
    if(!ctx||!this.master||!this.filter)return;
    if(this.hidden===active){
      this.hidden=!active;
      this.master.gain.setTargetAtTime(active?this.volume:0,ctx.currentTime,.08);
    }
    if(!active||!this.volume)return;
    if(ctx.currentTime>=this.nextAmbient){
      this.nextAmbient=ctx.currentTime+.32;
      const cover=shelter?.()??0;
      const water=falls?cascadeMix(falls,player.feet,yaw):undefined;
      for(const [kind,gain] of [['wind',(.09+wind*.22)*(1-.83*cover)],['surf',coast*.42*(1-.49*cover)],
        ['rain',rain*.52*(1-.68*cover)],['falls',(water?.gain??0)*.62*(1-.54*cover)]] as const){
        if(!this.loops.has(kind)&&gain>.01)this.play(kind,0,1,true);
        this.loops.get(kind)?.gain.gain.setTargetAtTime(gain,ctx.currentTime,.55);
      }
      if(water)this.loops.get('falls')?.stereo?.pan.setTargetAtTime(water.pan,ctx.currentTime,.14);
      this.filter.frequency.setTargetAtTime(player.underwater?525:17000,ctx.currentTime,.085);
    }
    const speed=Math.hypot(player.velocity[0],player.velocity[2]);
    if(speed<.35||(!player.grounded&&!player.swimming)){this.stride=0;return;}
    this.stride+=Math.min(.1,dt)*speed;
    if(this.stride>(player.swimming?2.45:player.sprinting?2.05:1.55)){
      this.stride=0;
      const water=player.swimming||player.waterLevel!==null&&player.waterLevel>player.feet[1];
      this.play(water?'splash':'foot',player.sprinting?.44:.25,.85+Math.random()*.32);
    }
  }
  dispose(){
    for(const channel of this.loops.values())channel.source.stop();
    this.loops.clear();this.samples.clear();
    if(this.ctx)void this.ctx.close().catch(()=>{});
    this.ctx=undefined;this.master=undefined;this.filter=undefined;
  }
}
