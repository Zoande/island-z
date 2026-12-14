import {CANDIDATE_BYTES,INSTANCE_BYTES,INDIRECT_BYTES,SELECTION_BYTES,WORKGROUP_SIZE,
  planSceneryPages,type SceneryPage} from './scenery-pages';
import type { LodBoundary } from './lod';

/** One static transform with patchable root visibility. Every position is relative to the same
 * scene origin as the frame camera and frustum planes. */
export interface GpuSceneryCandidate {
  /** Translation xyz, scale, quaternion xyzw. */
  transform: Float32Array | readonly number[];
  /** Sphere center xyz and radius. */
  sphere: readonly [number, number, number, number];
  /** Prop translation xz, used for the horizontal distance rules. */
  horizontal: readonly [number, number];
  /** Additional view clip cap. Natural candidates still obey the 1000m rule. */
  maxRange: number;
  /** Per-prop range/fade and LOD boundaries, needed for scale-specific models. */
  range?: number;
  boundaries?: readonly LodBoundary[];
  /** Natural props follow the 1000m per-prop and chunk range limits. */
  natural: boolean;
  hidden?: boolean;
  /** Bounds of the source chunk, with its conservative full sphere. */
  chunk?: {
    x: number;
    z: number;
    extent: number;
    sphere: readonly [number, number, number, number];
  };
}

export interface GpuSceneryConfig {
  mode: 'view' | 'shadow';
  /** Mesh LOD index. For tree shadows this is the mesh index after the offset. */
  level: number;
  boundaries: readonly LodBoundary[];
  range: number;
  tree: boolean;
  shadowLodOffset?: number;
  /** Optional horizontal distance bin: lower inclusive, upper exclusive. */
  distanceMin?: number;
  distanceMax?: number;
  indexCount: number;
  firstIndex?: number;
  baseVertex?: number;
}

export interface GpuSceneryFrame {
  camera: readonly [number, number, number];
  /** Six normalized planes, each [a,b,c,d], as returned by frustumPlanes. */
  viewPlanes: Float32Array | readonly number[];
  lightPlanes: Float32Array | readonly number[];
  shadowCasterRange: number;
  naturalRange?: number;
}

export const GPU_SCENERY_CANDIDATE_BYTES = CANDIDATE_BYTES;
export const GPU_SCENERY_INSTANCE_BYTES = INSTANCE_BYTES;
export const GPU_SCENERY_FRAME_BYTES = 224;
const MAX_BOUNDARIES = 3;

