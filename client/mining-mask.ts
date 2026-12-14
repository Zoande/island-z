import {BASE_CHUNK} from '../shared/mesh';
import type {SolidRecord} from '../shared/destruction';
import type {VolumeRegion} from '../shared/volume';

interface Mine {record:{prop:Pick<SolidRecord['prop'],'x'|'y'|'z'>};prediction?:{regions:VolumeRegion[]}}
const header=3;
function address(x:number,y:number,z:number){
  const n=Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791);
  const a=Math.imul(n^(n>>>16),0x7feb352d);
  return a^(a>>>15);
}

/** One table for every terrain, sun and shelter pass. Each unit cell owns
 * one slot. Only older partial previews need a separate list of bounds. */
export function miningTable(mines:readonly Mine[]){
  const cells=mines.filter(m=>!m.prediction?.regions.length);
  const capacity=2**Math.ceil(Math.log2(Math.max(8,2*cells.length)));
  const partial=mines.reduce((n,m)=>n+(m.prediction?.regions.length??0),0);
  const words=new Int32Array((header+capacity+partial*2)*4);
  const floats=new Float32Array(words.buffer);
  const mask=words[0]=capacity-1;
  words[2]=partial;words[3]=header+capacity;
  const tiles=new Set<string>();
  let cursor=(header+capacity)*4;
  for(const mine of mines){
    const {x,y,z}=mine.record.prop;
    // Include both owners at integer boundaries, for all streaming levels.
    for(let dz=Math.floor((z-.01)/BASE_CHUNK);dz<=Math.floor((z+1)/BASE_CHUNK);dz++)
      for(let dx=Math.floor((x-.01)/BASE_CHUNK);dx<=Math.floor((x+1)/BASE_CHUNK);dx++)
        for(let l=0;l<=7;l++){
          const extent=BASE_CHUNK*2**l;
          const key=Math.floor(dx/2**l)*extent+':'+Math.floor(dz/2**l)*extent+':'+l;
          if(tiles.has(key))break;
          tiles.add(key);
        }
    if(mine.prediction?.regions.length){
      for(const [a,b] of mine.prediction.regions){
        floats.set([x+a[0],y+a[1],z+a[2],0,x+b[0],y+b[1],z+b[2],0],cursor);
        cursor+=8;
      }
    }else{
      let slot=address(x,y,z)&mask,probes=1;
      while(words[(header+slot)*4+3]){
        slot=(slot+1)&mask;
        probes++;
      }
      words[1]=Math.max(words[1],probes);
      words.set([x,y,z,1],(header+slot)*4);
    }
  }
  return {words,tiles};
}

export class MiningMask {
  private snapshot?:ReturnType<typeof miningTable>;
  private revision=-1;
  private group?:GPUBindGroup;
  private buffer?:GPUBuffer;
  get gpuBytes(){return this.buffer?.size??0;}
  get probes(){return this.snapshot?.words[1]??0;}
  forTile(key:string){return this.snapshot?.tiles.has(key)?this.group:undefined;}
  update(device:GPUDevice,layout:GPUBindGroupLayout,revision:number,mines:readonly Mine[],camera:ArrayLike<number>){
    const dirty=this.revision!==revision;
    if(dirty){
      this.revision=revision;
      if(!mines.length){this.dispose();return;}
      this.snapshot=miningTable(mines);
      const size=this.snapshot.words.byteLength;
      if(this.buffer?.size!==size){
        this.buffer?.destroy();
        this.buffer=device.createBuffer({size,label:'Excavated ground mask',usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
        this.group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:this.buffer}}]});
      }
    }
    if(!this.buffer||!this.snapshot)return;
    const {words}=this.snapshot;
    // Preserve sub-metre precision even near the extent of a very large map.
    const offset=new Float32Array(words.buffer,32,4);
    for(let k=0;k<3;k++){
      words[4+k]=Math.floor(camera[k]);
      offset[k]=camera[k]-words[4+k];
    }
    if(dirty)device.queue.writeBuffer(this.buffer,0,words.buffer);
    else device.queue.writeBuffer(this.buffer,16,words.buffer,16,32);
  }
  dispose(){
    this.buffer?.destroy();this.buffer=undefined;this.group=undefined;this.snapshot=undefined;
  }
}

export const maskShader=`
@group(2) @binding(0) var<storage,read> excavated:array<vec4i>;
fn replacedCell(cell:vec3i)->bool {
  let bits=bitcast<vec3u>(cell);
  let n=(bits.x*73856093u)^(bits.y*19349663u)^(bits.z*83492791u);
  let a=(n^(n>>16u))*0x7feb352du;
  let m=u32(excavated[0].x);
  var slot=(a^(a>>15u))&m;
  for(var i=0;i<excavated[0].y;i++){
    let entry=excavated[3u+slot];
    if(entry.w==0){return false;}
    if(all(entry.xyz==cell)){return true;}
    slot=(slot+1u)&m;
  }
  return false;
}
fn minedSkin(relative:vec3f)->bool {
  let p=relative+bitcast<vec4f>(excavated[2]).xyz;
  let origin=excavated[1].xyz;
  let cell=origin+vec3i(floor(p));
  if(replacedCell(cell)){return true;}
  // Exact faces belong to both cells, particularly horizontal strata.
  let edge=p==floor(p);
  if(any(edge)){
    let e=select(vec3i(0),vec3i(1),edge);
    for(var z=0;z<=e.z;z++){for(var y=0;y<=e.y;y++){for(var x=0;x<=e.x;x++){
      if(x+y+z>0 && replacedCell(cell-vec3i(x,y,z))){return true;}
    }}}
  }
  for(var i=0;i<excavated[0].z;i++){
    let j=excavated[0].w+i*2;
    let world=p+vec3f(origin);
    if(all(world>=bitcast<vec4f>(excavated[j]).xyz)&&all(world<=bitcast<vec4f>(excavated[j+1]).xyz)){return true;}
  }
  return false;
}
`;
