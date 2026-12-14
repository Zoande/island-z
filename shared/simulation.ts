import {SpatialIndex} from './spatial-index';
import {BuildScene} from './build-scene';
import {SolidPhysics} from './solid-physics';
import type {Point3} from './rocks';
import type {CharacterEnvironment} from './character';
import {playerContacts} from './player-contact';
import {worldPoint,type SolidRecord} from './destruction';
import {collisionBoxes,type CollisionBox} from './volume-collision';

// Shared between nearby players on the server. Dropping the last record
// reference also releases the cooked boxes for this particular field.
const fieldBoxes=new WeakMap<SolidRecord,CollisionBox[]>();

interface LocalSolid {record:SolidRecord;boxes:CollisionBox[];center:Point3;radius:number}

/** The collision index covers streamed solids. Only shapes within reach of the
 * character are installed in its Rapier controller. Rendering LOD is irrelevant. */
export class SimulationEnvironment implements CharacterEnvironment {
  private physics?:SolidPhysics;
  private origin='';
  private neighbourhood?:{x:number;z:number;radius:number;bottom:number;top:number};
  private nearbyGroundRevision=-1;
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
    this.neighbourhood=undefined;
  }
  install(record:SolidRecord,boxes:CollisionBox[]){
    if(record.removed){this.remove(record.id);return;}
    if(record.volume.soil&&this.scene.edits.get(record.id)===record){
      // Authority can send pre-cooked boxes for a fresh strike. A saved
      // site needs no per-player index entry until a player approaches it.
      fieldBoxes.set(record,boxes);
      if(this.spatial.get(record.id))this.remove(record.id);
      return;
    }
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
    const edits=this.scene.edits;
    if(!this.spatial.size&&!edits.groundCount&&!this.physics?.solids.size)return null;
    const [x,y,z]=feet,origin:Point3=[Math.floor(x/512)*512,Math.floor(y/256)*256,Math.floor(z/512)*512];
    const key=origin.join(':');
    if(key!==this.origin){
      this.physics?.dispose();this.physics=undefined;
      this.origin=key;this.neighbourhood=undefined;
    }
    // A movement can slide along an edge or slope. Allow its full length in
    // every direction plus controller skin and the automatic step's tread.
    // Reuse the broad phase until the *whole* swept volume leaves the window.
    const reach=Math.hypot(...desired)+.025;
    const extent=radius+reach+(step>0?.15:0),bottom=y-snap-reach,top=y+height+step+reach;
    const old=this.neighbourhood;
    if(!old||edits.groundRevision!==this.nearbyGroundRevision||Math.abs(x-old.x)+extent>old.radius||Math.abs(z-old.z)+extent>old.radius||bottom<old.bottom||top>old.top){
      const region=this.neighbourhood={x,z,radius:extent+.22,bottom:bottom-.22,top:top+.22};
      this.nearbyGroundRevision=edits.groundRevision;
      const keep=new Set<string>();
      if(edits.groundCount)for(const record of edits.groundIn(x,z,region.radius,region.bottom,region.top)){
        let boxes=fieldBoxes.get(record);
        if(!boxes){
          boxes=collisionBoxes(record.source,record.volume,.1);
          fieldBoxes.set(record,boxes);
        }
        if(!boxes.length)continue;
        keep.add(record.id);
        const physics=this.physics??=new SolidPhysics(origin);
        if(physics.solids.get(record.id)?.record!==record)physics.add(record,boxes,undefined,false);
      }
      for(const {record,boxes,center,radius:bound}of this.spatial.query(x,z,region.radius)){
        if(!boxes.length||record.prop.kind==='terrain'&&edits.get(record.id)?.volume.soil)continue;
        // Ground cells are unrotated unit cubes. A 5 m radius here creates
        // thousands of unreachable Rapier shapes for each nearby player.
        const margin=record.prop.kind==='terrain'?.5:bound;
        if(Math.abs(center[0]-x)>region.radius+margin||Math.abs(center[2]-z)>region.radius+margin||
          center[1]+margin<region.bottom||center[1]-margin>region.top)continue;
        keep.add(record.id);
        const physics=this.physics??=new SolidPhysics(origin);
        if(!physics.solids.has(record.id))physics.add(record,boxes,undefined,false);
      }
      if(this.physics)for(const id of this.physics.solids.keys())if(!keep.has(id))this.physics.remove(id);
    }
    return this.physics?.solids.size?this.physics.movement(feet,desired,radius,height,step,snap):null;
  }
  retain(keep:(record:SolidRecord)=>boolean){for(const {record}of this.spatial.values())if(!keep(record))this.remove(record.id);}
  dispose(){this.physics?.dispose();this.spatial.clear();}
}