export const gpuSceneryCullShader = /* wgsl */ `
struct Frame {
  camera: vec4f,
  viewPlanes: array<vec4f, 6>,
  lightPlanes: array<vec4f, 6>,
  limits: vec4f,
};
struct Config {
  selection: vec4f,  // mode, mesh level, boundary count, tree
  rangeBin: vec4f,   // range, min distance, max distance, shadow LOD offset
  boundaries: array<vec4f, 3>, // fallback distance, width
  offsets: vec4u,     // end of selector range, start of compacted instances
};
struct DrawArgs { indexCount: u32, instanceCount: u32, firstIndex: u32, baseVertex: i32, firstInstance: u32, selector: u32 };
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> candidates: array<u32>;
@group(0) @binding(2) var<storage, read_write> instances: array<u32>;
@group(0) @binding(3) var<storage, read> configs: array<Config>;
@group(0) @binding(4) var<storage, read_write> args: array<DrawArgs>;
@group(0) @binding(5) var<storage, read_write> counts: array<atomic<u32>>;

fn f(word: u32) -> f32 { return bitcast<f32>(word); }
fn planeVisible(planes: ptr<uniform, array<vec4f, 6>>, p: vec3f, radius: f32) -> bool {
  for (var i = 0u; i < 6u; i++) {
    let plane = (*planes)[i];
    if (dot(plane.xyz, p) + plane.w < -radius) { return false; }
  }
  return true;
}
fn lodThreshold(distance: f32, targetLevel: u32, boundaryCount: u32, candidateBase: u32, selector: u32) -> vec2f {
  // Returns threshold and outgoing flag; a negative threshold means this mesh
  // is not one of the active entries for this distance.
  for (var i = 0u; i < boundaryCount; i++) {
    var b = configs[selector].boundaries[i];
    if (f(candidates[candidateBase + 24u]) >= 0.0) {
      b = vec4f(f(candidates[candidateBase + 26u + i * 2u]), f(candidates[candidateBase + 27u + i * 2u]), 0.0, 0.0);
    }
    let start = b.x - b.y * 0.5;
    let end = b.x + b.y * 0.5;
    if (distance < start) {
      return select(vec2f(-1.0, 0.0), vec2f(1.0, 0.0), targetLevel == i);
    }
    if (distance < end) {
      let t = (distance - start) / b.y;
      let s = t * t * (3.0 - 2.0 * t);
      if (targetLevel == i) { return vec2f(s, 1.0); }
      if (targetLevel == i + 1u) { return vec2f(s, 0.0); }
      return vec2f(-1.0, 0.0);
    }
  }
  return select(vec2f(-1.0, 0.0), vec2f(1.0, 0.0), targetLevel == boundaryCount);
}
fn rangeFade(distance: f32, range: f32) -> f32 {
  let t = clamp((range - distance) / max(range * 0.35, 0.000001), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
@compute @workgroup_size(${WORKGROUP_SIZE})
fn cull(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x;
  if (index >= arrayLength(&candidates) / 32u) { return; }
  let base = index * 32u;
  let position = vec3f(f(candidates[base]), f(candidates[base + 1u]), f(candidates[base + 2u]));
  let scale = f(candidates[base + 3u]);
  let q = vec4f(f(candidates[base + 4u]), f(candidates[base + 5u]), f(candidates[base + 6u]), f(candidates[base + 7u]));
  let sphere = vec4f(f(candidates[base + 8u]), f(candidates[base + 9u]), f(candidates[base + 10u]), f(candidates[base + 11u]));
  let horizontal = vec2f(f(candidates[base + 12u]), f(candidates[base + 13u]));
  let maxRange = f(candidates[base + 14u]);
  let flags = candidates[base + 15u];
  if ((flags & 4u) != 0u) { return; }
  let natural = (flags & 1u) != 0u;
  let hasChunk = (flags & 2u) != 0u;
  let distance = length(horizontal - frame.camera.xz);
  if (natural && distance > frame.limits.y) { return; }
  if (hasChunk) {
    let chunkSphere = vec4f(f(candidates[base + 16u]), f(candidates[base + 17u]), f(candidates[base + 18u]), f(candidates[base + 19u]));
    let inChunkView = planeVisible(&frame.viewPlanes, chunkSphere.xyz - frame.camera.xyz, chunkSphere.w);
    let inChunkLight = planeVisible(&frame.lightPlanes, chunkSphere.xyz - frame.camera.xyz, chunkSphere.w);
    if (!inChunkView && !inChunkLight) { return; }
    if (natural) {
      let chunkX = f(candidates[base + 20u]);
      let chunkZ = f(candidates[base + 21u]);
      let extent = f(candidates[base + 22u]);
      let dx = max(max(chunkX - frame.camera.x, 0.0), frame.camera.x - chunkX - extent);
      let dz = max(max(chunkZ - frame.camera.z, 0.0), frame.camera.z - chunkZ - extent);
      if (length(vec2f(dx, dz)) > frame.limits.y) { return; }
    }
  }
  let centerRelative = sphere.xyz - frame.camera.xyz;
  let visible = planeVisible(&frame.viewPlanes, centerRelative, sphere.w);
  let caster = distance < frame.limits.x + sphere.w && planeVisible(&frame.lightPlanes, centerRelative, sphere.w);
  if (!visible && !caster) { return; }
  let first = candidates[base + 25u];
  let end = configs[first].offsets.x;
  for (var selector = first; selector < end; selector++) {
    let config = configs[selector];
    let shadow = config.selection.x > 0.5;
    let tree = config.selection.w > 0.5;
    if (distance < config.rangeBin.y || distance >= config.rangeBin.z) { continue; }
    var propRange = config.rangeBin.x;
    if (f(candidates[base + 23u]) >= 0.0) { propRange = f(candidates[base + 23u]); }
    if (shadow) {
      if (!caster) { continue; }
    } else if (!visible || distance > min(propRange, maxRange)) { continue; }
    var boundaryCount = u32(config.selection.z);
    if (f(candidates[base + 24u]) >= 0.0) { boundaryCount = u32(f(candidates[base + 24u])); }
    let level = u32(config.selection.y) - select(0u, u32(config.rangeBin.w), shadow);
    if (!shadow && tree && level == 3u) { continue; }
    let lod = lodThreshold(distance, level, boundaryCount, base, selector);
    if (lod.x < 0.0) { continue; }
    let fade = select(rangeFade(distance, propRange), 1.0, tree || shadow);
    let slot = config.offsets.y + atomicAdd(&counts[selector], 1u);
    let output = slot * 11u;
    instances[output] = bitcast<u32>(position.x - frame.camera.x);
    instances[output + 1u] = bitcast<u32>(position.y - frame.camera.y);
    instances[output + 2u] = bitcast<u32>(position.z - frame.camera.z);
    instances[output + 3u] = bitcast<u32>(scale);
    instances[output + 4u] = bitcast<u32>(q.x);
    instances[output + 5u] = bitcast<u32>(q.y);
    instances[output + 6u] = bitcast<u32>(q.z);
    instances[output + 7u] = bitcast<u32>(q.w);
    instances[output + 8u] = bitcast<u32>(lod.x);
    instances[output + 9u] = bitcast<u32>(lod.y);
    instances[output + 10u] = bitcast<u32>(fade);
  }
}

// A dispatch boundary makes every selector count available. Give each
// material its own indexed command while retaining a shared instance range.
@compute @workgroup_size(${WORKGROUP_SIZE})
fn commands(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i < arrayLength(&args)) {
    args[i].instanceCount = atomicLoad(&counts[args[i].selector]);
  }
}
`;
/** Alias kept explicit for shader compilation diagnostics and test harnesses. */
export const GPU_SCENERY_SHADER = gpuSceneryCullShader;

