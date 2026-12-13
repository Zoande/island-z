import {it,expect,describe} from 'vitest';
import {BuildStore} from '../server/build-store';
import {WorldRuntime} from '../server/world-runtime';
import {CHARACTER,Character,idleInput} from '../shared/character';
import {healthyBody,advanceHealth} from '../shared/health';
import {PROTOCOL_VERSION,unpackPose,packPose} from '../shared/network';
import {type BuildObject,buildProp} from '../shared/object-registry';
import {reserveSeat,seatPose,restEye,usableSurface} from '../shared/rest';
import type {Point3} from '../shared/rocks';
import {recordFor} from '../shared/destruction';
import {SparseVolume} from '../shared/volume';

const config={seed:'yard',islandSizeMeters:1024};
const furniture=(definitionId='bench'):BuildObject=>({id:'cabin-rest',definitionId,variant:0,position:[0,0,0],rotation:0,normal:[0,1,0],support:{kind:'terrain'}});
function flatten(builds:BuildStore){
  builds.scene.terrain=()=>({height:0,normal:[0,1,0]});
  builds.scene.naturalAt=()=>[];
}
function direction(x:number):Point3{
  const v=[x,.5-CHARACTER.eyeHeight,-1.62];
  return v.map(d=>d/Math.hypot(...v)) as Point3;
}
describe('rest and workshop surfaces',()=>{
  it('distinguishes chips from missing worktops, seats and bedding',()=>{
    for(const id of ['crafting-desk','bed','chair','bench']){
      const builds=new BuildStore(config);flatten(builds);
      const o=furniture(id);builds.accept(o);
      const r=recordFor(o.id,buildProp(o),builds.scene.rocks,o);
      const volume=new SparseVolume(r.source);
      const offset=id==='bench'?.389:0;
      const y=id==='crafting-desk'?.921:id==='bed'?.555:.45;
      volume.edit({center:[offset+.17,y+.02,.14],radius:.041,axis:[0,-1,0],depth:.08,seed:1});
      builds.scene.applyRecord({...r,volume:volume.state});
      expect(usableSurface(builds.scene,o,offset?1:0),id).toBe(true);
      volume.edit({center:[offset,y+.13,0],radius:id==='bed'?.78:id==='crafting-desk'?.63:.36,axis:[0,-1,0],depth:.48,seed:3});
      builds.scene.applyRecord({...r,volume:volume.state,revision:2});
      expect(usableSurface(builds.scene,o,offset?1:0),id).toBe(false);
      if(offset)expect(usableSurface(builds.scene,o,-1)).toBe(true);
    }
  });
  it('rejects blocked seating and preserves rotated bed anchors on the wire',()=>{
    const builds=new BuildStore(config);flatten(builds);
    const bed={...furniture('bed'),rotation:Math.PI/2};
    const rest=seatPose(bed);
    expect(restEye(rest)[0]).toBeCloseTo(-.696);
    expect(unpackPose(packPose({id:'crew',nickname:'Crew',rest,state:{feet:[1,0,0],grounded:true,velocity:[0,0,0],respawns:0}})).rest).toEqual(rest);
    builds.accept(furniture());
    const seat=()=>reserveSeat(builds.scene,[0,0,1.62],[0,CHARACTER.eyeHeight,1.62],direction(.4),'cabin-rest',()=>false);
    expect(seat().spot).toBe(1);
    builds.accept({...furniture('wall-wood'),id:'partition',position:[0,0,.8]});
    expect(seat).toThrow('within 3 m');
  });
  it('recovers stamina faster in a bed without accelerating bleeding or timers',()=>{
    const c=new Character({surface:()=>({height:0,normal:[0,1,0]}),colliders:()=>[]});
    c.spawn(0,0,0);c.grounded=true;c.stamina=4;c.resting='lie';
    c.advanceVitals(1);expect(c.stamina).toBeCloseTo(8.8);
    expect(c.capture()).not.toHaveProperty('resting');
    const body=healthyBody();body.leftArm.hp=70;body.rightArm.hp=70;body.rightArm.bleeding='heavy';
    const normal=advanceHealth(body,1),rested=advanceHealth(body,1,{recovery:2});
    expect(rested.leftArm.hp).toBeCloseTo(70.44);
    expect(rested.rightArm).toEqual(normal.rightArm);
  });
  it.each([true,false])('arbitrates per bench end and releases on movement or destruction, strict=%s',async strict=>{
    const messages:any[]=[];
    const host=new WorldRuntime(config,undefined,(connection,m)=>messages.push({connection,...m}),strict);
    try{
      await host.initialize();clearInterval(host['timer']);flatten(host.builds);
      const names=['Kip','Jo'];
      for(const name of names){
        await host.join(name,{version:PROTOCOL_VERSION,identity:'island-keeper-player-'+name,nickname:name,compact:true});
        const s=host.sessions.get(name)!;
        s.character.spawn(name==='Kip'?.58:-.58,0,1.62);s.character.grounded=true;
      }
      host.builds.accept(furniture());
      const send=async(name:string,x:number,leave=false)=>{
        const request={requestId:crypto.randomUUID(),objectId:'cabin-rest',direction:direction(x-host.sessions.get(name)!.character.feet[0]),leave};
        host.command(name,{kind:'rest',inputSeq:0,request});
        await host.sessions.get(name)!.commands;
        return messages.find(m=>m.id===request.requestId)?.result;
      };
      expect(await send('Kip',.42)).toMatchObject({ok:true});
      expect(await send('Jo',.42)).toMatchObject({ok:false,error:'That end of the bench is in use'});
      expect(await send('Jo',-.42)).toMatchObject({ok:true});
      const tick=()=>{host['last']=performance.now()-81;host['advance']();};
      tick();
      const last=messages.filter(m=>m.type==='players'&&m.connection==='Jo').at(-1);
      expect(unpackPose(last.poses[0]).rest?.kind).toBe('sit');
      host.inputs('Kip',{steps:[{seq:1,input:{...idleInput,x:1}}]});tick();
      expect(host.sessions.get('Kip')!.seat).toBeUndefined();
      expect(host.sessions.get('Jo')!.seat?.spot).toBe(-1);
      host.builds.scene.remove('cabin-rest');tick();
      expect(host.sessions.get('Jo')!.seat).toBeUndefined();
      expect(messages.filter(m=>m.type==='rest'&&m.pose===null)).toHaveLength(2);
    }finally{await host.close();}
  },20000);
});
