import {SpatialIndex} from './spatial-index';
import {BuildScene} from './build-scene';
import {SolidPhysics} from './solid-physics';
import type {Point3} from './rocks';
import type {CharacterEnvironment} from './character';
import {playerContacts} from './player-contact';
import {worldPoint,type SolidRecord} from './destruction';
import type {CollisionBox} from './volume-collision';

interface LocalSolid {record:SolidRecord;boxes:CollisionBox[];center:Point3;radius:number}

/** The collision index covers streamed solids. Only shapes within reach of the
 * character are installed in its Rapier controller. Rendering LOD is irrelevant. */
export class SimulationEnvironment implements CharacterEnvironment {
  private physics?:SolidPhysics;
  private origin='';
  private neighbourhood='';
  private spatial=new SpatialIndex<LocalSolid>(8);
  constructor(readonly scene:BuildScene,readonly self:string,readonly players:()=>Iterable<{id:string;feet:ArrayLike<number>}>,readonly clock:()=>number){}
  // The rounded capsule tests the centre and four shoulders. Reuse those
  // exact samples while standing still. A cut or floor grade invalidates all.
  private samples:{x:number;z:number;y:number;value:ReturnType<BuildScene['groundSurface']>}[]=[];
  private groundRevision=-1;
  private nextSample=0;
  surface(x:number,z:number,feetY=Infinity){
    if(this.groundRevision!==this.scene.terrainRevision){
      this.samples.length=0;this.nextSample=0;this.groundRevision=this.scene.terrainRevision;
    }
    for(const entry of this.samples)if(entry.x===x&&entry.z===z&&entry.y===feetY)return entry.value;
    const value=this.scene.groundSurface(x,z,feetY);
    this.samples[this.nextSample++%10]={x,z,y:feetY,value};
    return value;
  }
  colliders(x:number,z:number){
    const result=[];
    for(const solid of this.scene.nearby(x,z,12)){
      if(!this.scene.edits.get(solid.id)?.removed&&!this.spatial.get(solid.id))result.push(...solid.colliders);
    }
    result.push(...playerContacts(this.players(),this.self,x,z));
    return result;
  }
  water(x:number,z:number){return this.scene.world.surfaceWater(x,z,this.clock());}
  private index(record:SolidRecord,boxes:CollisionBox[]){
    const [a,b]=record.fragmentBounds??record.source.bounds;
    const center=worldPoint(record,a.map((v,k)=>(v+b[k])/2) as Point3);
    const radius=Math.hypot(...b.map((v,k)=>(v-a[k])/2))*record.prop.scale;
    this.spatial.insert(record.id,{record,boxes,center,radius},center[0],center[2],radius);
    this.neighbourhood='';
  }
  install(record:SolidRecord,boxes:CollisionBox[]){
    if(record.removed){this.remove(record.id);return;}
    if(this.spatial.get(record.id)?.record===record)return;
    this.index(record,boxes);
    this.scene.setDamageCollision(record,boxes);
    if(this.physics?.solids.has(record.id))this.physics.remove(record.id);
  }
  remove(id:string){
    this.spatial.remove(id);
    if(this.physics?.solids.has(id))this.physics.remove(id);
  }
  pose(record:SolidRecord){
    const value=this.spatial.get(record.id);
    if(value){this.index(record,value.boxes);this.physics?.pose(record);}
  }
  solidMovement(feet:Point3,desired:Point3,radius:number,height:number,step:number,snap:number){
    if(!this.spatial.size)return null;
    const origin:Point3=[Math.floor(feet[0]/512)*512,Math.floor(feet[1]/256)*256,Math.floor(feet[2]/512)*512],key=origin.join(':');
    if(key!==this.origin){
      this.physics?.dispose();
      this.physics=new SolidPhysics(origin);
      this.origin=key;
      this.neighbourhood='';
    }
    const physics=this.physics!;
    // Two-metre buckets and a 5 m margin cover the full swept capsule, the
    // maximum movement in one fixed step, and crouch/stand transitions.
    const sector=Math.floor(feet[0]/2)+':'+Math.floor(feet[1]/2)+':'+Math.floor(feet[2]/2);
    if(this.neighbourhood!==sector){
      this.neighbourhood=sector;
      const keep=new Set<string>();
      for(const {record,boxes,center,radius:bound}of this.spatial.query(feet[0],feet[2],5)){
        if(!boxes.length||Math.hypot(center[0]-feet[0],center[2]-feet[2])>5+bound||Math.abs(center[1]-feet[1])>6+bound)continue;
        keep.add(record.id);
        if(!physics.solids.has(record.id))physics.add(record,boxes,undefined,false);
      }
      for(const id of physics.solids.keys())if(!keep.has(id))physics.remove(id);
    }
    return physics.solids.size?physics.movement(feet,desired,radius,height,step,snap):null;
  }
  retain(keep:(record:SolidRecord)=>boolean){for(const {record}of this.spatial.values())if(!keep(record))this.remove(record.id);}
  dispose(){this.physics?.dispose();this.spatial.clear();}
}