export function packGpuSceneryFrame(frame: GpuSceneryFrame): Float32Array {
  if (frame.viewPlanes.length !== 24 || frame.lightPlanes.length !== 24) throw new Error('Scenery frames require six view and light planes');
  const packed = new Float32Array(GPU_SCENERY_FRAME_BYTES / 4);
  packed.set([frame.camera[0], frame.camera[1], frame.camera[2], 0], 0);
  packed.set(frame.viewPlanes, 4);
  packed.set(frame.lightPlanes, 28);
  packed.set([frame.shadowCasterRange, frame.naturalRange ?? 1000, 0, 0], 52);
  return packed;
}

export function createGpuSceneryFrameBuffer(device: GPUDevice): GPUBuffer {
  return device.createBuffer({ label: 'Scenery culling frame', size: GPU_SCENERY_FRAME_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
}

export function writeGpuSceneryFrame(device: GPUDevice, buffer: GPUBuffer, frame: GpuSceneryFrame): void {
  device.queue.writeBuffer(buffer, 0, packGpuSceneryFrame(frame).buffer as ArrayBuffer);
}

function finiteRange(v: number): number { return Number.isFinite(v) ? v : 1e20; }
function packCandidates(values:readonly GpuSceneryCandidate[],words:Uint32Array,first:number,selector:number){
  const floats=new Float32Array(words.buffer);
  for (let i = 0; i < values.length; i++) {
    const c=values[i],at=(first+i)*32;
    words[at+25]=selector;
    if (c.transform.length !== 8) throw new Error(`Scenery candidate ${i} needs an 8-float transform`);
    for (let k = 0; k < 8; k++) floats[at + k] = c.transform[k];
    floats.set(c.sphere, at + 8);
    floats[at + 12] = c.horizontal[0]; floats[at + 13] = c.horizontal[1];
    floats[at + 14] = finiteRange(c.maxRange);
    words[at + 15] = candidateFlags(c);
    if (c.chunk) {
      floats.set(c.chunk.sphere, at + 16);
      floats[at + 20] = c.chunk.x; floats[at + 21] = c.chunk.z; floats[at + 22] = c.chunk.extent;
    }
    floats[at + 23] = c.range === undefined ? -1 : finiteRange(c.range);
    floats[at + 24] = c.boundaries?.length ?? -1;
    if (c.boundaries) {
      if (c.boundaries.length > MAX_BOUNDARIES) throw new Error(`Scenery candidate ${i} has more than ${MAX_BOUNDARIES} LOD boundaries`);
      for (let k = 0; k < c.boundaries.length; k++) {
        floats[at + 26 + k * 2] = c.boundaries[k].distance;
        floats[at + 27 + k * 2] = c.boundaries[k].width;
      }
    }
  }
}

function candidateFlags(c:GpuSceneryCandidate){
  return (c.natural?1:0)|(c.chunk?2:0)|(c.hidden?4:0);
}
function packConfig(c: GpuSceneryConfig,end:number,start:number):Float32Array {
  if (c.boundaries.length > MAX_BOUNDARIES) throw new Error(`Scenery supports at most ${MAX_BOUNDARIES} LOD boundaries per batch`);
  const packed = new Float32Array(24);
  packed.set([c.mode === 'view' ? 0 : 1, c.level, c.boundaries.length, c.tree ? 1 : 0], 0);
  packed.set([finiteRange(c.range), c.distanceMin ?? 0, finiteRange(c.distanceMax ?? Infinity), c.shadowLodOffset ?? 0], 4);
  for (let i = 0; i < c.boundaries.length; i++) packed.set([c.boundaries[i].distance, c.boundaries[i].width, 0, 0], 8 + i * 4);
  new Uint32Array(packed.buffer).set([end,start],20);
  return packed;
}

function assertConfig(c: GpuSceneryConfig): void {
  if (!Number.isInteger(c.level) || c.level < 0) throw new Error('Scenery LOD level must be a nonnegative integer');
  if (!Number.isInteger(c.indexCount) || c.indexCount < 0) throw new Error('Scenery indexCount must be a nonnegative integer');
  if (c.mode === 'shadow' && c.level < (c.shadowLodOffset ?? 0)) throw new Error('Tree shadow mesh LOD precedes the shadow LOD offset');
}

/** A draw is a logical slice of a page. All slices have valid byte offsets
 * after encode, including those sharing a selector with another material. */
export class GpuSceneryBatch {
  instances!:GPUBuffer;
  indirect!:GPUBuffer;
  instanceOffset=0;
  indirectOffset=0;
  readonly capacity:number;
  private disposed=false;
  constructor(private readonly owner:GpuSceneryCuller,public candidates:readonly GpuSceneryCandidate[],
    public config:GpuSceneryConfig,reserveFactor:number,readonly stream:number){
    assertConfig(config);
    const limits=owner.device.limits,max=Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize);
    if(candidates.length*CANDIDATE_BYTES>max||candidates.length>limits.maxComputeWorkgroupsPerDimension*WORKGROUP_SIZE)
      throw Error('Scenery candidates exceed portable GPU limits');
    const reserved=Math.ceil(candidates.length*reserveFactor);
    this.capacity=reserved*INSTANCE_BYTES<=max?reserved:candidates.length;
  }
  get candidateCount(){return this.candidates.length;}
  get estimatedBytes(){return this.capacity*INSTANCE_BYTES+INDIRECT_BYTES+SELECTION_BYTES+4;}
  replace(candidates:readonly GpuSceneryCandidate[],config=this.config){
    if(this.disposed)throw Error('Cannot replace a disposed scenery batch');
    if(candidates.length>this.capacity)throw Error('Replacement exceeds batch capacity; create a new batch');
    assertConfig(config);
    if(config.mode!==this.config.mode||config.level!==this.config.level||config.boundaries.length!==this.config.boundaries.length)
      throw Error('Changing scenery mode, LOD level, or boundary count requires a replacement batch');
    this.candidates=candidates;this.config=config;
    this.owner.invalidate(this.stream);
  }
  encode(encoder:GPUCommandEncoder,frame:GPUBuffer){
    this.owner.encode(encoder,[this],frame);
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.owner.unregister(this);
  }
}

class GpuSceneryPage {
  private buffers:GPUBuffer[]=[];
  private group?:GPUBindGroup;
  private boundFrame?:GPUBuffer;
  private locations=new Map<readonly GpuSceneryCandidate[],number>();
  readonly counters:GPUBuffer;
  readonly candidates:GPUBuffer;
  readonly estimatedBytes:number;
  constructor(private owner:GpuSceneryCuller,readonly plan:SceneryPage<GpuSceneryBatch>){
    const create=(label:string,size:number,usage:number,mappedAtCreation=false)=>{
      const buffer=owner.device.createBuffer({label,size:Math.max(4,size),usage:GPUBufferUsage.STORAGE|usage,mappedAtCreation});
      this.buffers.push(buffer);
      return buffer;
    };
    try{
      const data=this.candidates=create('Scenery transforms',plan.candidates*CANDIDATE_BYTES,GPUBufferUsage.COPY_DST,true);
      const instances=create('Scenery compacted instances',plan.instances*INSTANCE_BYTES,GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_SRC);
      const selectors=create('Scenery visibility rules',plan.selections*SELECTION_BYTES,0,true);
      const indirect=create('Scenery commands',plan.draws*INDIRECT_BYTES,GPUBufferUsage.INDIRECT|GPUBufferUsage.COPY_SRC,true);
      this.counters=create('Scenery visibility counters',plan.selections*4,GPUBufferUsage.COPY_DST);
      const candidates=new Uint32Array(data.getMappedRange()),configs=new Float32Array(selectors.getMappedRange());
      const commands=new Uint32Array(indirect.getMappedRange());
      let first=0,selector=0,instance=0,draw=0;
      for(const source of plan.sources){
        this.locations.set(source.candidates,first);
        packCandidates(source.candidates,candidates,first,selector);
        first+=source.candidates.length;
        const end=selector+source.selections.length;
        for(const selection of source.selections){
          configs.set(packConfig(selection.draws[0].config,end,instance),selector*SELECTION_BYTES/4);
          for(const batch of selection.draws){
            const config=batch.config;
            batch.instances=instances;
            batch.indirect=indirect;
            batch.instanceOffset=instance*INSTANCE_BYTES;
            batch.indirectOffset=draw++*INDIRECT_BYTES;
            commands.set([config.indexCount,0,config.firstIndex??0,config.baseVertex??0,0,selector],batch.indirectOffset/4);
          }
          instance+=selection.capacity;
          selector++;
        }
      }
      data.unmap();selectors.unmap();indirect.unmap();
      this.estimatedBytes=this.buffers.reduce((bytes,b)=>bytes+b.size,0);
    }catch(error){this.dispose();throw error;}
  }
  updateFlags(candidates:readonly GpuSceneryCandidate[],index:number,flags:Uint32Array){
    const first=this.locations.get(candidates);
    if(first!==undefined)this.owner.device.queue.writeBuffer(this.candidates,(first+index)*CANDIDATE_BYTES+60,flags.buffer as ArrayBuffer);
  }
  dispatch(pass:GPUComputePassEncoder,frame:GPUBuffer){
    if(!this.group||this.boundFrame!==frame){
      this.group=this.owner.device.createBindGroup({layout:this.owner.bindGroupLayout,
        entries:[frame,...this.buffers].map((buffer,binding)=>({binding,resource:{buffer}}))});
      this.boundFrame=frame;
    }
    pass.setBindGroup(0,this.group);
    if(this.plan.candidates){
      pass.setPipeline(this.owner.pipeline);
      pass.dispatchWorkgroups(Math.ceil(this.plan.candidates/WORKGROUP_SIZE));
    }
    pass.setPipeline(this.owner.commands);
    pass.dispatchWorkgroups(Math.ceil(this.plan.draws/WORKGROUP_SIZE));
  }
  dispose(){for(const buffer of this.buffers)buffer.destroy();}
}

interface StreamPages {batches:GpuSceneryBatch[];pages:GpuSceneryPage[]}

export class GpuSceneryCuller {
  private batches=new Set<GpuSceneryBatch>();
  private streams=new Map<number,StreamPages>();
  private flags=new Uint32Array(1);
  private lastBatches?:readonly GpuSceneryBatch[];
  private pages:GpuSceneryPage[]=[];
  private constructor(readonly device:GPUDevice,readonly bindGroupLayout:GPUBindGroupLayout,
    readonly pipeline:GPUComputePipeline,readonly commands:GPUComputePipeline){}

  static async create(device:GPUDevice):Promise<GpuSceneryCuller>{
    const module=device.createShaderModule({label:'Scenery candidate culling',code:gpuSceneryCullShader});
    const types:GPUBufferBindingType[]=['uniform','read-only-storage','storage','read-only-storage','storage','storage'];
    const bindGroupLayout=device.createBindGroupLayout({entries:types.map((type,binding)=>({
      binding,visibility:GPUShaderStage.COMPUTE,buffer:{type}
    }))});
    const layout=device.createPipelineLayout({bindGroupLayouts:[bindGroupLayout]});
    const compile=(entryPoint:string)=>device.createComputePipelineAsync({
      label:'Scenery '+entryPoint,layout,compute:{module,entryPoint}
    });
    const [pipeline,commands]=await Promise.all([compile('cull'),compile('commands')]);
    return new GpuSceneryCuller(device,bindGroupLayout,pipeline,commands);
  }
  createBatch(candidates:readonly GpuSceneryCandidate[],config:GpuSceneryConfig,reserveFactor=1.2,stream=0){
    if(!Number.isFinite(reserveFactor)||reserveFactor<1)throw Error('Scenery output reserve factor must be finite and at least 1');
    const batch=new GpuSceneryBatch(this,candidates,config,reserveFactor,stream);
    this.batches.add(batch);
    return batch;
  }
  invalidate(stream:number){
    const previous=this.streams.get(stream);
    if(!previous)return;
    for(const page of previous.pages)page.dispose();
    this.streams.delete(stream);
    this.lastBatches=undefined;
    this.pages=[];
  }
  private prepare(batches:readonly GpuSceneryBatch[]){
    if(this.lastBatches===batches)return;
    const groups=new Map<number,GpuSceneryBatch[]>();
    for(const b of batches){
      if(!this.batches.has(b))throw Error('Cannot encode an unknown or disposed scenery batch');
      const list=groups.get(b.stream);
      if(list)list.push(b);else groups.set(b.stream,[b]);
    }
    for(const stream of this.streams.keys())if(!groups.has(stream))this.invalidate(stream);
    for(const [stream,list]of groups){
      const old=this.streams.get(stream);
      if(old&&old.batches.length===list.length&&list.every((b,i)=>old.batches[i]===b))continue;
      this.invalidate(stream);
      const pages:GpuSceneryPage[]=[];
      try{
        for(const plan of planSceneryPages(list,this.device.limits))pages.push(new GpuSceneryPage(this,plan));
      }catch(error){for(const page of pages)page.dispose();throw error;}
      this.streams.set(stream,{batches:list,pages});
    }
    this.pages=[...this.streams.values()].flatMap(stream=>stream.pages);
    this.lastBatches=batches;
  }
  /** One count reset per page, then two dispatches irrespective of how
   * many meshes use that page. Buildings and landscape rebuild separately. */
  encode(encoder:GPUCommandEncoder,batches:readonly GpuSceneryBatch[],frame:GPUBuffer,timestampWrites?:GPUComputePassTimestampWrites){
    if(!batches.length&&!timestampWrites)return;
    if(batches.length){
      this.prepare(batches);
      for(const page of this.pages)encoder.clearBuffer(page.counters);
    }
    const pass=encoder.beginComputePass({label:'Cull scenery candidates',timestampWrites});
    if(batches.length)for(const page of this.pages)page.dispatch(pass,frame);
    pass.end();
  }
  setHidden(candidates:readonly GpuSceneryCandidate[],index:number,hidden:boolean){
    const c=candidates[index];
    if(!!c.hidden===hidden)return;
    c.hidden=hidden;
    this.flags[0]=candidateFlags(c);
    for(const stream of this.streams.values())for(const page of stream.pages)page.updateFlags(candidates,index,this.flags);
  }
  unregister(batch:GpuSceneryBatch){this.batches.delete(batch);this.invalidate(batch.stream);}
  get estimatedBytes(){return this.pages.reduce((bytes,p)=>bytes+p.estimatedBytes,0);}
  get stats(){
    let candidates=0,selections=0,draws=0,dispatches=0;
    for(const {plan}of this.pages){
      candidates+=plan.candidates;selections+=plan.selections;draws+=plan.draws;
      dispatches+=plan.candidates?2:1;
    }
    return {candidates,selections,draws,dispatches,pages:this.pages.length};
  }
  dispose(){
    for(const batch of this.batches)batch.dispose();
    this.batches.clear();
  }
}

function visible(planes: ArrayLike<number>, x: number, y: number, z: number, radius: number): boolean {
  for (let i = 0; i < 6; i++) {
    const at = i * 4;
    if (planes[at] * x + planes[at + 1] * y + planes[at + 2] * z + planes[at + 3] < -radius) return false;
  }
  return true;
}
function selectedLod(distance: number, boundaries: readonly LodBoundary[], level: number): { threshold: number; outgoing: number } | null {
  for (let i = 0; i < boundaries.length; i++) {
    const b = boundaries[i], start = b.distance - b.width / 2, end = b.distance + b.width / 2;
    if (distance < start) return level === i ? { threshold: 1, outgoing: 0 } : null;
    if (distance < end) {
      const t = (distance - start) / b.width, s = t * t * (3 - 2 * t);
      if (level === i) return { threshold: s, outgoing: 1 };
      if (level === i + 1) return { threshold: s, outgoing: 0 };
      return null;
    }
  }
  return level === boundaries.length ? { threshold: 1, outgoing: 0 } : null;
}

/** Exact CPU reference for differential checks. GPU output order is atomic and unspecified. */
export function gpuSceneryReference(candidates: readonly GpuSceneryCandidate[], config: GpuSceneryConfig, frame: GpuSceneryFrame): { index: number; record: Float32Array }[] {
  assertConfig(config);
  const results: { index: number; record: Float32Array }[] = [];
  const minDistance = config.distanceMin ?? 0, maxDistance = config.distanceMax ?? Infinity;
  for (let index = 0; index < candidates.length; index++) {
    const c = candidates[index], [x, y, z, scale, qx, qy, qz, qw] = c.transform;
    if(c.hidden)continue;
    const distance = Math.hypot(c.horizontal[0] - frame.camera[0], c.horizontal[1] - frame.camera[2]);
    if (distance < minDistance || distance >= maxDistance) continue;
    if (c.natural && distance > (frame.naturalRange ?? 1000)) continue;
    const propRange = c.range ?? config.range;
    if (config.mode === 'view' && distance > Math.min(propRange, c.maxRange)) continue;
    if (config.mode === 'shadow' && distance >= frame.shadowCasterRange + c.sphere[3]) continue;
    if (c.chunk) {
      const s = c.chunk.sphere, cx = s[0] - frame.camera[0], cy = s[1] - frame.camera[1], cz = s[2] - frame.camera[2];
      if (!visible(frame.viewPlanes, cx, cy, cz, s[3]) && !visible(frame.lightPlanes, cx, cy, cz, s[3])) continue;
      if (c.natural) {
        const dx = Math.max(c.chunk.x - frame.camera[0], 0, frame.camera[0] - c.chunk.x - c.chunk.extent);
        const dz = Math.max(c.chunk.z - frame.camera[2], 0, frame.camera[2] - c.chunk.z - c.chunk.extent);
        if (Math.hypot(dx, dz) > (frame.naturalRange ?? 1000)) continue;
      }
    }
    const sx = c.sphere[0] - frame.camera[0], sy = c.sphere[1] - frame.camera[1], sz = c.sphere[2] - frame.camera[2], radius = c.sphere[3];
    const inView = visible(frame.viewPlanes, sx, sy, sz, radius);
    const caster = distance < frame.shadowCasterRange + radius && visible(frame.lightPlanes, sx, sy, sz, radius);
    if (config.mode === 'view' ? !inView : !caster) continue;
    const offset = config.mode === 'shadow' ? config.shadowLodOffset ?? 0 : 0;
    const selectorLevel = config.level - offset;
    const lod = selectedLod(distance, c.boundaries ?? config.boundaries, selectorLevel);
    if (!lod || config.mode === 'view' && config.tree && selectorLevel === 3) continue;
    const t = Math.max(0, Math.min(1, (propRange - distance) / Math.max(propRange * 0.35, 1e-6)));
    const fade = config.mode === 'shadow' || config.tree ? 1 : t * t * (3 - 2 * t);
    results.push({ index, record: new Float32Array([x - frame.camera[0], y - frame.camera[1], z - frame.camera[2], scale, qx, qy, qz, qw, lod.threshold, lod.outgoing, fade]) });
  }
  return results;
}
