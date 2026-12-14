import type {SolidRecord} from '../shared/destruction';
import type {VolumeMesh} from '../shared/volume';
import type {Point3} from '../shared/rocks';
import {VERTEX_FLOATS} from '../shared/mesh';

// Four metres keeps an actively dug area cheap to repack while adjoining
// one-metre cells share one draw, one transform and one frustum test.
const width=4;
const half=width/2;
export const groundBatchRadius=Math.sqrt(3)*half;
export const groundView=144;
interface Cell {record:SolidRecord;geometry:VolumeMesh[]}
interface Mesh {
  vertex:GPUBuffer;index:GPUBuffer;indexFormat:GPUIndexFormat;count:number;material:string;
}
interface Group {
  origin:Point3;cells:Map<string,Cell>;dirty:boolean;active:boolean;
  mesh?:Mesh;instance?:GPUBuffer;
}
interface Draw {mesh:Mesh;instance:GPUBuffer;x:number;y:number;z:number}

/** Copy one local block. Never mutate the worker output: reconciliation may
 * have to restore a previous mesh after a speculative fill is rejected. */
export function combineGround(cells:Iterable<Cell>,origin:Point3):VolumeMesh|undefined{
  const members=Array.from(cells);
  let length=0,count=0;
  for(const {geometry} of members)for(const mesh of geometry){
    length+=mesh.vertices.length;count+=mesh.indices.length;
  }
  if(!count)return;
  const vertices=new Float32Array(length),indices=new Uint32Array(count);
  let start=0,corner=0;
  for(const {record,geometry} of members){
    const p=record.prop,x=p.x-origin[0],y=p.y-origin[1],z=p.z-origin[2];
    for(const mesh of geometry){
      vertices.set(mesh.vertices,start);
      const end=start+mesh.vertices.length;
      for(let i=start;i<end;i+=VERTEX_FLOATS){
        vertices[i]+=x;vertices[i+1]+=y;vertices[i+2]+=z;
      }
      const offset=start/VERTEX_FLOATS;
      for(let j=0;j<mesh.indices.length;j++)indices[corner++]=mesh.indices[j]+offset;
      start=end;
    }
  }
  return {material:'terrain',vertices,indices};
}

function release(group:Group){
  group.mesh?.vertex.destroy();group.mesh?.index.destroy();group.instance?.destroy();
  group.mesh=undefined;group.instance=undefined;
}

export class GroundBatches {
  private buckets=new Map<string,Group>();
  private owners=new Map<string,string>();
  private transform=new Float32Array([0,0,0,1,0,0,0,1]);
  private dirty=false;
  readonly visible:Cell[]=[];
  readonly draws:Draw[]=[];
  revision=0;
  get gpuBytes(){
    let n=0;
    for(const b of this.buckets.values())if(b.mesh)n+=b.mesh.vertex.size+b.mesh.index.size+b.instance!.size;
    return n;
  }
  set(record:SolidRecord,geometry:VolumeMesh[]){
    const {x,y,z}=record.prop;
    const origin=[x,y,z].map(v=>Math.floor(v/width)*width) as Point3;
    const id=origin.join(':');
    let group=this.buckets.get(id);
    if(!group){
      group={origin,cells:new Map(),dirty:true,active:false};
      this.buckets.set(id,group);
    }
    const previous=group.cells.get(record.id);
    if(previous?.record===record&&previous.geometry===geometry)return;
    group.cells.set(record.id,{record,geometry});
    this.owners.set(record.id,id);group.dirty=true;this.dirty=true;
  }
  remove(id:string){
    const key=this.owners.get(id);
    if(key===undefined)return false;
    const group=this.buckets.get(key)!;
    this.owners.delete(id);group.cells.delete(id);group.dirty=true;this.dirty=true;
    if(!group.cells.size){release(group);this.buckets.delete(key);}
    return true;
  }
  prepare(device:GPUDevice,camera:ArrayLike<number>,distance:number,upload:(data:VolumeMesh)=>Mesh){
    this.draws.length=0;
    const range=Math.min(distance,groundView);
    for(const group of this.buckets.values()){
      const x=group.origin[0]-camera[0],y=group.origin[1]-camera[1],z=group.origin[2]-camera[2];
      // The unedited terrain becomes coarser around 170 m. Switch its clip
      // and the replacement at the same time and avoid thrashing at the edge.
      const radius=range+(group.active?12:0);
      if((x+half)**2+(z+half)**2>radius*radius){
        if(group.active){group.active=false;this.dirty=true;release(group);}
        continue;
      }
      if(!group.active||group.dirty){
        this.dirty=true;group.active=true;group.dirty=false;
        const data=combineGround(group.cells.values(),group.origin);
        if(data){
          const replacement=upload(data);
          group.mesh?.vertex.destroy();group.mesh?.index.destroy();
          group.mesh=replacement;
          group.instance??=device.createBuffer({label:'Excavated ground block',size:32,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
        }else release(group);
      }
      if(!group.mesh)continue;
      this.transform[0]=x;this.transform[1]=y;this.transform[2]=z;
      device.queue.writeBuffer(group.instance!,0,this.transform);
      this.draws.push({mesh:group.mesh,instance:group.instance!,x:x+half,y:y+half,z:z+half});
    }
    if(this.dirty){
      this.visible.length=0;
      for(const group of this.buckets.values())if(group.active){
        // Empty cells cut holes in the original skin too.
        for(const cell of group.cells.values())this.visible.push(cell);
      }
      this.revision++;this.dirty=false;
    }
  }
  dispose(){
    for(const group of this.buckets.values())release(group);
    this.buckets.clear();this.owners.clear();this.visible.length=0;this.draws.length=0;
  }
}
