import {describe,it,expect} from 'vitest';
import {WorldRuntime} from '../server/world-runtime';
import {CHARACTER,Character,idleInput} from '../shared/character';
import {PROTOCOL_VERSION} from '../shared/network';

describe('delayed multiplayer input',()=>{
  it('charges effort during catch-up without healing, bleeding or aging timers twice',()=>{
    const c=new Character({surface:()=>({height:0,normal:[0,1,0]}),colliders:()=>[]});
    c.spawn(0,0,0);c.grounded=true;c.damage('leftArm',20,'heavy');c.stamina=62;
    c.update(CHARACTER.timestep,idleInput);
    const health=c.capture().health,stamina=c.stamina;
    c.update(CHARACTER.timestep,idleInput,'late');
    expect(c.stamina).toBe(stamina);
    for(let i=0;i<5;i++)c.update(CHARACTER.timestep,{...idleInput,z:1,sprint:true},'late');
    expect(c.stamina).toBeLessThan(stamina);
    expect(c.feet[2]).toBeGreaterThan(0);
    expect(c.health).toEqual(health);
  });
  it('drains a delayed burst in order at up to six samples per tick, with no speedup for early input',async()=>{
    const host=new WorldRuntime({seed:'paced',islandSizeMeters:1024},undefined,()=>{},true);
    try{
      await host.initialize();clearInterval(host['timer']);
      await host.join('a',{version:PROTOCOL_VERSION,identity:'island-input-pacing-01',nickname:'A'});
      const session=host.sessions.get('a')!;
      let sent=0;
      const send=(count:number)=>host.inputs('a',{steps:Array.from({length:count},()=>{
        const seq=++sent;
        return {seq,input:{...idleInput,slot:seq%9}};
      })});
      const tick=(debt:number)=>{
        const now=performance.now();
        session.inputClockMs=now-debt;
        host['last']=now-34;host['accumulator']=0;
        host['advance']();
        expect(session.selectedSlot).toBe(session.ack%9);
      };
      send(20);tick(0);
      expect(session.ack).toBe(4);
      for(let n=0;n<8;n++){
        const ack=session.ack;
        send(4);tick(200);
        expect(session.ack-ack).toBeLessThanOrEqual(6);
      }
      expect(session.inputs.length).toBe(1);
      tick(34);
      expect(session.ack).toBe(sent);
    }finally{await host.close();}
  },20000);
});
