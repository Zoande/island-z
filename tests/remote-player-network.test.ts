import {describe,expect,it,vi} from 'vitest';
import {SurvivorAnimation} from '../client/player-geometry';
import {survivorGeometry} from '../client/survivor-geometry';
import {vec3} from 'gl-matrix';
import {closeForReconnect,RECONNECT_CLOSE_CODE} from '../client/socket-close';
import {RemotePlayerTimeline} from '../client/remote-player-timeline';

describe('remote multiplayer client',()=>{
  it('aligns articulated poses with collision heights on very large islands',()=>{
    for(const posture of ['stand','crouch','crawl'] as const){
      const feet:[number,number,number]=[50_000_000.1,81.876,-31_000_000.23];
      let lo=Infinity,hi=-Infinity;
      const parts:string[]=[];
      new SurvivorAnimation().pose({id:'a',nickname:'T',feet,posture,grounded:true},feet,1,false,(joint,m)=>{
        const {vertices,material}=survivorGeometry(joint);
        parts.push(joint);
        expect(material).toBe('crew');
        expect(m.every(Number.isFinite)).toBe(true);
        const point=vec3.create();
        for(let i=0;i<vertices.length;i+=16){
          vec3.transformQuat(point,vertices.subarray(i,i+3),m.subarray(4,8));
          lo=Math.min(lo,point[1]+m[1]);hi=Math.max(hi,point[1]+m[1]);
        }
      });
      expect(parts.filter(j=>j==='boot')).toHaveLength(2);
      expect(Math.abs(lo)).toBeLessThan(.02);
      const height={stand:2.16,crouch:1.5,crawl:1.05}[posture];
      expect(Math.abs(hi-height)).toBeLessThan(.025);
    }
  });
  it('plants the support foot while running, swings on a new stroke and skips distant tools',()=>{
    const rig=new SurvivorAnimation(),feet:[number,number,number]=[0,0,0];
    const pose={id:'a',nickname:'T',feet,grounded:true,tool:'axe' as const,velocity:[0,0,-6] as [number,number,number],swing:0};
    const sample=(t:number,distant=false)=>{
      const boots:number[]=[];
      let toolHeight:number|undefined;
      rig.pose(pose,feet,t,distant,(joint,m)=>{
        if(joint==='boot')boots.push(m[1]);
        if(joint==='axe')toolHeight=m[1];
      });
      expect(Math.min(...boots)).toBeCloseTo(.1,2);
      return toolHeight;
    };
    for(let i=0;i<60;i++){feet[2]-=.1;sample(i/60);}
    pose.swing=1;
    const before=sample(1)!;
    expect(sample(1.22)).toBeGreaterThan(before+.25);
    expect(sample(1.3,true)).toBeUndefined();
  });
  it('uses a browser-valid private WebSocket close code for resynchronization',()=>{
    expect(RECONNECT_CLOSE_CODE).toBeGreaterThanOrEqual(3000);
    expect(RECONNECT_CLOSE_CODE).toBeLessThanOrEqual(4999);
    const close=vi.fn();
    for(const reason of ['Send queue full','Region replay queue exceeded','Prediction queue exceeded']){
      closeForReconnect({close},reason);
      expect(close).toHaveBeenLastCalledWith(RECONNECT_CLOSE_CODE,reason);
    }
    expect(close).toHaveBeenCalledTimes(3);
  });
  it('does not fail when a socket has not been created',()=>{
    expect(()=>closeForReconnect(undefined,'Prediction queue exceeded')).not.toThrow();
  });
  it('interpolates server timestamps and adapts a bounded buffer to arrival jitter',()=>{
    const timeline=new RemotePlayerTimeline(),at=(x:number)=>[{id:'peer',nickname:'Peer',feet:[x,0,0] as [number,number,number]}];
    timeline.push(0,1000,at(0));timeline.push(50,1050,at(5));
    expect(timeline.delayMs).toBe(100);expect(timeline.sample(1100)[0].feet[0]).toBe(0);expect(timeline.sample(1150)[0].feet[0]).toBe(5);
    timeline.push(100,1120,at(10));expect(timeline.delayMs).toBeCloseTo(108);expect(timeline.sample(1228)[0].feet[0]).toBe(10);
    timeline.push(150,1300,at(15));expect(timeline.delayMs).toBeGreaterThan(108);expect(timeline.delayMs).toBeLessThanOrEqual(250);expect(timeline.sample(1300)[0].feet[0]).toBeGreaterThanOrEqual(10);
    timeline.push(125,1400,at(12));expect(timeline.delayMs).toBeLessThanOrEqual(250);
    timeline.push(200,1350,[{id:'peer',nickname:'Peer',feet:[100,0,0],respawns:1}]);expect(timeline.sample(2350)[0].feet[0]).toBe(100);
    timeline.reset();expect(timeline.sample(2000)).toEqual([]);expect(timeline.delayMs).toBe(100);
  });
  it('keeps the newest remote posture attached while interpolating position',()=>{
    const timeline=new RemotePlayerTimeline();
    timeline.push(0,1000,[{id:'peer',nickname:'Peer',feet:[0,0,0],posture:'stand'}]);
    timeline.push(50,1050,[{id:'peer',nickname:'Peer',feet:[5,0,0],posture:'crawl'}]);
    const sample=timeline.sample(1100)[0];
    expect(sample.feet[0]).toBe(0);
    expect(sample.posture).toBe('crawl');
  });
  it('turns the short way around north and retains motion during interpolation',()=>{
    const timeline=new RemotePlayerTimeline();
    const peer={id:'s',nickname:'S',feet:[0,0,0] as [number,number,number],grounded:true,velocity:[2,0,-1] as [number,number,number]};
    timeline.push(50,1050,[{...peer,yaw:3,pitch:-.5}]);
    timeline.push(100,1100,[{...peer,yaw:-3,pitch:1,tool:'pickaxe',swing:3}]);
    const pose=timeline.sample(1175)[0];
    expect(pose.yaw).toBeCloseTo(Math.PI);
    expect(pose).toMatchObject({...peer,pitch:.25,tool:'pickaxe',swing:3});
  });
  it('maps remote snapshot stance intent and forced crawling into render posture',async()=>{
    vi.stubGlobal('location',{origin:'http://localhost'});
    const {MultiplayerClient}=await import('../client/multiplayer');
    const client=Object.create(MultiplayerClient.prototype) as any;
    client.identity='self';client.snapshotTimes=[];client.metrics={};client.remoteTimeline=new RemotePlayerTimeline();
    client.receive({type:'players',correction:0,pending:0,receivedAt:1000,message:{time:1,players:[
      {id:'crouching',nickname:'Crouching',state:{feet:[0,0,0],stanceIntent:'crouch'}},
      {id:'crawling',nickname:'Crawling',state:{feet:[1,0,0],stanceIntent:'stand',crawling:true}},
      {id:'low-roof',nickname:'Low roof',state:{feet:[2,0,0],stanceIntent:'stand',posture:'crouch'}},
    ]}});
    const poses=client.remoteTimeline.sample(1100);
    expect(poses.map((pose:any)=>pose.posture)).toEqual(['crouch','crawl','crouch']);
  });
  it('clears remote avatars as soon as transport disconnects or welcomes a fresh session',async()=>{
    vi.stubGlobal('location',{origin:'http://localhost'});
    const {MultiplayerClient}=await import('../client/multiplayer');
    const {InventoryPrediction}=await import('../client/inventory-state');
    const client=Object.create(MultiplayerClient.prototype) as any;
    client.metrics={};client.inventoryPrediction=new InventoryPrediction();
    client.renderer={remotePlayers:[{id:'departed',nickname:'Old',feet:[1,0,1]}]};
    client.remoteTimeline=new RemotePlayerTimeline();client.remoteTimeline.push(0,1000,[{id:'departed',nickname:'Old',feet:[1,0,1]}]);client.connected=true;
    client.requests=new Map();client.state=undefined;client.welcomeResolve=()=>{};client.welcomeReject=()=>{};
    client.receive({type:'status',connected:false});
    expect(client.connected).toBe(false);expect(client.renderer.remotePlayers).toEqual([]);expect(client.remoteTimeline.sample(1000)).toEqual([]);
    client.renderer.remotePlayers=[{id:'stale',nickname:'Old',feet:[1,0,1]}];client.remoteTimeline.push(0,1000,[{id:'stale',nickname:'Old',feet:[1,0,1]}]);
    client.camera={character:{restore:vi.fn()},update:vi.fn()};
    client.receive({type:'welcome',message:{state:{},time:0}});
    expect(client.renderer.remotePlayers).toEqual([]);expect(client.remoteTimeline.sample(1000)).toEqual([]);expect(client.connected).toBe(true);
  });
  it('carries a late remote snapshot forward for at most 100 ms without drifting vertically on ground',()=>{
    const timeline=new RemotePlayerTimeline();
    const at=(x:number)=>[{id:'peer',nickname:'Peer',feet:[x,2,0] as [number,number,number],velocity:[5,-3,0] as [number,number,number],grounded:true,respawns:0}];
    timeline.push(0,1000,at(0));timeline.push(50,1050,at(.25));
    expect(timeline.sample(1150)[0].feet).toEqual([.25,2,0]);
    expect(timeline.sample(1200)[0].feet).toEqual([.5,2,0]);
    expect(timeline.sample(1250)[0].feet).toEqual([.75,2,0]);
    expect(timeline.sample(10000)[0].feet).toEqual([.75,2,0]);
    timeline.push(100,10000,[{...at(100)[0],respawns:1}]);
    expect(timeline.sample(10100)[0].feet).toEqual([100,2,0]);
  });
});
