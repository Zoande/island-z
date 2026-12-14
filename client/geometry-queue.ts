import type {SolidRecord} from '../shared/destruction';

interface Job {record:SolidRecord;score:number;slot:number;order:number}
const before=(a:Job,b:Job)=>a.score<b.score||a.score===b.score&&a.order<b.order;

/** One indexed heap entry per pending solid. A page may enqueue thousands
 * of cells. Taking six at a time must not scan all remaining cells each time. */
export class GeometryQueue {
  private entries=new Map<string,Job>();
  private heap:Job[]=[];
  private x=Infinity;
  private z=Infinity;
  private order=0;
  get size(){return this.heap.length;}
  has(id:string){return this.entries.has(id);}
  keys(){return this.entries.keys();}
  clear(){this.entries.clear();this.heap.length=0;this.order=0;}
  private distance(record:SolidRecord){
    const p=record.pose?.position;
    return ((p?.[0]??record.prop.x)-this.x)**2+((p?.[2]??record.prop.z)-this.z)**2;
  }
  private swap(a:Job,b:Job){
    const slot=a.slot;
    this.heap[slot]=b;
    this.heap[b.slot]=a;
    a.slot=b.slot;b.slot=slot;
  }
  private up(job:Job){
    while(job.slot){
      const parent=this.heap[(job.slot-1)>>1];
      if(!before(job,parent))return;
      this.swap(job,parent);
    }
  }
  private down(job:Job){
    while(true){
      const a=this.heap[job.slot*2+1],b=this.heap[job.slot*2+2];
      if(!a)return;
      const best=b&&before(b,a)?b:a;
      if(!before(best,job))return;
      this.swap(best,job);
    }
  }
  set(id:string,record:SolidRecord){
    const old=this.entries.get(id),score=this.distance(record);
    if(old){
      old.record=record;
      const previous=old.score;
      old.score=score;
      if(score<previous)this.up(old);
      else if(score>previous)this.down(old);
    }else{
      const job={record,score,order:this.order++,slot:this.heap.length};
      this.heap.push(job);this.entries.set(id,job);
      this.up(job);
    }
  }
  delete(id:string){
    const job=this.entries.get(id);
    if(!job)return false;
    this.entries.delete(id);
    const last=this.heap.pop()!;
    if(job!==last){
      this.heap[job.slot]=last;last.slot=job.slot;
      if(before(last,job))this.up(last);
      else this.down(last);
    }
    return true;
  }
  take(camera:ArrayLike<number>,priority:Iterable<string>,limit=6){
    if((camera[0]-this.x)**2+(camera[2]-this.z)**2>=4){
      this.x=camera[0];this.z=camera[2];
      for(const entry of this.heap)entry.score=this.distance(entry.record);
      for(let i=(this.heap.length>>1)-1;i>=0;i--)this.down(this.heap[i]);
    }
    const result:SolidRecord[]=[];
    const next=(job:Job)=>{
      result.push(job.record);
      this.delete(job.record.id);
      return result.length===limit||!job.record.volume.soil;
    };
    for(const id of priority){
      const job=this.entries.get(id);
      if(!job)continue;
      if(result.length&&!job.record.volume.soil)return result;
      if(next(job))return result;
    }
    while(this.heap.length){
      const job=this.heap[0];
      if(result.length&&!job.record.volume.soil)break;
      if(next(job))break;
    }
    return result;
  }
}
