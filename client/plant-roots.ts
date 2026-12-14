import {terrainId} from '../shared/terrain-volume';
import type {BuildScene} from '../shared/build-scene';
import type {Prop} from '../shared/world';
import type {Point3} from '../shared/rocks';
import type {GpuSceneryCandidate,GpuSceneryCuller} from './gpu-scenery';

type Slots=GpuSceneryCandidate[];
interface Root {point:Point3;view:Slots;shadow?:Slots;slot:number}
export function rootPoint(prop:Prop):Point3{
  const inset=prop.kind==='bush'?.20:prop.kind==='pebble'?.08*prop.scale:prop.kind==='grass'&&prop.variant>=4?.028:.04;
  return [prop.x,prop.y+inset-.025,prop.z];
}
export function uprooted(scene:BuildScene|undefined,prop:Prop){
  if(!scene?.edits.size)return false;
  const point=rootPoint(prop);
  return scene.edits.has(terrainId(point))&&scene.groundDistance(point)>0;
}

/** Patch only the candidates rooted in the touched metre. Flush after an
 * atomic stroke so a prediction, its rollback and confirmation can coalesce. */
export class PlantRoots {
  private roots=new Map<string,Root[]>();
  private dirty=new Set<string>();
  private stop?:()=>void;
  private scene?:BuildScene;
  changes=0;
  reset(scene?:BuildScene){
    this.stop?.();this.scene=scene;
    this.roots.clear();this.dirty.clear();
    this.stop=scene?.edits.watchGround(id=>{
      if(this.roots.has(id))this.dirty.add(id);
    });
  }
  track(prop:Prop,view:Slots,shadow?:Slots){
    const scene=this.scene;
    if(!scene)return;
    const point=rootPoint(prop),id=terrainId(point),slot=view.length-1;
    const hidden=scene.edits.has(id)&&scene.groundDistance(point)>0;
    view[slot].hidden=hidden;
    if(shadow)shadow[slot].hidden=hidden;
    const entry={point,view,shadow,slot},bucket=this.roots.get(id);
    if(bucket)bucket.push(entry);
    else this.roots.set(id,[entry]);
  }
  flush(culler:Pick<GpuSceneryCuller,'setHidden'>){
    const scene=this.scene;
    if(!scene||!this.dirty.size)return;
    for(const id of this.dirty){
      const edited=scene.edits.has(id);
      for(const root of this.roots.get(id)!){
        const {point,slot,view,shadow}=root;
        const hidden=edited&&scene.groundDistance(point)>0;
        if(!!view[slot].hidden===hidden)continue;
        culler.setHidden(view,slot,hidden);
        if(shadow)culler.setHidden(shadow,slot,hidden);
        this.changes++;
      }
    }
    this.dirty.clear();
  }
}
