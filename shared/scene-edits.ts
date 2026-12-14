import type {SolidRecord} from './destruction';

/** Object and fragment queries should not scale with the number of metres
 * excavated on the island. Track all writes here, including speculative
 * previews, eviction and interpolated poses that bypass applyRecord. */
export class SceneEdits extends Map<string,SolidRecord> {
  readonly objects=new Map<string,SolidRecord>();
  readonly fragments=new Map<string,SolidRecord>();
  groundRevision=0;
  private changes=new Set<(id:string)=>void>();
  watchGround(mark:(id:string)=>void){
    this.changes.add(mark);
    return ()=>{this.changes.delete(mark);};
  }
  private mark(id:string){for(const change of this.changes)change(id);}
  get groundCount(){return this.size-this.objects.size;}
  override set(id:string,r:SolidRecord){
    const old=this.get(id);
    if(old===r)return this;
    if(old?.volume.soil||r.volume.soil)this.groundRevision++;
    if(r.volume.soil)this.objects.delete(id);
    else this.objects.set(id,r);
    if(r.fragmentOf&&!r.removed)this.fragments.set(id,r);
    else if(old?.fragmentOf)this.fragments.delete(id);
    super.set(id,r);
    if(this.changes.size&&(old?.prop.kind==='terrain'||r.prop.kind==='terrain'))this.mark(id);
    return this;
  }
  override delete(id:string){
    const notify=this.changes.size&&this.get(id)?.prop.kind==='terrain';
    if(!super.delete(id))return false;
    if(notify)this.mark(id);
    if(!this.objects.delete(id))this.groundRevision++;
    this.fragments.delete(id);
    return true;
  }
  override clear(){
    if(this.changes.size)for(const [id,r] of this)if(r.prop.kind==='terrain')this.mark(id);
    if(this.groundCount)this.groundRevision++;
    this.fragments.clear();this.objects.clear();super.clear();
  }

  /** Exact swept AABB query on the same one-metre grid as terrainId.
   * Include the previous cell at integer seams, including negative axes. */
  *groundIn(x:number,z:number,radius:number,below:number,above:number){
    const x0=Math.ceil(x-radius)-1,x1=Math.floor(x+radius);
    const y0=Math.ceil(below)-1,y1=Math.floor(above);
    const z0=Math.ceil(z-radius)-1,z1=Math.floor(z+radius);
    if((x1-x0+1)*(y1-y0+1)*(z1-z0+1)>4096){
      // A teleport or a diagnostic sweep should never enumerate empty kilometres.
      for(const r of this.values())if(r.volume.soil&&!r.removed){
        const p=r.prop;
        if(p.x>=x0&&p.x<=x1&&p.y>=y0&&p.y<=y1&&p.z>=z0&&p.z<=z1)yield r;
      }
      return;
    }
    for(let i=x0;i<=x1;i++)for(let j=y0;j<=y1;j++)for(let k=z0;k<=z1;k++){
      const r=this.get(`terrain:${i}:${j}:${k}`);
      if(r?.volume.soil&&!r.removed)yield r;
    }
  }
}
