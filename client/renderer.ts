import {terrainVertices,terrainLayout} from './terrain-vertices';
import {GroundBatches,groundBatchRadius} from './ground-batches';
import {MiningMask} from './mining-mask';
import {windfalls} from '../shared/windfall';
import {boxColliders} from '../shared/build-parts';
import {rainShader} from './rain';
import {skyColumn,COVER_SIZE,COVER_RADIUS} from './shelter';
import {rockSkin} from './rock-skin';
import {restEye} from '../shared/rest';
import {poseKit} from '../shared/access';
import {PlantRoots,uprooted} from './plant-roots';
import {groundCover,understorey} from '../shared/flora';
import {coverGeometry,shrubGeometry} from './understorey';
import {forestGeometry,windfallGeometry} from './tree-geometry';
import {isTreeKind,forestSpecies,forestVariants,treeSpecies} from '../shared/species';
import {kitGeometry} from './joinery-geometry';
import {WorkEffects,chipLimit} from './work-effects';
import {toolGeometry,chipGeometry} from './tool-geometry';
import type {Resource} from '../shared/inventory';
import {SoftwarePresent} from './software-present';
import {SurvivorAnimation} from './player-geometry';
import {survivorGeometry,crewColors} from './survivor-geometry';
import type {RemotePlayer} from './remote-player-timeline';
import {naturalId,quaternion,worldPoint,toolMode,carvedSurface,sameSolidVolume,type SolidRecord} from '../shared/destruction';
import {isTimber,timberRegions} from '../shared/timber';
import {stemSkin,survivingFoliage} from './damaged-foliage';
import {headBlur,HeadInjuryPerception} from './head-injury';
import {wallContains} from '../shared/wall-collision';
import {meshVolumeRegion,mergeVolumeRegions,type VolumeMesh,type VolumeRegion} from '../shared/volume';
import {weather} from '../shared/climate';
import {sunCascade} from './sun-cascade';
import {CHARACTER} from '../shared/character';
import type { WorldConfig } from '../shared/config';
import { BASE_CHUNK, VERTEX_FLOATS, type ChunkData } from '../shared/mesh';
import type { Prop } from '../shared/world';
import { WorldGenerator } from '../shared/world';
import {gradedChunk} from '../shared/build-terrain';
import { rockPoints, FIRST_STRATUM, ROCK_VARIANTS, type Point3 } from '../shared/rocks';
import { surfaceOnMesh, surfaceFromTiles, orientation, embeddedRockHeight } from '../shared/placement';
import type { PlayerCamera } from './camera';
import type { CharacterCollider } from '../shared/character';
import type { MeshSurface } from '../shared/placement';
import { playerCollider } from './player-colliders';
import { grassMesh, oceanMesh, rockMesh,compactVertices,compactIndices, type GeometryData } from './geometry';
import { loadGLB } from './glb';
import { common,sceneShader,minedSceneShader,sceneryShader,predictedSceneryShader,impostorBakeShader, skyShader, waterShader, postShader,buildPreviewShader } from './shaders';
import {cladWall} from './wall-geometry';
import {torchGeometry} from './torch-geometry';
import {mergeGeometry,slabGeometry,wallTorchGeometry,campfireFlames} from './catalogue-geometry';
import {daylightLighting,shadowDirection} from '../shared/daylight';
import {LIGHTING_FLOATS,packLighting} from './lighting';
import {objectRegistry} from '../shared/object-registry';
import type {BuildScene} from '../shared/build-scene';
import type { TerrainStream } from './streaming';
import { FrameProfiler,GpuProfiler } from './performance';
import {TreeImpostors,impostorMesh,impostorShader,modelBounds,type ModelBounds} from './impostors';
import {frustumPlanes,sphereInFrustum,indexChunkNeighborhoods} from './culling';
import {lodEntries,rangeFade,type LodBoundary} from './lod';
import {GpuSceneryCuller,createGpuSceneryFrameBuffer,writeGpuSceneryFrame,type GpuSceneryBatch,type GpuSceneryCandidate,type GpuSceneryConfig} from './gpu-scenery';
import {qualities,type Quality,type QualitySettings} from './quality';

interface Mesh { vertex: GPUBuffer; index: GPUBuffer; indexFormat:GPUIndexFormat; count: number; material: string;borrowed?:boolean;clipGroup?:GPUBindGroup }
interface DamageDraw {skinBuffer?:GPUBuffer;terrainInstance?:GPUBuffer;record:SolidRecord;meshes:Mesh[];lods:Mesh[][];owns:boolean;prediction?:{base?:DamageDraw;regions:VolumeRegion[];signature:string;buffer:GPUBuffer}}
interface Resident { data: ChunkData; mesh: Mesh; water?: Mesh; instance: GPUBuffer; lastUsed: number; seam?: string; placedProps?: Prop[]; colliders?:CharacterCollider[]; surfaceVertices?: Float32Array; support?: string;renderBounds?:[number,number] }
interface Batch { mesh: Mesh; buffer: GPUBuffer; capacity: number; instances: Float32Array; count:number; shadow:boolean;nearest:number }
interface GpuSceneryDraw {mesh:Mesh;batch:GpuSceneryBatch;shadow:boolean;bin:number;level:number;group:string}
interface PropRenderInfo {tree:boolean;radius:number;centerY:number;range:number;boundaries:LodBoundary[];shadowBoundaries:LodBoundary[];meshes:Mesh[][]}
const vertexLayout: GPUVertexBufferLayout = { arrayStride: VERTEX_FLOATS * 4, attributes: [
  { shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' },
  { shaderLocation: 2, offset: 24, format: 'float32x2' }, { shaderLocation: 3, offset: 32, format: 'float32x4' },
  { shaderLocation: 6, offset: 48, format: 'float32x4' },
] };
const instanceLayout: GPUVertexBufferLayout = { arrayStride: 32, stepMode: 'instance', attributes: [
  { shaderLocation: 4, offset: 0, format: 'float32x4' }, { shaderLocation: 5, offset: 16, format: 'float32x4' },
] };
const sceneryLayout:GPUVertexBufferLayout={arrayStride:32,attributes:[...vertexLayout.attributes].filter(a=>a.shaderLocation!==3&&a.shaderLocation!==6)};
const sceneryInstanceLayout:GPUVertexBufferLayout={arrayStride:44,stepMode:'instance',attributes:[...instanceLayout.attributes,{shaderLocation:7,offset:32,format:'float32x3'}]};

export class IslandRenderer {
  readonly profiler=new FrameProfiler(()=>({quality:this.quality,width:this.size[0],height:this.size[1],estimatedGpuBytes:this.estimatedGpuBytes,...this.resources}));
  private gpuProfiler?:GpuProfiler;
  readonly chunks = new Map<string, Resident>();
  readonly errors: string[] = [];
  readonly textures: GPUTexture[] = [];
  readonly materials = new Map<string, GPUBindGroup>();
  readonly meshes = new Map<string, Mesh[]>();
  readonly batches = new Map<Mesh, Batch>();
  private nearBatches=new Map<Mesh,Batch>();
  private middleBatches=new Map<Mesh,Batch>();
  frontToBack=true;
  /** CPU control path remains available for visual comparison and diagnostics. */
  gpuCullingEnabled=true;
  private gpuCuller?:GpuSceneryCuller;
  private gpuFrame?:GPUBuffer;
  private gpuOrigin:Point3=[NaN,0,NaN];
  private gpuNaturalSignature='';private gpuBuiltSignature='';
  private gpuNaturalDraws:GpuSceneryDraw[]=[];private gpuBuiltDraws:GpuSceneryDraw[]=[];
  private gpuActive=false;private gpuDraws:GpuSceneryDraw[]=[];private gpuBatches:GpuSceneryBatch[]=[];
  private gpuRebuilds=0;
  private gpuStatsBusy=false;private gpuStatsBuffer?:GPUBuffer;
  private gpuStats={view:0,shadow:0,viewTriangles:0,shadowTriangles:0,frame:-1};

  private viewBatchGroups=[this.nearBatches,this.middleBatches,this.batches];
  private farBatches=new Map<Mesh,Batch>();
  private farChunks=new WeakMap<Prop[],Map<Mesh,{props:Prop[];values:Float32Array}>>();
  private farSignature='';
  private farOrigin=[0,0];
  private farUniform!:GPUBuffer;
  private farGroup!:GPUBindGroup;
  private coverBatches=new Map<Mesh,Batch>();
  private coverUniform!:GPUBuffer;
  private coverFrame!:GPUBindGroup;
  private shelterMap!:GPUTexture;
  private coverSignature='';
  private coverRefreshes=0;
  private detailBatches=new Map<Mesh,Batch>();
  private detailUniform!:GPUBuffer;
  private detailFrame!:GPUBindGroup;
  private detailShadow!:GPUTexture;
  private detailSignature='';
  private detailTime=-Infinity;
  private shadowPoseRevision=0;
  private shadowBatches=new Map<Mesh,Batch>();
  private propInstances=new WeakMap<Prop,Float32Array>();
  private propRenderInfo=new WeakMap<Prop,PropRenderInfo>();
  private propInfoSignature='';
  private modelBounds=new Map<string,ModelBounds>();
  private impostors!:TreeImpostors;
  private impostorPipeline!:GPURenderPipeline;
  private frameLayout!:GPUBindGroupLayout;
  private editObservers:((now:number)=>void)[]=[];
  /** Resolve once on the render thread after submitting the next frame.
   * This is a CPU queue submission, not a GPU fence or display timestamp. */
  observeEditSubmission(records:SolidRecord[],done:(submitted:boolean,time:number)=>void){
    this.editObservers.push(now=>{
      const submitted=records.every(r=>{
        const current=r.volume.soil?this.groundBatches.visible.find(c=>c.record.id===r.id)?.record:this.damaged.get(r.id)?.record;
        return !!current&&!!current.removed===!!r.removed&&current.opening===r.opening&&sameSolidVolume(r,current);
      });
      done(submitted,now);
    });
  }
  private reportEditSubmissions(){
    if(!this.editObservers.length)return;
    const now=performance.now();
    for(const observe of this.editObservers.splice(0))observe(now);
  }
  private readonly groundBatches=new GroundBatches();
  private readonly groundMask=new MiningMask();
  private damaged=new Map<string,DamageDraw>();private treeGeometry=new Map<string,GeometryData[]>();private damageVisibility='';private damageVisibilityRevision='';private damageGeometryRevision=0;
  private scenerySignature='';
  private visibleBatches:Batch[]=[];
  private crew=new SurvivorAnimation();
  private crewBatches=new Map<Mesh,Batch>();
  remotePlayers:RemotePlayer[]=[];private labels=new Map<string,HTMLElement>();
  buildScene?:BuildScene;
  private perception?:HeadInjuryPerception;private visionBlur=-1;
  buildPreview:{prop:Prop;valid:boolean;motion:number}|null=null;
  private previewPipeline!:GPURenderPipeline;
  readonly work=new WorkEffects();
  private toolInstance!:GPUBuffer;
  private chipInstances=new Map<Resource,GPUBuffer>();
  private previewInstance!:GPUBuffer;private previewUniform!:GPUBuffer;private previewGroup!:GPUBindGroup;
  private casterBatches:Batch[]=[];
  quality: Quality = 'low'; daylightHour = 9;islandAge=0;conditions=weather(0,0);
  private lightingUniform!:GPUBuffer;private lightingValues=new Float32Array(LIGHTING_FLOATS);
  activePointLights=0;
  drawCalls = 0; triangles = 0; frameNumber = 0;
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  software?:SoftwarePresent;
  private format!: GPUTextureFormat;
  private uniform!: GPUBuffer;
  private postUniform!:GPUBuffer;
  private uniformValues = new Float32Array(64);
  private postValues = new Float32Array(4);
  private instanceValues = new Float32Array(8);
  private cachedDrawChunks:Resident[]=[];
  private frameGroup!: GPUBindGroup;
  private frameOnly!: GPUBindGroup;
  private materialLayout!: GPUBindGroupLayout;
  private scenePipeline!: GPURenderPipeline;
  private minedPipeline!:GPURenderPipeline;private minedShadowPipeline!:GPURenderPipeline;
  private heldPipeline!:GPURenderPipeline;
  private sceneryPipeline!:GPURenderPipeline;
  private editLayout!:GPUBindGroupLayout;private editPipelines!:Record<string,GPURenderPipeline>;
  readonly predictionTimings:{id:string;revision:number;milliseconds:number;meshMs:number;uploadMs:number;stages:number[];frame:number}[]=[];
  private sceneryDepthPipeline!:GPURenderPipeline;
  private sceneryEqualPipeline!:GPURenderPipeline;
  depthPrepass=true;
  private sceneryShadowPipeline!:GPURenderPipeline;
  private shadowPipeline!: GPURenderPipeline;
  private skyPipeline!: GPURenderPipeline;
  private rainPipeline!:GPURenderPipeline;
  private waterPipeline!: GPURenderPipeline;
  private postPipeline!: GPURenderPipeline;
  private shadowTexture!: GPUTexture;
  private staticShadowTexture!:GPUTexture;
  private staticShadowSignature='';
  private shadowSize=0;
  cacheStaticShadows=true;
  private drawKeyRevision='';
  private cachedDrawKeys:string[]=[];
  private targets: GPUTexture[] = [];
  private opaque!: GPUTexture;
  private depth!: GPUTexture;
  private waterDepth!: GPUTexture;
  private composite!: GPUTexture;
  private waterGroup!: GPUBindGroup;
  private postGroup!: GPUBindGroup;
  private waterLayout!: GPUBindGroupLayout;
  private postLayout!: GPUBindGroupLayout;
  private waterMesh!: Mesh;
  private oceanInstance!: GPUBuffer;
  private size = [0, 0];
  private materialUniforms: GPUBuffer[] = [];
  private disposed = false;
  private world: WorldGenerator;
  private rockShapes: Point3[][];
  private collisionTiles=new Map<string,Resident>();
  private topologySignature='';
  private topologyRevision=0;
  private instancePosition=[NaN,NaN,NaN];
  onFatal: (message: string) => void = () => {};
  constructor(readonly canvas: HTMLCanvasElement, readonly config: WorldConfig,world?:WorldGenerator) {
    this.world = world??new WorldGenerator(config); this.rockShapes = Array.from({ length: ROCK_VARIANTS }, (_, i) => rockPoints(config.seed, i));
  }
  get distance() { return qualities[this.quality].distance; }
  collisionSurface(x:number,z:number):MeshSurface|null {
    const key=`${Math.floor(x/BASE_CHUNK)*BASE_CHUNK}:${Math.floor(z/BASE_CHUNK)*BASE_CHUNK}:0`;
    const tile=this.collisionTiles.get(key);
    return tile?.surfaceVertices?surfaceOnMesh(tile.data,tile.surfaceVertices,x,z):null;
  }
  playerColliders(x:number,z:number):CharacterCollider[] {
    const result:CharacterCollider[]=[];
    for(const tile of this.collisionTiles.values()) {
      if(tile.data.x>x+32||tile.data.x+BASE_CHUNK<x-32||tile.data.z>z+32||tile.data.z+BASE_CHUNK<z-32)continue;
      for(const collider of tile.colliders??[])if(!(collider as CharacterCollider&{solidId?:string}).solidId||!this.buildScene?.edits.get((collider as CharacterCollider&{solidId?:string}).solidId!)?.removed&&!this.buildScene?.editedCollisionReady.has((collider as CharacterCollider&{solidId?:string}).solidId!))if(Math.hypot(collider.x-x,collider.z-z)<12+collider.radius)result.push(collider);
    }
    result.push(...this.buildScene?.colliders(x,z)??[]);
    return result;
  }
  get resources() { return { groundCells:this.groundBatches.visible.length,groundDraws:this.groundBatches.draws.length,groundBytes:this.groundBatches.gpuBytes,miningProbes:this.groundMask.probes,maskBytes:this.groundMask.gpuBytes, coverRefreshes:this.coverRefreshes,chunks: this.chunks.size, textures: this.textures.length + this.targets.length + 4+(this.impostors?2:0), instanceBatches: this.viewBatchGroups.reduce((n,m)=>n+m.size,0)+this.shadowBatches.size+this.crewBatches.size+this.detailBatches.size+this.farBatches.size+this.gpuNaturalDraws.length+this.gpuBuiltDraws.length, drawCalls: this.drawCalls, triangles: this.triangles,
    sceneryInstances:this.visibleBatches.reduce((n,b)=>n+b.count,0)+(this.gpuActive?this.gpuStats.view:0),distantTreeInstances:[...this.farBatches.values()].reduce((n,b)=>n+b.count,0),shadowInstances:this.casterBatches.reduce((n,b)=>n+b.count,0)+(this.gpuActive?this.gpuStats.shadow:0),
    sceneSceneryTriangles:this.visibleBatches.reduce((n,b)=>n+b.count*b.mesh.count/3,0)+(this.gpuActive?this.gpuStats.viewTriangles:0),shadowSceneryTriangles:this.casterBatches.reduce((n,b)=>n+b.count*b.mesh.count/3,0)+(this.gpuActive?this.gpuStats.shadowTriangles:0),pointLights:this.activePointLights,damagedObjects:this.damaged.size,gpuCulling:Number(this.gpuActive),gpuSceneryBytes:this.gpuCuller?.estimatedBytes??0,gpuSceneryDispatches:this.gpuCuller?.stats?.dispatches??0,gpuScenerySelections:this.gpuCuller?.stats?.selections??0,gpuSceneryBatches:this.gpuNaturalDraws.length+this.gpuBuiltDraws.length,gpuSceneryRebuilds:this.gpuRebuilds,plantChanges:this.plantRoots.changes,gpuCountSampleAge:this.gpuStats.frame<0?-1:this.frameNumber-this.gpuStats.frame }; }
  get estimatedGpuBytes() {
    const buffers=new Set<GPUBuffer>([this.uniform,this.detailUniform,this.coverUniform,this.lightingUniform,this.postUniform,this.farUniform,this.oceanInstance,this.toolInstance,...this.chipInstances.values(),this.previewInstance,this.previewUniform,...this.materialUniforms].filter(Boolean));
    const add=(mesh?:Mesh)=>{if(mesh){buffers.add(mesh.vertex);buffers.add(mesh.index);}};
    this.chunks.forEach(c=>{add(c.mesh);add(c.water);buffers.add(c.instance);});this.meshes.forEach(parts=>parts.forEach(add));this.damaged.forEach(d=>{[d.meshes,...d.lods].flat().forEach(add);if(d.terrainInstance)buffers.add(d.terrainInstance);if(d.skinBuffer)buffers.add(d.skinBuffer);if(d.prediction)buffers.add(d.prediction.buffer);});add(this.waterMesh);
    [...this.viewBatchGroups.flatMap(m=>[...m.values()]),...this.shadowBatches.values(),...this.detailBatches.values(),...this.coverBatches.values(),...this.crewBatches.values(),...this.farBatches.values()].forEach(b=>buffers.add(b.buffer));
    const textures=[...this.textures,...this.targets,this.shadowTexture,this.staticShadowTexture,this.detailShadow,this.shelterMap,this.impostors?.texture,this.impostors?.surfaceTexture].filter(Boolean);
    let bytes=this.groundBatches.gpuBytes+this.groundMask.gpuBytes+[...buffers].reduce((n,b)=>n+b.size,0);
    for(const t of textures)for(let level=0;level<t.mipLevelCount;level++)bytes+=Math.max(1,t.width>>level)*Math.max(1,t.height>>level)*t.depthOrArrayLayers*(t.format==='rgba16float'?8:4);
    return bytes+(this.gpuCuller?.estimatedBytes??0)+(this.gpuFrame?.size??0);
  }
  private assertActive() {if(this.disposed)throw new DOMException('Renderer initialization was cancelled.','AbortError');}
  private upload(data: Float32Array | Uint32Array | Uint16Array, usage: GPUBufferUsageFlags, label: string): GPUBuffer {
    const buffer = this.device.createBuffer({ label, size: Math.max(4, Math.ceil(data.byteLength/4)*4), usage, mappedAtCreation: true });
    new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)); buffer.unmap(); return buffer;
  }
  private write(buffer: GPUBuffer, data: Float32Array) {
    this.device.queue.writeBuffer(buffer, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
  }
  private mesh(data: GeometryData): Mesh {
    const vertices=data.material==='terrain'?terrainVertices(data.vertices):
      data.material==='water'||data.material==='ocean'?data.vertices:compactVertices(data.vertices);
    const indices=compactIndices(data.indices);
    return { vertex: this.upload(vertices, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, data.material + ' vertices'), index: this.upload(indices, GPUBufferUsage.INDEX, data.material + ' indices'), indexFormat:indices instanceof Uint16Array?'uint16':'uint32',count: data.indices.length, material: data.material };
  }
  async initialize(progress: (message: string) => void) {
    this.assertActive();
    if (!navigator.gpu) throw new Error('WebGPU is unavailable. Open this viewer in a WebGPU-capable desktop browser on localhost.');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    this.assertActive();
    if (!adapter) throw new Error('No WebGPU adapter was available. Check browser hardware acceleration and graphics-driver support.');
    const timestamp=adapter.features.has('timestamp-query');
    this.device = await adapter.requestDevice({requiredFeatures:timestamp?['timestamp-query']:[]});
    if(this.disposed){this.device.destroy();this.assertActive();}
    this.gpuCuller=await GpuSceneryCuller.create(this.device);this.assertActive();
    this.gpuFrame=createGpuSceneryFrameBuffer(this.device);
    this.profiler.gpuSupported=timestamp;if(timestamp)this.gpuProfiler=new GpuProfiler(this.device,this.profiler);
    this.device.addEventListener('uncapturederror', event => { if(this.disposed)return;const message = event.error.message; this.errors.push(message); console.error('WebGPU:', message); this.onFatal(`Rendering failed: ${message}`); });
    void this.device.lost.then(info => { if (!this.disposed) this.onFatal(`Graphics device lost: ${info.message || info.reason}. Retry to rebuild the viewer.`); });
    if(adapter.info?.architecture==='swiftshader'){
      this.software=new SoftwarePresent(this.device,this.canvas);
      this.format='rgba8unorm';
    }else{
      const context = this.canvas.getContext('webgpu'); if (!context) throw new Error('Cannot create a WebGPU canvas.');
      this.context = context; this.format = navigator.gpu.getPreferredCanvasFormat();
      this.context.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });
    }
    this.uniform = this.device.createBuffer({ label: 'Frame', size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.coverUniform=this.device.createBuffer({label:'Shelter projection',size:256,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.shelterMap=this.device.createTexture({label:'Overhead cover',size:[COVER_SIZE,COVER_SIZE],format:'depth32float',
      usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    this.detailUniform=this.device.createBuffer({label:'Close sun cascade',size:256,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.lightingUniform=this.device.createBuffer({label:'Daylight and local lights',size:this.lightingValues.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    const uniformEntry: GPUBindGroupLayoutEntry = { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } };
    const lightingEntry:GPUBindGroupLayoutEntry={binding:3,visibility:GPUShaderStage.FRAGMENT|GPUShaderStage.VERTEX,buffer:{type:'uniform'}};
    const frameLayout = this.device.createBindGroupLayout({ entries: [uniformEntry,
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      lightingEntry,
      {binding:4,visibility:GPUShaderStage.FRAGMENT,texture:{sampleType:'depth'}},
      {binding:5,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}},
      {binding:6,visibility:GPUShaderStage.FRAGMENT|GPUShaderStage.VERTEX,texture:{sampleType:'depth'}},
    ] });
    const frameOnlyLayout = this.device.createBindGroupLayout({ entries: [uniformEntry,lightingEntry] });
    this.frameLayout=frameLayout;
    this.materialLayout = this.device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d-array' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d-array' } },
      { binding: 3, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d-array' } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '2d-array' } },
    ] });
    this.updateShadows();
    this.coverFrame=this.device.createBindGroup({layout:frameOnlyLayout,entries:[{binding:0,resource:{buffer:this.coverUniform}},{binding:3,resource:{buffer:this.lightingUniform}}]});
    this.detailFrame=this.device.createBindGroup({layout:frameOnlyLayout,entries:[{binding:0,resource:{buffer:this.detailUniform}},{binding:3,resource:{buffer:this.lightingUniform}}]});
    this.frameOnly = this.device.createBindGroup({ layout: frameOnlyLayout, entries: [{ binding: 0, resource: { buffer: this.uniform } },{binding:3,resource:{buffer:this.lightingUniform}}] });
    progress('Compiling WebGPU pipelines');
    const createModule = async (code: string, label: string) => {
      this.assertActive();
      const module = this.device.createShaderModule({ label, code });
      const messages = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
      this.assertActive();
      if (messages.length) throw new Error(`${label}: ${messages.map(m => `line ${m.lineNum}: ${m.message}`).join('\n')}`);
      return module;
    };
    const sceneModule = await createModule(sceneShader, 'Terrain and scenery WGSL');
    const sceneLayout = this.device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.materialLayout] });
    const shadowLayout = this.device.createPipelineLayout({ bindGroupLayouts: [frameOnlyLayout, this.materialLayout] });
    const depthStencil: GPUDepthStencilState = { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' };
    this.device.pushErrorScope('validation');
    this.scenePipeline = await this.device.createRenderPipelineAsync({ label: 'Opaque scene', layout: sceneLayout,
      vertex: { module: sceneModule, entryPoint: 'vertexMain', buffers: [terrainLayout, instanceLayout] },
      fragment: { module: sceneModule, entryPoint: 'fragmentMain', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' }, depthStencil,
    });
    const sceneryModule=await createModule(sceneryShader,'Compact scenery WGSL');
    this.sceneryPipeline=await this.device.createRenderPipelineAsync({label:'Compact scenery',layout:sceneLayout,vertex:{module:sceneryModule,entryPoint:'vertexMain',buffers:[sceneryLayout,sceneryInstanceLayout]},fragment:{module:sceneryModule,entryPoint:'fragmentMain',targets:[{format:'rgba16float'}]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil});
    // Composite alpha excludes first-person geometry from world depth effects.
    this.heldPipeline=await this.device.createRenderPipelineAsync({
      label:'Held items',layout:sceneLayout,vertex:{module:sceneryModule,entryPoint:'vertexMain',buffers:[sceneryLayout,sceneryInstanceLayout]},
      fragment:{module:sceneryModule,entryPoint:'fragmentMain',targets:[{format:'rgba16float',blend:{
        color:{srcFactor:'one',dstFactor:'zero'},alpha:{srcFactor:'zero',dstFactor:'zero'}}}]},
      primitive:{topology:'triangle-list',cullMode:'none'},depthStencil});
    this.sceneryDepthPipeline=await this.device.createRenderPipelineAsync({label:'Scenery depth coverage',layout:sceneLayout,vertex:{module:sceneryModule,entryPoint:'vertexMain',buffers:[sceneryLayout,sceneryInstanceLayout]},fragment:{module:sceneryModule,entryPoint:'depthFragment',targets:[{format:'rgba16float',writeMask:0}]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil});
    this.sceneryEqualPipeline=await this.device.createRenderPipelineAsync({label:'Visible scenery shading',layout:sceneLayout,vertex:{module:sceneryModule,entryPoint:'vertexMain',buffers:[sceneryLayout,sceneryInstanceLayout]},fragment:{module:sceneryModule,entryPoint:'fragmentMain',targets:[{format:'rgba16float'}]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil:{...depthStencil,depthWriteEnabled:false,depthCompare:'equal'}});
    this.editLayout=this.device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'read-only-storage'}}]});
    const minedModule=await createModule(minedSceneShader,'Mined terrain surface WGSL');
    this.minedPipeline=await this.device.createRenderPipelineAsync({label:'Mined terrain skin',layout:this.device.createPipelineLayout({bindGroupLayouts:[frameLayout,this.materialLayout,this.editLayout]}),vertex:{module:minedModule,entryPoint:'vertexMain',buffers:[terrainLayout,instanceLayout]},fragment:{module:minedModule,entryPoint:'fragmentMain',targets:[{format:'rgba16float'}]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil});
    this.minedShadowPipeline=await this.device.createRenderPipelineAsync({label:'Mined terrain shadows',layout:this.device.createPipelineLayout({bindGroupLayouts:[frameOnlyLayout,this.materialLayout,this.editLayout]}),vertex:{module:minedModule,entryPoint:'shadowVertex',buffers:[terrainLayout,instanceLayout]},fragment:{module:minedModule,entryPoint:'shadowFragment',targets:[]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil:{...depthStencil,depthBias:2,depthBiasSlopeScale:1.15}});
    const editModule=await createModule(predictedSceneryShader,'Immediate local destruction WGSL'),editLayout=this.device.createPipelineLayout({bindGroupLayouts:[frameLayout,this.materialLayout,this.editLayout]}),editShadowLayout=this.device.createPipelineLayout({bindGroupLayouts:[frameOnlyLayout,this.materialLayout,this.editLayout]});
    this.editPipelines={};for(const mode of ['shade','equal','depth','shadow'])this.editPipelines[mode]=await this.device.createRenderPipelineAsync({label:'Predicted solid '+mode,layout:mode==='shadow'?editShadowLayout:editLayout,vertex:{module:editModule,entryPoint:mode==='shadow'?'shadowVertex':'vertexMain',buffers:[sceneryLayout,sceneryInstanceLayout]},fragment:{module:editModule,entryPoint:mode==='shadow'?'shadowFragment':mode==='depth'?'depthFragment':'fragmentMain',targets:mode==='shadow'?[]:[{format:'rgba16float',writeMask:mode==='depth'?0:GPUColorWrite.ALL}]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil:mode==='shadow'?{...depthStencil,depthBias:2,depthBiasSlopeScale:1.15}:mode==='equal'?{...depthStencil,depthWriteEnabled:false,depthCompare:'equal'}:depthStencil});
    const previewModule=await createModule(buildPreviewShader,'Building preview WGSL');
    const previewLayout=this.device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}}]});
    this.previewUniform=this.device.createBuffer({label:'Build preview tint',size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.toolInstance=this.device.createBuffer({label:'Held tool',size:44,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
    this.previewInstance=this.device.createBuffer({label:'Build preview transform',size:44,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
    this.previewGroup=this.device.createBindGroup({layout:previewLayout,entries:[{binding:0,resource:{buffer:this.previewUniform}}]});
    this.previewPipeline=await this.device.createRenderPipelineAsync({label:'Translucent building preview',layout:this.device.createPipelineLayout({bindGroupLayouts:[frameLayout,this.materialLayout,previewLayout]}),vertex:{module:previewModule,entryPoint:'vertexMain',buffers:[sceneryLayout,sceneryInstanceLayout]},fragment:{module:previewModule,entryPoint:'fragmentMain',targets:[{format:'rgba16float',blend:{color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha',operation:'add'},alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha',operation:'add'}}}]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil:{format:'depth32float',depthWriteEnabled:false,depthCompare:'less-equal'}});
    this.shadowPipeline = await this.device.createRenderPipelineAsync({ label: 'Alpha-tested shadows', layout: shadowLayout,
      vertex: { module: sceneModule, entryPoint: 'shadowVertex', buffers: [terrainLayout, instanceLayout] },
      fragment: { module: sceneModule, entryPoint: 'shadowFragment', targets: [] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { ...depthStencil, depthBias: 2, depthBiasSlopeScale: 1.15 },
    });
    this.sceneryShadowPipeline=await this.device.createRenderPipelineAsync({label:'Compact scenery shadows',layout:shadowLayout,vertex:{module:sceneryModule,entryPoint:'shadowVertex',buffers:[sceneryLayout,sceneryInstanceLayout]},fragment:{module:sceneryModule,entryPoint:'shadowFragment',targets:[]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil:{...depthStencil,depthBias:2,depthBiasSlopeScale:1.15}});
    const impostorModule=await createModule(impostorShader,'Distant tree views WGSL');
    const farLayout=this.device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.VERTEX,buffer:{type:'uniform'}}]});
    this.farUniform=this.device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.farGroup=this.device.createBindGroup({layout:farLayout,entries:[{binding:0,resource:{buffer:this.farUniform}}]});
    this.impostorPipeline=await this.device.createRenderPipelineAsync({label:'Distant tree views',layout:this.device.createPipelineLayout({bindGroupLayouts:[frameLayout,this.materialLayout,farLayout]}),vertex:{module:impostorModule,entryPoint:'vertexMain',buffers:[sceneryLayout,sceneryInstanceLayout]},fragment:{module:impostorModule,entryPoint:'fragmentMain',targets:[{format:'rgba16float'}]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil});
    const sky = await createModule(skyShader, 'Sky WGSL');
    this.skyPipeline = await this.device.createRenderPipelineAsync({ layout: this.device.createPipelineLayout({ bindGroupLayouts: [frameOnlyLayout] }),
      vertex: { module: sky, entryPoint: 'vertexMain' }, fragment: { module: sky, entryPoint: 'fragmentMain', targets: [{ format: 'rgba16float' }] },
      depthStencil: { ...depthStencil, depthWriteEnabled: false, depthCompare: 'less-equal' },
    });
    this.waterLayout = this.device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    ] });
    const water = await createModule(waterShader, 'Ocean WGSL');
    this.waterPipeline = await this.device.createRenderPipelineAsync({ layout: this.device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.waterLayout] }),
      vertex: { module: water, entryPoint: 'vertexMain', buffers: [vertexLayout, instanceLayout] },
      fragment: { module: water, entryPoint: 'fragmentMain', targets: [{ format: 'rgba16float' }] },
      depthStencil: {format:'depth32float',depthWriteEnabled:true,depthCompare:'less'},
      primitive: { topology: 'triangle-list', cullMode: 'none' },
    });
    const rain=await createModule(common+rainShader,'Sheltered rainfall');
    this.rainPipeline=await this.device.createRenderPipelineAsync({
      label:'Windblown rain and impacts',
      layout:this.device.createPipelineLayout({bindGroupLayouts:[frameLayout,this.waterLayout]}),
      vertex:{module:rain,entryPoint:'rainVertex'},
      fragment:{module:rain,entryPoint:'rainFragment',targets:[{format:'rgba16float',blend:{
        color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'zero',dstFactor:'one'}}}]},
      depthStencil:{format:'depth32float',depthWriteEnabled:false,depthCompare:'less'},
      primitive:{topology:'triangle-list',cullMode:'none'}
    });
    this.postLayout = this.device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: {type:'uniform'} },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture:{sampleType:'depth'} },
    ] });
    this.postUniform=this.device.createBuffer({label:'Post processing',size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    const post = await createModule(postShader, 'Tone mapping and antialiasing WGSL');
    this.postPipeline = await this.device.createRenderPipelineAsync({ layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.postLayout] }),
      vertex: { module: post, entryPoint: 'vertexMain' }, fragment: { module: post, entryPoint: 'fragmentMain', targets: [{ format: this.format }] },
    });
    const pipelineError = await this.device.popErrorScope(); if (pipelineError) throw new Error(pipelineError.message);
    progress('Loading shared surface materials');
    await this.loadMaterials();
    this.assertActive();
    progress('Preparing the forest');
    const modelNames: string[] = [];
    for (const species of ['oak', 'birch']) for (let variant = 0; variant < 6; variant++) for (let lod = 0; lod < 3; lod++) modelNames.push(`${species}-${variant}-lod${lod}`);
    for (let variant = 0; variant < 4; variant++) for (let lod = 0; lod < 2; lod++) modelNames.push(`bush-${variant}-lod${lod}`);
    for (let variant = 0; variant < 3; variant++) for (let lod = 0; lod < 3; lod++) modelNames.push(`palm-${variant}-lod${lod}`);
    for(const d of objectRegistry.values())if(d.asset==='blender'){modelNames.push(`${d.id}-0-lod0`);if(d.wall)for(const opening of ['door','window'])modelNames.push(`${d.id}-${opening}-0-lod0`);}
    // Small batches avoid a serial request waterfall without decoding everything at once.
    for (let i = 0; i < modelNames.length; i += 6) await Promise.all(modelNames.slice(i, i + 6).map(async name => {
      let data=mergeGeometry(await loadGLB(`/models/${name}.glb`));if(name==='campfire-0-lod0')data.push(...campfireFlames());
      this.assertActive();
      if(/^(oak|birch|palm)-\d+-lod[012]$/.test(name))this.treeGeometry.set(name,data);
      this.meshes.set(name,data.map(data=>this.mesh(data)));this.modelBounds.set(name,modelBounds(data));
    }));
    this.assertActive();
    for(let i=0;i<ROCK_VARIANTS;i++)for(let lod=0;lod<3;lod++){
      const name=`rock-${i}-lod${lod}`,data=rockMesh(this.config.seed,i,lod);
      this.meshes.set(name,[this.mesh(data)]);
      this.modelBounds.set(name,modelBounds([data]));
    }
    for (let i = 0; i < 4; i++)for(let lod=0;lod<3;lod++) this.meshes.set(`grass-${i}-lod${lod}`, [this.mesh(grassMesh(i,lod))]);
    if(this.world.relief){
      for(const [kind,plants,build,count] of [['grass',groundCover,coverGeometry,3],['bush',understorey,shrubGeometry,2]] as const){
        plants.forEach((_,i)=>{
          for(let lod=0;lod<count;lod++){
            const data=build(i,lod),name=kind+'-'+(i+4)+'-lod'+lod;
            this.meshes.set(name,[this.mesh(data)]);
            if(!lod)this.modelBounds.set(name,modelBounds([data]));
          }
        });
      }
    }
    for(let lod=0;lod<3;lod++)this.meshes.set(`algae-0-lod${lod}`,[this.mesh({...grassMesh(0,lod),material:'algae'})]);
    for(const definition of objectRegistry.values()){
      if(definition.wall&&definition.asset!=='blender')for(const opening of [undefined,'door','window']as const){const stem=`${definition.id}${opening?'-'+opening:''}-0-lod0`,data=cladWall(definition.id,opening);this.meshes.set(stem,data.map(d=>this.mesh(d)));this.modelBounds.set(stem,modelBounds(data));}
      if(definition.slab&&!definition.frame){const data=slabGeometry(definition.id);this.meshes.set(`${definition.id}-0-lod0`,data.map(d=>this.mesh(d)));this.modelBounds.set(`${definition.id}-0-lod0`,modelBounds(data));}
      if(definition.family==='furniture'||definition.frame||definition.openBoxes)
      for(const model of definition.openBoxes?[0,1]:[0]){
        const data=mergeGeometry(kitGeometry(poseKit(definition.id,model))),id=definition.id+'-'+model+'-lod0';
        this.meshes.set(id,data.map(d=>this.mesh(d)));this.modelBounds.set(id,modelBounds(data));
      }
    }
    this.meshes.set('torch-0-lod0',torchGeometry().map(data=>this.mesh(data)));
    this.meshes.set('torch-wall-0-lod0',wallTorchGeometry().map(data=>this.mesh(data)));
    progress('Preparing distant forest views');
    for(const variant of windfalls.keys())for(let lod=0;lod<2;lod++){
      const name='windfall-'+variant+'-lod'+lod,data=windfallGeometry(variant,lod===1);
      this.meshes.set(name,data.map(g=>this.mesh(g)));
      this.modelBounds.set(name,modelBounds(data));
    }
    const treeNames=[...this.treeGeometry.keys()].filter(name=>name.endsWith('lod2'));
    for(const {kind,model} of forestVariants){
      for(let lod=0;lod<3;lod++){
        const name=kind+'-'+model+'-lod'+lod,data=forestGeometry(kind,model,lod);
        this.treeGeometry.set(name,data);
        this.meshes.set(name,data.map(part=>this.mesh(part)));
        this.modelBounds.set(name,modelBounds(data));
        if(lod===2)treeNames.push(name);
      }
    }
    for(const name of treeNames) {
      const bounds=[0,1,2].map(lod=>this.modelBounds.get(name.replace('lod2',`lod${lod}`))!);
      this.modelBounds.set(name.replace('lod2','lod0'),{radius:Math.max(...bounds.map(b=>b.radius)),bottom:Math.min(...bounds.map(b=>b.bottom)),top:Math.max(...bounds.map(b=>b.top))});
    }
    this.impostors=new TreeImpostors(this.device,treeNames.map(name=>({name:name.replace('lod2','lod3'),bounds:this.modelBounds.get(name)!,parts:this.meshes.get(name)!})),this.materialLayout);
    for(const model of this.impostors.models) {
      this.meshes.set(model.name,[this.mesh(impostorMesh(model.bounds,model.name))]);
      this.materials.set(model.name,this.impostors.groups.get(model.name)!);
    }
    const bakeModule=await createModule(impostorBakeShader,'Distant tree surface bake WGSL');
    const bakePipeline=await this.device.createRenderPipelineAsync({label:'Bake distant tree surfaces',layout:sceneLayout,vertex:{module:bakeModule,entryPoint:'vertexMain',buffers:[sceneryLayout,sceneryInstanceLayout]},fragment:{module:bakeModule,entryPoint:'fragmentMain',targets:[{format:'rgba8unorm'},{format:'rgba8unorm'}]},primitive:{topology:'triangle-list',cullMode:'none'},depthStencil});
    await this.impostors.bake(48,bakePipeline,this.frameLayout,this.shadowTexture,this.materials,this.lightingUniform);
    this.assertActive();
    this.waterMesh = this.mesh(oceanMesh());
    this.oceanInstance = this.upload(new Float32Array([0,0,0,1,0,0,0,1]),GPUBufferUsage.VERTEX,'Ocean anchor');
    this.resize();
  }
  private async loadTexture(url: string, srgb: boolean, columns = 1, rows = 1, cutout = false): Promise<GPUTexture> {
    const response = await fetch(url);
    this.assertActive();
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error(`Missing texture: ${url}. Refresh after the assets are available.`);
    let bitmap: ImageBitmap;
    try { bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); }
    catch { throw new Error(`The texture could not be decoded: ${url}. Check this file and retry.`); }
    if(this.disposed){bitmap.close();this.assertActive();}
    const width = bitmap.width / columns, height = bitmap.height / rows, layers = columns * rows;
    const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    const format = srgb ? 'rgba8unorm-srgb' : 'rgba8unorm';
    const source = this.device.createTexture({ label: url + ' source atlas', size: [bitmap.width, bitmap.height], format,
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    // Browser-side premultiplication happens on encoded sRGB bytes. Do it
    // after conversion to linear RGB so a half-covered leaf doesn't darken.
    this.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: source, premultipliedAlpha: false }, [bitmap.width, bitmap.height]); bitmap.close();
    const texture = this.device.createTexture({ label: url + ' independent material layers', size: [width, height, layers], mipLevelCount: levels, format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    const module = this.device.createShaderModule({ code: `
      @group(0) @binding(0) var img: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
      struct O { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) tile: u32 };
      @vertex fn vs(@builtin(vertex_index) i: u32, @builtin(instance_index) index:u32)->O {
        let a = array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
        var o:O; o.p=vec4f(a[i],0,1); o.uv=vec2f(a[i].x*.5+.5,.5-a[i].y*.5);
        o.tile=index;
        return o;
      }
      @fragment fn fs(o:O)->@location(0) vec4f {
        if(o.tile>0u){
          let index=o.tile-1u;
          let origin=vec2u(index%${columns}u,index/${columns}u)*vec2u(${width}u,${height}u);
          let straight=textureLoad(img,vec2i(origin+vec2u(o.p.xy)),0);
          return vec4f(straight.rgb*straight.a,straight.a);
        }
        return textureSampleLevel(img,s,o.uv,0.0);
      }
    ` });
    const pipeline = this.device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format }] } });
    const sampler = this.device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    const encoder = this.device.createCommandEncoder();
    for (let layer = 0; layer < layers; layer++) {
      if(!cutout)encoder.copyTextureToTexture({ texture: source, origin: [(layer % columns) * width, Math.floor(layer / columns) * height] }, { texture, origin: [0, 0, layer] }, [width, height]);
      for (let level = cutout?0:1; level < levels; level++) {
        const group = this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: level===0?source.createView():texture.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: level - 1, mipLevelCount: 1 }) }, { binding: 1, resource: sampler }] });
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: texture.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store' }] });
        pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.draw(3,1,0,level===0?layer+1:0); pass.end();
      }
    }
    this.device.queue.submit([encoder.finish()]); source.destroy(); this.textures.push(texture); return texture;
  }
  private async loadMaterials() {
    const [terrain, terrainNormal, bark, barkNormal, oak, birch, grass, flat, ground, groundNormal, bush, palm, palmNormal, frond,wood,woodNormal,linen,linenNormal,sprays,herbs] = await Promise.all([
      this.loadTexture('/textures/terrain-albedo.png', true, 2, 2), this.loadTexture('/textures/terrain-normal-roughness.png', false, 2, 2),
      this.loadTexture('/textures/bark-albedo.png', true, 2, 1), this.loadTexture('/textures/bark-normal-roughness.png', false, 2, 1),
      this.loadTexture('/textures/oak-foliage.png', true, 1, 1, true), this.loadTexture('/textures/birch-foliage.png', true, 1, 1, true),
      this.loadTexture('/textures/grass-v2.png', true, 2, 2, true), this.loadTexture('/textures/foliage-normal-roughness.png', false),
      this.loadTexture('/textures/ground-detail-albedo.png', true, 2, 2), this.loadTexture('/textures/ground-detail-normal-roughness.png', false, 2, 2),
      this.loadTexture('/textures/bush-foliage.png', true, 1, 1, true),
      this.loadTexture('/textures/palm-albedo.png', true, 2, 1), this.loadTexture('/textures/palm-normal-roughness.png', false, 2, 1),
      this.loadTexture('/textures/palm-foliage.png', true, 1, 1, true),
      this.loadTexture('/textures/wall-wood-albedo.png',true),this.loadTexture('/textures/wall-wood-normal-roughness.png',false),
      this.loadTexture('/textures/linen-albedo.png',true),this.loadTexture('/textures/linen-normal-roughness.png',false),
      this.loadTexture('/textures/sprays.png',true,3,2,true),
      this.world.relief?this.loadTexture('/textures/understorey.png',true,8,4,true):undefined,
    ]);
    const sampler = this.device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 4 });
    // Meadow and canopy cards run root-to-tip over the whole texture.
    // Repeating V wraps the dark roots onto the tips as the mip footprint
    // grows. U still repeats to address the companion undergrass layer.
    const leafSampler=this.device.createSampler({addressModeU:'repeat',addressModeV:'clamp-to-edge',
      minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',maxAnisotropy:4});
    const add = (name: string, color: GPUTexture, normal: GPUTexture, tile: number[], flags: number[], tint = [1, 1, 1, 1]) => {
      const buffer = this.upload(new Float32Array([...tile, ...flags, ...tint]), GPUBufferUsage.UNIFORM, name + ' shared material'); this.materialUniforms.push(buffer);
      this.materials.set(name, this.device.createBindGroup({ layout: this.materialLayout, entries: [
        { binding: 0, resource: color.createView({ dimension: '2d-array' }) }, { binding: 1, resource: flags[3]>0?leafSampler:sampler }, { binding: 2, resource: normal.createView({ dimension: '2d-array' }) }, { binding: 3, resource: { buffer } },
        { binding: 4, resource: (name === 'terrain' ? ground : color).createView({ dimension: '2d-array' }) },
        { binding: 5, resource: (name === 'terrain' ? groundNormal : normal).createView({ dimension: '2d-array' }) },
      ] }));
    };
    const {width,height,data}=crewColors;
    const wardrobe=this.device.createTexture({label:'Islander palettes',size:[width,height,1],
      format:'rgba8unorm-srgb',usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING});
    this.device.queue.writeTexture({texture:wardrobe},data,{bytesPerRow:width*4},[width,height,1]);
    this.textures.push(wardrobe);
    add('crew',wardrobe,flat,[0,0,1,1],[8,1,0,0]);
    add('terrain', terrain, terrainNormal, [0, 0, 1, 1], [0, 1, 0, 0]);
    add('rock', terrain, terrainNormal, [3, 7, 1, 1], [3, 1, 0, 0]);
    add('end-grain',wood,woodNormal,[0,9,1,1],[1,.93,0,0],[1.35,1.02,.58,1]);
    add('dead-cedar-bark',bark,barkNormal,[0,8,1,1],[1,.97,0,0],[.83,.64,.47,1]);
    add('peeling-birch-bark',bark,barkNormal,[1,8,1,1],[1,.96,0,0],[.96,.89,.73,1]);
    add('drift-bark',bark,barkNormal,[0,10,1,1],[1,.98,0,0],[1.24,1.18,1.13,1]);
    add('oak-bark', bark, barkNormal, [0, 0, 1, 1], [1, 1, 0, 0]);
    add('birch-bark', bark, barkNormal, [1, 0, 1, 1], [1, 1, 0, 0]);
    add('pine-bark',bark,barkNormal,[0,0,1,1],[1,.98,0,0],[.73,.54,.39,1]);
    add('cedar-bark',bark,barkNormal,[0,0,1,1],[1,.95,0,0],[1.02,.52,.33,1]);
    for(const kind of forestSpecies){
      const traits=treeSpecies[kind],needles=traits.spray<=2;
      add(kind+'-foliage',sprays,flat,[traits.spray,0,1,1],[2,1,needles?.41:.62,needles?.22:.32],[...traits.tint,1]);
    }
    add('oak-foliage', oak, flat, [0, 0, 1, 1], [2, 1, .8, .42]);
    add('birch-foliage', birch, flat, [0, 0, 1, 1], [2, 1, 1, .42]);
    add('bush-foliage', bush, flat, [0, 0, 1, 1], [2, 1, 1.2, .42]);
    add('palm-bark', palm, palmNormal, [0,0,1,1], [1,1,.12,0]);
    add('coconut', palm, palmNormal, [1,0,1,1], [1,1,.12,0]);
    add('palm-foliage', frond, flat, [0,0,1,1], [2,1,.30,.38]);
    add('palm-dry-foliage', frond, flat, [0,0,1,1], [2,1,.30,.38], [.85,.65,.38,1]);
    for (let i = 0; i < 4; i++) add(`grass-${i}`, grass, flat, [i, 0, 1, 1], [4, 1, 1.7, .36]);
    if(herbs){
      groundCover.forEach((plant,i)=>add('herb-'+i,herbs,flat,[plant.layer,0,[0,1,2,4,5,16,20].includes(i)?4:3,1],
        [4,1,plant.shape==='fungus'?0:plant.shape==='tuft'?1.65:1,.27],[...plant.tint,1]));
      understorey.forEach((plant,i)=>add('shrub-'+i,herbs,flat,[plant.layer,0,1,1],[2,1,.93,.34],[...plant.tint,1]));
    }
    add('algae',grass,flat,[0,0,1,1],[4,1,1.1,.36],[.42,.70,.34,1]);
    add('wood-interior',wood,woodNormal,[0,2,1,1],[1,1,0,0],[1.42,.84,.387,1]);
    add('lamp-glass',wood,flat,[0,0,1,1],[7,1,0,0],[1,.74,.38,1]);
    add('lamp-off',linen,flat,[0,0,1,1],[1,.4,0,0],[.195,.252,.24,1]);
    add('paint-sea',wood,woodNormal,[0,1,1,1],[1,.81,0,0],[.098,.486,.466,1]);
    add('wood-shake',wood,woodNormal,[0,1,1,1],[1,.93,0,0],[.345,.256,.238,1]);
    add('wood-shake-light',wood,woodNormal,[0,1,1,1],[1,.91,0,0],[.475,.339,.28,1]);
    add('deck-cedar',wood,woodNormal,[0,1,1,1],[1,.97,0,0],[.64,.455,.337,1]);
    add('wall-wood',wood,woodNormal,[0,1,1,1],[1,1,0,0],[.98,.712,.466,1]);
    add('wood-honey',wood,woodNormal,[0,1,1,1],[1,.84,0,0],[1.23,.727,.33,1]);
    add('wood-oiled',wood,woodNormal,[0,1,1,1],[1,.76,0,0],[.456,.227,.125,1]);
    add('canvas-blue',linen,linenNormal,[0,4,1,1],[1,.94,0,0],[.073,.263,.35,1]);
    add('brass',terrain,terrainNormal,[3,3,1,1],[3,.41,0,0],[1.55,.741,.183,1]);
    add('wall-stone',terrain,terrainNormal,[3,0,1,1],[3,1,0,0],[.86,.89,.90,1]);
    add('torch-wood',wood,woodNormal,[0,0,1,1],[1,1,0,0],[.52,.40,.28,1]);
    add('torch-head',terrain,terrainNormal,[3,0,1,1],[3,.7,0,0],[.20,.14,.10,1]);
    add('torch-flame',wood,flat,[0,0,1,1],[6,1,1,0]);
    add('linen',linen,linenNormal,[0,5,1,1],[1,1,0,0],[.90,.93,.94,1]);
    add('tool-ash',wood,woodNormal,[0,1,1,1],[1,.85,0,0],[1.20,.85,.53,1]);
    add('binding',linen,linenNormal,[0,5,1,1],[1,1,0,0],[.86,.34,.10,1]);
    add('hide',linen,linenNormal,[0,0,1,1],[1,.8,0,0],[.12,.064,.043,1]);
    add('glove',linen,linenNormal,[0,0,1,1],[1,.86,0,0],[.35,.17,.073,1]);
    add('oilskin',linen,linenNormal,[0,5,1,1],[1,.94,0,0],[.083,.18,.16,1]);
    add('chert',terrain,terrainNormal,[3,0,1,1],[3,.65,0,0],[.27,.33,.41,1]);
    add('chert-edge',terrain,terrainNormal,[3,0,1,1],[3,.41,0,0],[.85,.91,.93,1]);
    add('sand-chip',terrain,terrainNormal,[0,0,1,1],[3,1,0,0]);
    add('dirt-chip',terrain,terrainNormal,[2,0,1,1],[3,1,0,0]);
    add('iron',terrain,terrainNormal,[3,3,1,1],[3,.45,0,0],[.29,.34,.37,1]);
    add('ember',wood,flat,[0,0,1,1],[1,1,0,0],[.22,.06,.02,1]);
    add('brick-smoked',terrain,terrainNormal,[3,0,1,1],[3,1,0,0],[.57,.23,.17,1]);
    add('limestone',terrain,terrainNormal,[3,0,1,1],[3,1,0,0],[1.24,1.14,.91,1]);
    add('mortar',terrain,terrainNormal,[3,0,1,1],[3,1,0,0],[.36,.37,.38,1]);
    add('brick',terrain,terrainNormal,[3,0,1,1],[3,1,0,0],[.85,.43,.29,1]);
  }
  private updateShadows() {
    const size=qualities[this.quality].shadowSize;
    if(this.shadowSize===size)return;
    this.shadowTexture?.destroy();this.staticShadowTexture?.destroy();this.detailShadow?.destroy();this.shadowSize=size;
    this.shadowTexture=this.device.createTexture({label:'Sun shadow',size:[size,size],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
    this.staticShadowTexture=this.device.createTexture({label:'Unchanged shadow casters',size:[size,size],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
    const n=qualities[this.quality].detailShadowSize;
    this.detailShadow=this.device.createTexture({label:'Close sun shadows',size:[n,n],format:'depth32float',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
    this.detailSignature='';
    this.frameGroup=this.device.createBindGroup({layout:this.frameLayout,entries:[{binding:0,resource:{buffer:this.uniform}},{binding:1,resource:this.shadowTexture.createView()},{binding:2,resource:this.device.createSampler({compare:'less-equal',magFilter:'linear',minFilter:'linear'})},{binding:3,resource:{buffer:this.lightingUniform}},{binding:4,resource:this.detailShadow.createView()},{binding:5,resource:{buffer:this.detailUniform}},{binding:6,resource:this.shelterMap.createView()}]});
    this.staticShadowSignature='';
  }
  private resize() {
    const scale = qualities[this.quality].scale, ratio = Math.min(devicePixelRatio, 1.5);
    const width = Math.max(1, Math.floor(this.canvas.clientWidth * ratio * scale)), height = Math.max(1, Math.floor(this.canvas.clientHeight * ratio * scale));
    if (this.size[0] === width && this.size[1] === height) return;
    this.targets.forEach(t => t.destroy()); this.size = [width, height]; this.canvas.width = width; this.canvas.height = height;
    const make = (format: GPUTextureFormat, usage: GPUTextureUsageFlags) => this.device.createTexture({ size: [width, height], format, usage });
    this.opaque = make('rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC);
    this.depth = make('depth32float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING);
    this.waterDepth = make('depth32float',GPUTextureUsage.RENDER_ATTACHMENT);
    this.composite = make('rgba16float', GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST);
    this.targets = [this.opaque, this.depth, this.composite, this.waterDepth];
    const sampler = this.device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
    this.waterGroup = this.device.createBindGroup({ layout: this.waterLayout, entries: [{ binding: 0, resource: this.opaque.createView() }, { binding: 1, resource: this.depth.createView() }, { binding: 2, resource: sampler }] });
    this.postGroup = this.device.createBindGroup({ layout: this.postLayout, entries: [{ binding: 0, resource: this.composite.createView() }, { binding: 1, resource: sampler },{binding:2,resource:{buffer:this.postUniform}},{binding:3,resource:this.depth.createView()}] });
  }
  private ingest(stream: TerrainStream) {
    for (let i = 0; i < 4 && stream.pending.length; i++) {
      const data = stream.pending.shift()!;
      if (!stream.desired.has(data.key)) { stream.forget(data.key); continue; }
      const previous = this.chunks.get(data.key); if (previous) this.destroyChunk(previous);
      this.chunks.set(data.key, { data, mesh: this.mesh({ ...data, material: 'terrain' }), water: data.water.indices.length ? this.mesh({...data.water,material:'water'}) : undefined,
        instance: this.device.createBuffer({ size: 32, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }), lastUsed: this.frameNumber });
      this.topologyRevision++;
    }
    for (const [key, chunk] of this.chunks) if (!stream.desired.has(key) && (this.frameNumber - chunk.lastUsed > 180 || this.chunks.size > 640)) {
      this.destroyChunk(chunk); this.chunks.delete(key); stream.forget(key);this.topologyRevision++;
    }
  }
  private destroyChunk(chunk: Resident) { chunk.mesh.vertex.destroy(); chunk.mesh.index.destroy(); chunk.instance.destroy(); chunk.water?.vertex.destroy(); chunk.water?.index.destroy(); }
  private instance(prop: Prop, camera: PlayerCamera) {
    let values=this.propInstances.get(prop);
    if(!values) {values=new Float32Array([0,0,0,prop.scale,...orientation(prop.normal??[0,1,0],prop.rotation),1,0,1]);this.propInstances.set(prop,values);}
    values[0]=prop.x-camera.position[0];values[1]=prop.y-camera.position[1];values[2]=prop.z-camera.position[2];return values;
  }
  private renderInfo(prop:Prop,settings:QualitySettings,built=false):PropRenderInfo {
    const cached=this.propRenderInfo.get(prop);if(cached)return cached;
    const tree=isTreeKind(prop.kind);
    const definition=objectRegistry.get(prop.kind),structure=definition&&definition.family!=='tree'&&definition.family!=='rock';
    const wall=definition?.wall;
    const fixture=definition?.fixture;
    const bounds=this.modelBounds.get(`${prop.kind}-${prop.variant}-lod0`);
    const radius=wall?Math.hypot(wall.width/2,wall.height/2,wall.depth/2):fixture?1.15:bounds?Math.hypot(bounds.radius,(bounds.top-bounds.bottom)/2)*prop.scale+.8:prop.kind==='rock'?12*prop.scale:prop.kind==='bush'?4*prop.scale:2*prop.scale;
    const rockDistance=prop.scale>3.5?900:prop.scale>1.6?520:280;
    const boundaries=structure?[]:tree?built?settings.treeLod.slice(0,2):settings.treeLod:prop.kind==='bush'||prop.kind==='windfall'?settings.shrubLod:prop.kind==='rock'||prop.kind==='pebble'?[{distance:radius*this.size[1]/28*settings.rockDetail,width:radius*this.size[1]/70*settings.rockDetail},{distance:radius*this.size[1]/9*settings.rockDetail,width:radius*this.size[1]/30*settings.rockDetail}]:settings.grassLod;
    const stem=structure?`${prop.kind}${prop.aperture?'-'+prop.aperture:''}-${prop.variant}`:tree||prop.kind==='windfall'?`${prop.kind}-${prop.variant}`:prop.kind==='bush'?`bush-${prop.variant}`:prop.kind==='rock'||prop.kind==='pebble'?`rock-${prop.variant}`:prop.kind==='algae'?'algae-0':`grass-${prop.variant}`;
    const info:PropRenderInfo={tree,radius,centerY:prop.y+(wall?wall.height/2:fixture?1:bounds?(bounds.top+bounds.bottom)/2:prop.kind==='bush'?1.5:.6)*prop.scale,
      range:structure||tree&&built?settings.trees:tree?settings.treeLod[2].distance+settings.treeLod[2].width/2:prop.kind==='windfall'?246:prop.kind==='bush'?520:prop.kind==='rock'?rockDistance:prop.kind==='algae'?60:settings.grass,
      boundaries,shadowBoundaries:tree?settings.treeLod.slice(settings.shadowLodOffset,2):boundaries,meshes:Array.from({length:tree?3:boundaries.length+1},(_,i)=>this.meshes.get(`${stem}-lod${i}`)!)};
    this.propRenderInfo.set(prop,info);return info;
  }
  private cutGroup(regions:VolumeRegion[]){
    const values=new Float32Array(Math.max(8,regions.length*8));
    regions.forEach((r,i)=>values.set([...r[0],i===0?regions.length:0,...r[1],0],i*8));
    const buffer=this.upload(values,GPUBufferUsage.STORAGE,'Object cut regions');
    const group=this.device.createBindGroup({layout:this.editLayout,entries:[{binding:0,resource:{buffer}}]});
    return {buffer,group};
  }
  private intactSkin(record:SolidRecord){
    const p=record.prop;
    if(p.kind==='rock'&&carvedSurface(record)){
      const key='stone-envelope-'+p.variant;
      let skin=this.meshes.get(key);
      if(!skin){
        skin=[this.mesh(rockSkin(record.source))];
        this.meshes.set(key,skin);
      }
      return skin;
    }
    return this.meshes.get(`${p.kind}${p.aperture?'-'+p.aperture:''}-${p.variant}-lod0`)??[];
  }
  private timberSkin(record:SolidRecord,lod:number,group:GPUBindGroup){
    const key=`${record.prop.kind}-${record.prop.variant}-lod${lod}`;
    if(!record.volume.mask&&!record.volume.clips?.length){
      return (this.meshes.get(key)??[]).map(mesh=>({...mesh,borrowed:true,clipGroup:mesh.material.endsWith('-bark')?group:undefined}));
    }
    return [
      ...stemSkin(record,lod).map(g=>({...this.mesh(g),clipGroup:group})),
      ...survivingFoliage(record,this.treeGeometry.get(key)??[]).map(g=>this.mesh(g)),
    ];
  }
  /** Only a fully built, matching surface can support a local overlay.
   * Check sample equality as well as revision: reconnect can correct a
   * same-revision snapshot while a prediction is in flight. */
  solidPatchBase(record:SolidRecord){
    const visible=this.damaged.get(record.id);
    const base=visible?.prediction?visible.prediction.base:visible;
    if(!base?.skinBuffer||record.removed||record.volume.mask||record.volume.clips?.length||
      base.record.revision!==record.revision||base.record.opening!==record.opening||
      !sameSolidVolume(base.record,record))return;
    return record.revision;
  }
  /** Keep displaying the last complete draw while the worker contours a cut.
   * Pending strokes form a single overlay, always relative to the completed
   * surface. Rejection can discard the overlay without rebuilding the base. */
  predictSolid(record:SolidRecord,additional:VolumeRegion[]=[],geometry?:VolumeMesh[],deferred=false,baseRevision?:number){
    if(deferred)return;
    const previous=this.damaged.get(record.id);
    if(!additional.length&&!previous?.prediction&&!record.removed)return;
    const wood=isTimber(record.source),regions=wood||carvedSurface(record)?additional:mergeVolumeRegions(additional);
    const signature=JSON.stringify([record.revision,baseRevision,regions,geometry?.length]);
    if(previous?.prediction?.signature===signature&&sameSolidVolume(previous.record,record)){previous.record=record;return;}
    const start=performance.now(),base=previous?.prediction?previous.prediction.base:previous;
    const stages:number[]=[],patchGeometry=geometry??regions.flatMap(region=>meshVolumeRegion(record.source,record.volume,region,stages));
    const meshMs=performance.now()-start;
    const {buffer,group}=this.cutGroup(regions);
    let skinBuffer:GPUBuffer|undefined,skin:Mesh[]=[];
    if(baseRevision!==undefined&&base?.record.revision===baseRevision){
      // Original planks/bark must hide BOTH patches. The old cut meshes
      // need clipping only by the new patch. Leaves remain unmasked.
      const all=this.cutGroup([...timberRegions(base.record.source,base.record.volume),...regions]);
      skinBuffer=all.buffer;
      skin=base.meshes.map(mesh=>({...mesh,borrowed:true,
        clipGroup:mesh.clipGroup?all.group:mesh.borrowed?undefined:group}));
    }else if(!record.removed){
      skin=wood?this.timberSkin(record,0,group):this.intactSkin(record).map(mesh=>({...mesh,borrowed:true,clipGroup:group}));
    }
    if(previous?.prediction)this.disposeDamage(previous,false);
    this.damaged.set(record.id,{record,owns:true,skinBuffer,meshes:[...skin,...patchGeometry.map(m=>this.mesh(m))],lods:[],
      terrainInstance:record.prop.kind==='terrain'&&patchGeometry.length?this.device.createBuffer({label:'Predicted terrain transform',size:32,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST}):undefined,
      prediction:{base,regions,signature,buffer}});
    this.damageGeometryRevision++;this.scenerySignature='';
    const milliseconds=performance.now()-start;
    this.predictionTimings.push({id:record.id,revision:record.revision,milliseconds,meshMs,uploadMs:milliseconds-meshMs,stages,frame:this.frameNumber});
    if(this.predictionTimings.length>300)this.predictionTimings.shift();return milliseconds;
  }
  private disposeDamage(d:DamageDraw,baseline=true){
    d.terrainInstance?.destroy();d.skinBuffer?.destroy();
    for(const mesh of [d.meshes,...d.lods].flat()){
      for(const map of [...this.viewBatchGroups,this.shadowBatches,this.detailBatches,this.coverBatches]){map.get(mesh)?.buffer.destroy();map.delete(mesh);}
      if(d.owns&&!mesh.borrowed){mesh.vertex.destroy();mesh.index.destroy();}
    }
    d.prediction?.buffer.destroy();
    if(baseline&&d.prediction?.base)this.disposeDamage(d.prediction.base);
  }
  /** Drop a speculative cut as soon as authority rejects it. Matching
   * predictions stay visible while the accepted full mesh is rebuilt. */
  reconcileDamagedPrediction(record:SolidRecord){const d=this.damaged.get(record.id);if(!d?.prediction||sameSolidVolume(d.record,record)&&d.record.opening===record.opening&&!!d.record.removed===!!record.removed)return;const base=d.prediction.base;this.disposeDamage(d,false);if(base)this.damaged.set(record.id,base);else this.damaged.delete(record.id);this.damageGeometryRevision++;this.scenerySignature='';}
  setDamagedMesh(record:SolidRecord,geometry:VolumeMesh[],geometryLods:VolumeMesh[][]=[]){
    if(record.volume.soil&&record.prop.kind==='terrain'&&!record.removed){
      if(this.damaged.has(record.id))this.removeDamagedMesh(record.id);
      this.groundBatches.set(record,geometry);
      return;
    }
    this.removeDamagedMesh(record.id);const owns=toolMode(record.prop,'hatchet')!=='whole';
    const timber=isTimber(record.source);
    const clip=timber||carvedSurface(record)?this.cutGroup(timberRegions(record.source,record.volume)):undefined;
    const kit=clip&&!timber?this.intactSkin(record)
      .map(m=>({...m,borrowed:true,clipGroup:clip.group})):[];
    const meshes=owns?[...(clip&&timber?this.timberSkin(record,0,clip.group):kit),...geometry.map(g=>this.mesh(g))]:
      this.meshes.get(`${record.prop.kind}-${record.prop.variant}-lod0`)??[];
    const lods=owns&&(!clip||timber)?geometryLods.map((level,i)=>[...(clip?this.timberSkin(record,Math.min(i+1,2),clip.group):[]),...level.map(g=>this.mesh(g))]):[];
    // Near trees can leave the close range without another geometry job.
    // Reuse the same small cut patch with coarser borrowed canopy meshes.
    if(clip&&timber&&!lods.length)for(const level of [1,2]){
      lods.push([...this.timberSkin(record,level,clip.group),...meshes.slice(meshes.length-geometry.length).map(m=>({...m,borrowed:true}))]);
    }
    this.damaged.set(record.id,{record,owns,meshes,lods,skinBuffer:clip?.buffer,
      terrainInstance:record.prop.kind==='terrain'?this.device.createBuffer({label:'Mined terrain transform',size:32,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST}):undefined});
    this.damageGeometryRevision++;this.scenerySignature='';
  }
  updateDamagedPose(record:SolidRecord){const d=this.damaged.get(record.id);if(d){d.record=record;this.scenerySignature='';this.shadowPoseRevision++;}}
  removeDamagedMesh(id:string){
    if(this.groundBatches.remove(id))return;
    const d=this.damaged.get(id);if(!d)return;this.disposeDamage(d);this.damaged.delete(id);this.damageGeometryRevision++;this.scenerySignature='';}
  /** Profiling-only asynchronous count sampling; rendering never waits for it. */
  private sampleGpuScenery(encoder:GPUCommandEncoder,draws:GpuSceneryDraw[]):(()=>void)|undefined {
    if(!this.profiler.enabled||this.gpuStatsBusy||this.frameNumber%30!==0||!draws.length)return;
    const buffer=this.device.createBuffer({label:'Profile scenery counts',size:draws.length*4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    this.gpuStatsBusy=true;this.gpuStatsBuffer=buffer;const frame=this.frameNumber;
    draws.forEach((draw,i)=>encoder.copyBufferToBuffer(draw.batch.indirect,draw.batch.indirectOffset+4,buffer,i*4,4));
    return ()=>{void buffer.mapAsync(GPUMapMode.READ).then(()=>{
      if(this.disposed)return;
      const counts=new Uint32Array(buffer.getMappedRange()),stats={view:0,shadow:0,viewTriangles:0,shadowTriangles:0,frame};
      draws.forEach((draw,i)=>{if(draw.shadow){stats.shadow+=counts[i];stats.shadowTriangles+=counts[i]*draw.mesh.count/3;}else{stats.view+=counts[i];stats.viewTriangles+=counts[i]*draw.mesh.count/3;}});
      this.gpuStats=stats;buffer.unmap();
    }).catch(()=>{}).finally(()=>{buffer.destroy();if(this.gpuStatsBuffer===buffer)this.gpuStatsBuffer=undefined;this.gpuStatsBusy=false;});};
  }
  private plantRoots=new PlantRoots();
  private prepareGpuScenery(drawn:Resident[],signature:string,damageVisibility:string,camera:PlayerCamera) {
    const origin:Point3=[Math.floor(camera.position[0]/1024)*1024,0,Math.floor(camera.position[2]/1024)*1024];
    const originChanged=origin[0]!==this.gpuOrigin[0]||origin[2]!==this.gpuOrigin[2];
    this.gpuOrigin=origin;
    const naturalSignature=`${signature}/${damageVisibility}/${this.propInfoSignature}/${this.frontToBack}/${origin}`;
    const structureRevision=this.buildScene?this.buildScene.revision-this.buildScene.miningRevision:0;
    const builtSignature=`${structureRevision}/${damageVisibility}/${this.propInfoSignature}/${this.frontToBack}/${origin}`;
    const settings=qualities[this.quality];
    const rebuild=(old:GpuSceneryDraw[],natural:boolean)=>{
      if(natural)this.plantRoots.reset(this.buildScene);
      // Candidate data is shared across material parts and LODs.
      const groups=new Map<string,{meshes:Mesh[][];tree:boolean;view:GpuSceneryCandidate[];shadow:GpuSceneryCandidate[]}>();
      const add=(prop:Prop,id:string,chunk?:Resident)=>{
        if((!natural||prop.kind==='rock'||prop.kind==='windfall'||isTreeKind(prop.kind))&&(this.buildScene?.edits.get(id)?.removed||this.damaged.has(id)))return;
        const info=this.renderInfo(prop,settings,!natural),key=`${prop.kind}/${prop.variant}/${prop.aperture??''}`;
        let group=groups.get(key);if(!group){group={meshes:info.meshes,tree:info.tree,view:[],shadow:[]};groups.set(key,group);}
        const transform=new Float32Array([prop.x-origin[0],prop.y,prop.z-origin[2],prop.scale,...orientation(prop.normal??[0,1,0],prop.rotation)]);
        const candidate:GpuSceneryCandidate={transform,sphere:[prop.x-origin[0],info.centerY,prop.z-origin[2],info.radius],horizontal:[prop.x-origin[0],prop.z-origin[2]],maxRange:natural?1000:1e20,natural,range:info.range,boundaries:info.boundaries};
        if(chunk){const d=chunk.data,e=BASE_CHUNK*2**d.level;candidate.chunk={x:d.x-origin[0],z:d.z-origin[2],extent:e,sphere:[d.x+e/2-origin[0],(d.minHeight+d.maxHeight)/2+40,d.z+e/2-origin[2],Math.hypot(e/2+40,e/2+40,(d.maxHeight-d.minHeight)/2+80)]};}
        group.view.push(candidate);
        const casts=!natural||prop.kind!=='grass'&&prop.kind!=='algae';
        if(casts)group.shadow.push({...candidate,boundaries:info.shadowBoundaries});
        if(natural&&['grass','pebble','algae','bush'].includes(prop.kind))
          this.plantRoots.track(prop,group.view,casts?group.shadow:undefined);
      };
      if(natural){for(const chunk of drawn)if(chunk.data.level<=4)for(const prop of chunk.placedProps??[])add(prop,naturalId(prop),chunk);}
      else for(const solid of this.buildScene?.placed.values()??[])add(solid.prop,solid.id);
      const result:GpuSceneryDraw[]=[],retained=new Set<GpuSceneryBatch>();
      const reusable=new Map<Mesh,Map<string,GpuSceneryDraw>>();
      for(const draw of old){let slots=reusable.get(draw.mesh);if(!slots){slots=new Map();reusable.set(draw.mesh,slots);}slots.set(`${draw.group}/${draw.shadow}/${draw.level}/${draw.bin}`,draw);}
      const emit=(mesh:Mesh,candidates:GpuSceneryCandidate[],config:GpuSceneryConfig,shadow:boolean,bin:number,group:string)=>{
        const previous=reusable.get(mesh)?.get(`${group}/${shadow}/${config.level}/${bin}`);
        let batch:GpuSceneryBatch;
        if(previous&&candidates.length<=previous.batch.capacity){batch=previous.batch;batch.replace(candidates,config);retained.add(batch);}
        else batch=this.gpuCuller!.createBatch(candidates,config,1.2,natural?0:1);
        result.push({mesh,batch,shadow,bin,level:config.level,group});
      };
      try{
        for(const [groupKey,group] of groups){
          // Each LOD already selects a distance interval (including its fade).
          // Use it as the coarse depth order without running the entire GPU
          // selection and indexed draw three times for each mesh.
          for(let level=0;level<group.meshes.length;level++)for(const mesh of group.meshes[level]??[]){
            emit(mesh,group.view,{mode:'view',level,boundaries:[],range:settings.trees,tree:group.tree&&natural,
              indexCount:mesh.count},false,this.frontToBack?level:0,groupKey);
          }
          const offset=group.tree?settings.shadowLodOffset:0;
          if(group.shadow.length)for(let level=0;level<group.meshes.length-offset;level++)for(const mesh of group.meshes[level+offset]??[]){
            emit(mesh,group.shadow,{mode:'shadow',level:level+offset,boundaries:[],range:settings.trees,tree:group.tree,shadowLodOffset:offset,indexCount:mesh.count},true,0,groupKey);
          }
        }
      }catch(error){for(const draw of result)draw.batch.dispose();throw error;}
      for(const draw of old)if(!retained.has(draw.batch))draw.batch.dispose();this.gpuRebuilds++;
      return result.sort((a,b)=>a.bin-b.bin);
    };
    let rebuilt=false;
    if(originChanged||naturalSignature!==this.gpuNaturalSignature){rebuilt=true;this.gpuNaturalDraws=rebuild(this.gpuNaturalDraws,true);this.gpuNaturalSignature=naturalSignature;}
    if(originChanged||builtSignature!==this.gpuBuiltSignature){rebuilt=true;this.gpuBuiltDraws=rebuild(this.gpuBuiltDraws,false);this.gpuBuiltSignature=builtSignature;}
    this.plantRoots.flush(this.gpuCuller!);
    if(rebuilt){this.gpuDraws=[...this.gpuNaturalDraws,...this.gpuBuiltDraws].sort((a,b)=>a.bin-b.bin);this.gpuBatches=this.gpuDraws.map(draw=>draw.batch);}
  }
  private append(mesh:Mesh,values:Float32Array,shadow=false,distance=Infinity,target?:Map<Mesh,Batch>) {
    const collection=target??(shadow?this.shadowBatches:this.frontToBack&&distance<100?this.nearBatches:this.frontToBack&&distance<250?this.middleBatches:this.batches);
    let batch=collection.get(mesh);
    if(!batch) {batch={mesh,shadow,nearest:Infinity,buffer:this.device.createBuffer({size:44*256,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST}),capacity:256,instances:new Float32Array(256*11),count:0};collection.set(mesh,batch);}
    if(batch.count===batch.capacity) {
      batch.capacity*=2;const instances=new Float32Array(batch.capacity*11);instances.set(batch.instances);batch.instances=instances;
      batch.buffer.destroy();batch.buffer=this.device.createBuffer({size:batch.capacity*44,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
    }
    batch.instances.set(values,batch.count*11);batch.count++;batch.nearest=Math.min(batch.nearest,distance);
  }
  /** Cull the small inner cascade independently. Only scan nearby tiles. This
   * avoids submitting all of the GPU's kilometre-wide indirect batches twice. */
  private collectDetailCasters(camera:PlayerCamera,drawn:Resident[],planes:Float32Array[],settings:QualitySettings,batches=this.detailBatches){
    const [eyeX,eyeY,eyeZ]=camera.position,reach=batches===this.coverBatches?COVER_RADIUS*1.5+28:96+settings.detailShadowRadius;
    for(const batch of batches.values())batch.count=0;
    const submit=(prop:Prop,id:string,built:boolean)=>{
      if(prop.kind==='algae'||prop.kind==='grass'||this.buildScene?.edits.get(id)?.removed||this.damaged.has(id))return;
      const x=prop.x-eyeX,z=prop.z-eyeZ;
      if(x*x+z*z>reach*reach)return;
      const info=this.renderInfo(prop,settings,built);
      if(!sphereInFrustum(planes,x,info.centerY-eyeY,z,info.radius))return;
      const level=info.tree&&(x*x+z*z>32*32||this.quality==='low')?1:0;
      const values=this.instance(prop,camera);
      values[8]=1;values[9]=0;values[10]=1;
      for(const mesh of info.meshes[level])this.append(mesh,values,true,0,batches);
    };
    for(const {data,placedProps} of drawn){
      if(!placedProps?.length)continue;
      const e=BASE_CHUNK*2**data.level;
      if(data.x>eyeX+reach||data.x+e<eyeX-reach||data.z>eyeZ+reach||data.z+e<eyeZ-reach)continue;
      for(const prop of placedProps)if(prop.kind!=='grass'&&prop.kind!=='algae')submit(prop,naturalId(prop),false);
    }
    for(const {prop,id} of this.buildScene?.placed.query(eyeX,eyeZ,reach)??[])submit(prop,id,true);
    for(const {record,meshes} of this.damaged.values()){
      if(record.removed||record.prop.kind==='terrain')continue;
      const p=record.pose?.position??[record.prop.x,record.prop.y,record.prop.z];
      const x=p[0]-eyeX,y=p[1]-eyeY,z=p[2]-eyeZ;
      if(x*x+z*z>reach*reach)continue;
      const values=new Float32Array([x,y,z,record.prop.scale,...quaternion(record),1,0,1]);
      for(const mesh of meshes)this.append(mesh,values,true,0,batches);
    }
    for(const batch of batches.values())if(batch.count)this.write(batch.buffer,batch.instances.subarray(0,batch.count*11));
  }
  // The crew moves independently of static visibility. Reuse its small set
  // of transforms in both the opaque pass and the sun maps.
  private prepareCrew(camera:PlayerCamera,lightPlanes:Float32Array[],now:number){
    for(const batch of this.crewBatches.values())batch.count=0;
    for(const player of this.remotePlayers){
      const [x,y,z]=player.rest?.position??player.feet;
      const distance=Math.hypot(x-camera.position[0],z-camera.position[2]);
      if(!camera.visible(x,y+1,z,1.67,256)&&
         !sphereInFrustum(lightPlanes,x-camera.position[0],y+1-camera.position[1],z-camera.position[2],1.67))continue;
      const far=distance>26;
      this.crew.pose(player,camera.position,now,far,(joint,values)=>{
        const key='crew-'+joint+(far?'-far':'');
        let mesh=this.meshes.get(key)?.[0];
        if(!mesh){mesh=this.mesh(survivorGeometry(joint,far));this.meshes.set(key,[mesh]);}
        this.append(mesh,values,false,distance,this.crewBatches);
      });
    }
    for(const batch of this.crewBatches.values())if(batch.count)
      this.write(batch.buffer,batch.instances.subarray(0,batch.count*11));
  }
  render(camera: PlayerCamera, stream: TerrainStream, time: number) {
    if (this.disposed) return;
    if(this.software?.busy){this.ingest(stream);return;}
    this.perception??=new HeadInjuryPerception(this.config.seed,(x,z)=>this.buildScene?.terrain(x,z).height??0);
    const hp=camera.character.health.head.hp,blur=headBlur(hp);
    if(blur!==this.visionBlur){this.visionBlur=blur;this.canvas.style.filter=blur>0?`blur(${blur.toFixed(2)}px)`:'';}
    this.perception.update(hp,camera.character.feet);
    if(hp<10)for(const solid of this.buildScene?.nearby(camera.character.feet[0],camera.character.feet[2],2)??[]){
      if(!this.perception.hidden(solid.id,solid.prop.x,solid.prop.z))continue;
      if(solid.colliders.some(c=>camera.character.feet[1]<c.top&&camera.character.feet[1]+camera.character.height>c.bottom&&(c.wall?wallContains(c,camera.character.feet[0],camera.character.feet[2],.43):Math.hypot(camera.character.feet[0]-c.x,camera.character.feet[2]-c.z)<c.radius+.43)))this.perception.reveal(solid.id);
    }
    let stage=this.profiler.mark();
    this.frameNumber++; this.resize(); this.updateShadows(); this.ingest(stream); this.drawCalls = 0; this.triangles = 0;
    this.profiler.endStage('ingest',stage);stage=this.profiler.mark();
    const matrices = camera.matrices(this.size[0] / this.size[1], Math.max(this.distance * 1.5, 5500));
    this.conditions=weather(this.world.seed,this.islandAge);
    const daylight=daylightLighting(this.daylightHour),sun=shadowDirection(daylight.primary);
    const quality=qualities[this.quality];
    const distant=sunCascade(camera.position,sun,quality.shadowRadius,quality.shadowSize);
    const cover=skyColumn(camera.position);
    const detail=sunCascade(camera.position,sun,quality.detailShadowRadius,quality.detailShadowSize);
    const light=distant.matrix,lightPlanes=distant.planes,viewPlanes=frustumPlanes(matrices.vp);
    this.uniformValues.set(matrices.vp, 0); this.uniformValues.set(matrices.inverse, 16); this.uniformValues.set(light, 32);
    const waterDepth=Math.max(0,(camera.character.waterLevel??camera.position[1])-camera.position[1]);
    this.uniformValues.set([camera.position[0], camera.position[1], camera.position[2], waterDepth], 48);
    this.postValues.set([waterDepth,time,daylight.exposure,quality.contactSamples]);this.write(this.postUniform,this.postValues);
    this.activePointLights=packLighting(this.lightingValues,daylight,camera.position,this.buildScene?[...this.buildScene.placed.query(camera.position[0],camera.position[2],128),...[...this.buildScene.edits.objects.values()].filter(r=>r.fall&&!r.removed&&objectRegistry.get(r.prop.kind)?.light).map(r=>this.buildScene!.solid(r.prop,r.id))]:[],quality.pointLights,time);
    let sprayZones=0;
    if(this.world.water.spring){
      for(const {lip,run,pool} of this.world.water.spring.falls){
        const x=lip.x-run-camera.position[0],y=pool.level-camera.position[1],z=lip.z-camera.position[2];
        if(x*x+y*y+z*z>=85*85)continue;
        this.lightingValues.set([x,y,z,lip.width],LIGHTING_FLOATS-24+4*sprayZones++);
      }
    }
    this.lightingValues.set(cover.relative,LIGHTING_FLOATS-16);
    if(this.world.relief){
      const {x,z,scale}=this.world.relief.cove;
      this.lightingValues.set([x,z,scale,this.world.relief.shelf],LIGHTING_FLOATS-12);
    }
    const climate=this.conditions;
    this.lightingValues.set([climate.cloud,climate.rain,climate.wind,climate.mist,
      this.islandAge%86400,quality.contactSamples,sprayZones,0],LIGHTING_FLOATS-8);
    this.write(this.lightingUniform,this.lightingValues);
    this.uniformValues.set([...sun, distant.texel], 52); this.uniformValues.set([time, this.distance, ...this.size], 56);
    this.uniformValues.set([quality.shadowFilter, this.config.islandSizeMeters, 0, 0], 60);
    new Uint32Array(this.uniformValues.buffer)[63] = this.world.seed;
    this.write(this.uniform, this.uniformValues);
    this.uniformValues.set(detail.matrix,32);
    this.uniformValues[55]=detail.texel;
    this.uniformValues[61]=1/quality.detailShadowRadius;
    this.write(this.detailUniform,this.uniformValues);
    this.profiler.endStage('frameSetup',stage);stage=this.profiler.mark();
    const drawKeyRevision=`${this.topologyRevision}/${stream.revision}`;
    if(drawKeyRevision!==this.drawKeyRevision) {
      this.drawKeyRevision=drawKeyRevision;
      this.cachedDrawKeys=stream.drawKeys(new Set(this.chunks.keys()));
      this.cachedDrawChunks=this.cachedDrawKeys.map(key=>this.chunks.get(key)!);
    }
    const drawKeys=this.cachedDrawKeys;
    const drawn = this.cachedDrawChunks;
    const gradeRevision=this.buildScene?this.buildScene.terrainRevision-this.buildScene.miningRevision:0;
    const signature=`${this.topologyRevision}/${drawKeys.join('|')}/${gradeRevision}`;
    const topologyChanged=signature!==this.topologySignature;
    this.topologySignature=signature;
    const neighborhoods=topologyChanged?indexChunkNeighborhoods(drawn.map(chunk=>chunk.data),BASE_CHUNK):undefined;
    if(topologyChanged) {
    // Only the tiles whose bounds touch each edge can affect seam stitching.
    for(let index=0;index<drawn.length;index++) {
      const chunk=drawn[index],d=chunk.data,extent=BASE_CHUNK*2**d.level,neighbors=neighborhoods!.seamLevels[index];
      const floorSignature=this.buildScene?.gradingSignature(d.x,d.z,extent)??'';
      const signature = `${neighbors.join(':')}/${floorSignature}`;
      if (signature !== chunk.seam) {
        const vertices = gradedChunk(this.buildScene,this.world,d,neighbors);
        this.write(chunk.mesh.vertex,terrainVertices(vertices)); chunk.seam = signature; chunk.surfaceVertices = vertices;
        let min=Infinity,max=-Infinity;for(let i=1;i<vertices.length;i+=VERTEX_FLOATS){min=Math.min(min,vertices[i]);max=Math.max(max,vertices[i]);}chunk.renderBounds=[min,max];
      }
    }
    }
    this.profiler.endStage('seams',stage);stage=this.profiler.mark();
    // Finish all seams before fitting footprints; big outcrops can span neighboring tiles.
    if(topologyChanged)for(let index=0;index<drawn.length;index++) {
      const chunk=drawn[index];
      if (!chunk.data.props.length) continue;
      const d=chunk.data,nearby=neighborhoods!.supportIndices[index].map(i=>drawn[i]);
      const signature = nearby.map(other => `${other.data.key}/${other.seam}`).join('|');
      if (signature === chunk.support) continue;
      chunk.support = signature;
      const tiles = [chunk, ...nearby.filter(other => other !== chunk)].map(other => ({ data: other.data, vertices: other.surfaceVertices ?? other.data.vertices }));
      chunk.placedProps = d.props.filter(prop=>!['grass','pebble','algae'].includes(prop.kind)||!this.buildScene?.floorAt(prop.x,prop.z)).map(prop => {
        if(prop.kind==='rock'&&prop.variant>=FIRST_STRATUM)return prop;
        const surface = surfaceOnMesh(d, chunk.surfaceVertices!, prop.x, prop.z);
        if(prop.kind==='windfall')return {...prop,y:surface.height};
        if (prop.kind === 'pebble') return { ...prop, y: surface.height - .08 * prop.scale, normal: surface.normal };
        if(prop.kind==='grass'&&prop.variant>=4)return {...prop,y:surface.height-.028,normal:surface.normal};
        if (prop.kind !== 'rock') return { ...prop, y: surface.height - (prop.kind === 'grass'||prop.kind==='algae' ? .04 : .20) };
        const rotation = orientation(surface.normal, prop.rotation);
        const y = embeddedRockHeight(this.rockShapes[prop.variant], prop.x, prop.z, prop.scale, rotation,
          (x, z) => surfaceFromTiles(tiles, x, z)?.height ?? this.world.height(x, z));
        return { ...prop, y, normal: surface.normal };
      });
      chunk.colliders=d.level===0?chunk.placedProps.flatMap(prop=>{if(prop.kind==='windfall')return boxColliders(prop)!.map(c=>({...c,solidId:naturalId(prop)}));const collider=playerCollider(prop,this.rockShapes[prop.variant]);return collider?[Object.assign(collider,{solidId:naturalId(prop)})]:[];}):[];
    }
    if(topologyChanged) {
      this.collisionTiles.clear();
      for(const chunk of drawn)if(chunk.data.level===0)this.collisionTiles.set(chunk.data.key,chunk);
    }
    this.profiler.endStage('placement',stage);stage=this.profiler.mark();
    const visible: Resident[] = [], shadowChunks: Resident[] = [];
    const positionChanged=topologyChanged||camera.position[0]!==this.instancePosition[0]||camera.position[1]!==this.instancePosition[1]||camera.position[2]!==this.instancePosition[2];
    this.instancePosition[0]=camera.position[0];this.instancePosition[1]=camera.position[1];this.instancePosition[2]=camera.position[2];
    for (const chunk of drawn) {
      chunk.lastUsed = this.frameNumber;
      const e = BASE_CHUNK * 2 ** chunk.data.level, cx = chunk.data.x + e / 2, cz = chunk.data.z + e / 2;
      const [min,max]=chunk.renderBounds??[chunk.data.minHeight,chunk.data.maxHeight];
      const cy = (min + max) / 2;
      const radius = Math.hypot(e / 2, e / 2, (max - min) / 2);
      if(positionChanged) {
        this.instanceValues.set([chunk.data.x-camera.position[0],-camera.position[1],chunk.data.z-camera.position[2],1,0,0,0,1]);
        this.write(chunk.instance,this.instanceValues);
      }
      if (Math.hypot(cx-camera.position[0],cy-camera.position[1],cz-camera.position[2])<=this.distance+radius&&sphereInFrustum(viewPlanes,cx-camera.position[0],cy-camera.position[1],cz-camera.position[2],radius)) visible.push(chunk);
      if (sphereInFrustum(lightPlanes,cx-camera.position[0],cy-camera.position[1],cz-camera.position[2],radius)) shadowChunks.push(chunk);
    }
    // Opaque terrain writes depth first, rejecting hidden fragments in farther tiles.
    visible.sort((a,b)=>Math.hypot(a.data.x-camera.position[0],a.data.z-camera.position[2])-Math.hypot(b.data.x-camera.position[0],b.data.z-camera.position[2]));
    this.profiler.endStage('terrainCull',stage);stage=this.profiler.mark();
    const origin=[Math.floor(camera.position[0]/1024)*1024,Math.floor(camera.position[2]/1024)*1024];
    const damageRevision=`${this.buildScene?.revision??0}/${this.damageGeometryRevision}`;
    if(damageRevision!==this.damageVisibilityRevision) {
      this.damageVisibilityRevision=damageRevision;
      const damageVisibility=[...this.buildScene?.edits.objects.values()??[]].filter(r=>r.removed).map(r=>r.id).sort().join('|')+'/'+[...this.damaged.keys()].sort().join('|');
      if(damageVisibility!==this.damageVisibility){this.damageVisibility=damageVisibility;this.farChunks=new WeakMap();this.farSignature='';}
    }
    const damageVisibility=this.damageVisibility;
    const farSignature=`${signature}/${origin.join(',')}/${damageVisibility}`;
    if(farSignature!==this.farSignature) {
      this.farSignature=farSignature;this.farOrigin=origin;
      for(const batch of this.farBatches.values())batch.count=0;
      for(const chunk of drawn) {
        const props=chunk.placedProps;if(!props)continue;
        let packed=this.farChunks.get(props);
        if(!packed) {
          packed=new Map();
          for(const prop of props)if(!this.buildScene?.edits.get(naturalId(prop))?.removed&&!this.damaged.has(naturalId(prop)))if(isTreeKind(prop.kind))for(const mesh of this.meshes.get(`${prop.kind}-${prop.variant}-lod3`)!) {
            let group=packed.get(mesh);if(!group){group={props:[],values:new Float32Array()};packed.set(mesh,group);}group.props.push(prop);
          }
          for(const group of packed.values()) {
            group.values=new Float32Array(group.props.length*11);
            for(let i=0;i<group.props.length;i++) {
              group.values.set(this.instance(group.props[i],camera),i*11);
              group.values[i*11+8]=1;group.values[i*11+9]=0;group.values[i*11+10]=1;
            }
          }
          this.farChunks.set(props,packed);
        }
        // Reuse unchanged tile transforms and bulk-copy each model group. Coordinates
        // still derive from the original doubles, retaining camera-relative precision.
        for(const [mesh,group]of packed) {
          let batch=this.farBatches.get(mesh);
          if(!batch) {batch={mesh,shadow:false,nearest:Infinity,buffer:this.device.createBuffer({size:44*256,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST}),capacity:256,instances:new Float32Array(256*11),count:0};this.farBatches.set(mesh,batch);}
          const required=batch.count+group.props.length;
          if(required>batch.capacity) {
            while(batch.capacity<required)batch.capacity*=2;
            const values=new Float32Array(batch.capacity*11);values.set(batch.instances);batch.instances=values;
            batch.buffer.destroy();batch.buffer=this.device.createBuffer({size:batch.capacity*44,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
          }
          const offset=batch.count*11;batch.instances.set(group.values,offset);
          for(let i=0;i<group.props.length;i++) {
            const prop=group.props[i],at=offset+i*11;
            batch.instances[at]=prop.x-origin[0];batch.instances[at+1]=prop.y;batch.instances[at+2]=prop.z-origin[1];
          }
          batch.count=required;
        }
      }
      for(const batch of this.farBatches.values())if(batch.count)this.write(batch.buffer,batch.instances.subarray(0,batch.count*11));
    }
    const handoff=quality.treeLod[2];
    this.instanceValues.set([this.farOrigin[0]-camera.position[0],-camera.position[1],this.farOrigin[1]-camera.position[2],quality.trees,handoff.distance-handoff.width/2,handoff.distance+handoff.width/2,0,0]);
    this.write(this.farUniform,this.instanceValues);
    this.profiler.endStage('distantScenery',stage);stage=this.profiler.mark();
    const propInfoSignature=`${this.size[1]}/${this.quality}`;
    if(propInfoSignature!==this.propInfoSignature){this.propInfoSignature=propInfoSignature;this.propRenderInfo=new WeakMap();}
    const gpuMode=this.gpuCullingEnabled&&!!this.gpuCuller&&hp>=10;
    this.gpuActive=gpuMode;
    if(gpuMode)this.prepareGpuScenery(drawn,signature,damageVisibility,camera);
    const scenerySignature=`${gpuMode}/${signature}/${camera.position.join(',')}/${camera.yaw}/${camera.pitch}/${this.quality}/${sun.join(',')}/${this.size.join(',')}/${this.frontToBack}/${this.buildScene?.revision??0}/${this.damageGeometryRevision}/${this.perception.signature}`;
    const sceneryChanged=scenerySignature!==this.scenerySignature;
    this.scenerySignature=scenerySignature;
    if(sceneryChanged) {
    for (const batch of [...this.viewBatchGroups.flatMap(m=>[...m.values()]),...this.shadowBatches.values()]) {batch.count=0;batch.nearest=Infinity;}
    const settings = qualities[this.quality];
    if(!gpuMode){
    const sceneryChunks = drawn.filter(c => c.data.level <= 4);
    if(this.frontToBack)sceneryChunks.sort((a,b)=>Math.hypot(a.data.x-camera.position[0],a.data.z-camera.position[2])-Math.hypot(b.data.x-camera.position[0],b.data.z-camera.position[2]));
    for (const chunk of sceneryChunks) {
      const d=chunk.data,e=BASE_CHUNK*2**d.level,cx=d.x+e/2-camera.position[0],cz=d.z+e/2-camera.position[2],cy=(d.minHeight+d.maxHeight)/2+40-camera.position[1];
      const chunkRadius=Math.hypot(e/2+40,e/2+40,(d.maxHeight-d.minHeight)/2+80);
      if(!sphereInFrustum(viewPlanes,cx,cy,cz,chunkRadius)&&!sphereInFrustum(lightPlanes,cx,cy,cz,chunkRadius))continue;
      if(Math.hypot(Math.max(d.x-camera.position[0],0,camera.position[0]-d.x-e),Math.max(d.z-camera.position[2],0,camera.position[2]-d.z-e))>1000)continue;
      for (const prop of chunk.placedProps ?? []) {
      if(['grass','pebble','algae','bush'].includes(prop.kind)&&uprooted(this.buildScene,prop))continue;
      if((prop.kind==='rock'||prop.kind==='windfall'||isTreeKind(prop.kind))&&(this.buildScene?.edits.get(naturalId(prop))?.removed||this.damaged.has(naturalId(prop))))continue;
      const distance = Math.hypot(prop.x - camera.position[0], prop.z - camera.position[2]);
      if(distance>1000)continue;
      const info=this.renderInfo(prop,settings),{tree,radius,range,boundaries}=info;
      const x=prop.x-camera.position[0],y=info.centerY-camera.position[1],z=prop.z-camera.position[2];
      const caster=prop.kind!=='grass'&&prop.kind!=='algae'&&distance<settings.shadowCasterRange+radius&&sphereInFrustum(lightPlanes,x,y,z,radius);
      const inView=distance<=range&&sphereInFrustum(viewPlanes,x,y,z,radius)&&!this.perception.hidden(naturalId(prop),prop.x,prop.z);
      if(!inView&&!caster)continue;
      const values=this.instance(prop,camera);
      if(inView)for(const entry of lodEntries(distance,boundaries)) {
        if(tree&&entry.level===3)continue;
        values[8]=entry.threshold;values[9]=entry.outgoing?1:0;values[10]=tree?1:rangeFade(distance,range);
        for(const mesh of info.meshes[entry.level])this.append(mesh,values,false,distance);
      }
      // Use geometry for the nearby sun map, including casters outside the camera.
      if(caster)for(const entry of lodEntries(distance,info.shadowBoundaries)) {
        values[8]=entry.threshold;values[9]=entry.outgoing?1:0;values[10]=1;
        for(const mesh of info.meshes[entry.level+(tree?settings.shadowLodOffset:0)])this.append(mesh,values,true);
      }
    }
    }
    }
    if(!gpuMode)for(const solid of this.buildScene?.placed.query(camera.position[0],camera.position[2],settings.trees)??[]) {
      if(this.buildScene?.edits.get(solid.id)?.removed||this.damaged.has(solid.id))continue;
      const prop=solid.prop,distance=Math.hypot(prop.x-camera.position[0],prop.z-camera.position[2]),info=this.renderInfo(prop,settings,true),x=prop.x-camera.position[0],y=info.centerY-camera.position[1],z=prop.z-camera.position[2];
      const inView=distance<=info.range&&sphereInFrustum(viewPlanes,x,y,z,info.radius)&&!this.perception.hidden(solid.id,prop.x,prop.z),caster=distance<settings.shadowCasterRange+info.radius&&sphereInFrustum(lightPlanes,x,y,z,info.radius);
      if(!inView&&!caster)continue;const values=this.instance(prop,camera);
      if(inView)for(const entry of lodEntries(distance,info.boundaries)){values[8]=entry.threshold;values[9]=entry.outgoing?1:0;values[10]=rangeFade(distance,info.range);for(const mesh of info.meshes[entry.level])this.append(mesh,values,false,distance);}
      if(caster)for(const entry of lodEntries(distance,info.shadowBoundaries)){values[8]=entry.threshold;values[9]=entry.outgoing?1:0;values[10]=1;for(const mesh of info.meshes[entry.level+(info.tree?settings.shadowLodOffset:0)])this.append(mesh,values,true);}
    }
    for(const {record,meshes,lods}of this.damaged.values()){if(record.removed||record.prop.kind==='terrain')continue;const p=record.pose?.position??[record.prop.x,record.prop.y,record.prop.z],distance=Math.hypot(p[0]-camera.position[0],p[2]-camera.position[2]);if(distance>settings.trees)continue;const bounds=record.fragmentBounds??record.source.bounds,center=worldPoint(record,bounds[0].map((v,k)=>(v+bounds[1][k])/2)as [number,number,number]),radius=Math.hypot(...bounds[1].map((v,k)=>(v-bounds[0][k])/2))*record.prop.scale+3,inView=sphereInFrustum(viewPlanes,center[0]-camera.position[0],center[1]-camera.position[1],center[2]-camera.position[2],radius),caster=distance<settings.shadowCasterRange+radius&&sphereInFrustum(lightPlanes,center[0]-camera.position[0],center[1]-camera.position[1],center[2]-camera.position[2],radius);if(!inView&&!caster)continue;const q=quaternion(record),values=new Float32Array([p[0]-camera.position[0],p[1]-camera.position[1],p[2]-camera.position[2],record.prop.scale,...q,1,0,rangeFade(distance,settings.trees)]);const levels=[meshes,...lods],entries=lodEntries(distance,lods.length?settings.treeLod.slice(0,lods.length):[]);for(const entry of entries){values[8]=entry.threshold;values[9]=entry.outgoing?1:0;for(const mesh of levels[entry.level]){if(inView)this.append(mesh,values,false,distance);if(caster)this.append(mesh,values,true);}}}
    for(const prop of this.perception.ghosts){const distance=Math.hypot(prop.x-camera.position[0],prop.z-camera.position[2]);if(distance>38)continue;const info=this.renderInfo(prop,settings,true);if(!camera.visible(prop.x,info.centerY,prop.z,info.radius,this.distance))continue;const values=this.instance(prop,camera);values[10]=1;for(const mesh of info.meshes[0])this.append(mesh,values,false,distance);}
    this.visibleBatches=this.viewBatchGroups.flatMap(m=>[...m.values()].filter(b=>b.count).sort((a,b)=>this.frontToBack?a.nearest-b.nearest:0));
    this.casterBatches=[...this.shadowBatches.values()].filter(b=>b.count);
    }
    const vp=matrices.vp;
    const ids=new Set(this.remotePlayers.map(p=>p.id));
    this.crew.prune(ids);
    for(const [id,label]of this.labels)if(!ids.has(id)){label.remove();this.labels.delete(id);}
    for(const player of this.remotePlayers){
      let label=this.labels.get(player.id);
      if(!label){
        label=document.createElement('span');label.className='player-nickname';
        document.body.append(label);this.labels.set(player.id,label);
      }
      if(label.textContent!==player.nickname)label.textContent=player.nickname;
      const height=player.rest?.kind==='lie'?.19:player.rest?.kind==='sit'?.31:player.posture==='crawl'?1.13:
        player.posture==='crouch'?1.61:player.swimming?1.93:CHARACTER.height+.116;
      const origin=player.rest?restEye(player.rest):player.feet;
      const dx=origin[0]-camera.position[0],dy=origin[1]+height-camera.position[1],dz=origin[2]-camera.position[2];
      const w=vp[3]*dx+vp[7]*dy+vp[11]*dz+vp[15],x=vp[0]*dx+vp[4]*dy+vp[8]*dz+vp[12],y=vp[1]*dx+vp[5]*dy+vp[9]*dz+vp[13];
      label.hidden=w<=0||w>52||Math.abs(x)>w||Math.abs(y)>w;
      if(label.hidden)continue;
      label.style.left=(x/w*.5+.5)*innerWidth+'px';label.style.top=(-y/w*.5+.5)*innerHeight+'px';
    }
    this.profiler.endStage('scenery',stage);stage=this.profiler.mark();
    this.prepareCrew(camera,detail.planes,time);
    if(sceneryChanged)for (const batch of [...this.visibleBatches,...this.casterBatches])this.write(batch.buffer,batch.instances.subarray(0,batch.count*11));
    this.profiler.endStage('instanceUpload',stage);stage=this.profiler.mark();
    const encoder = this.device.createCommandEncoder();this.gpuProfiler?.begin(this.frameNumber);
    const gpuDraws=gpuMode?this.gpuDraws:[];
    if(gpuMode){
      writeGpuSceneryFrame(this.device,this.gpuFrame!,{camera:[camera.position[0]-this.gpuOrigin[0],camera.position[1],camera.position[2]-this.gpuOrigin[2]],viewPlanes:Float32Array.from(viewPlanes.flatMap(p=>Array.from(p))),lightPlanes:Float32Array.from(lightPlanes.flatMap(p=>Array.from(p))),shadowCasterRange:quality.shadowCasterRange,naturalRange:1000});
      this.gpuCuller!.encode(encoder,this.gpuBatches,this.gpuFrame!,this.gpuProfiler?.pass(6));
    }else if(this.gpuProfiler?.sampling)this.gpuCuller?.encode(encoder,[],this.gpuFrame!,this.gpuProfiler.pass(6));

    const mines=[...this.damaged.values()].filter(d=>d.terrainInstance&&!d.record.removed);
    for(const d of mines){const p=d.record.prop;this.instanceValues.set([p.x-camera.position[0],p.y-camera.position[1],p.z-camera.position[2],1,0,0,0,1]);this.write(d.terrainInstance!,this.instanceValues);}
    const ground=this.groundBatches;
    ground.prepare(this.device,camera.position,this.distance,data=>this.mesh(data));
    const maskCells=mines.length?[...ground.visible,...mines]:ground.visible;
    this.groundMask.update(this.device,this.editLayout,this.damageGeometryRevision+ground.revision,maskCells,camera.position);
    const draw = (pass: GPURenderPassEncoder, mesh: Mesh, instances: GPUBuffer, count = 1,mode?:'shade'|'equal'|'depth'|'shadow') => {
      const material = this.materials.get(mesh.material); if (!material) throw new Error(`Unknown model material ${mesh.material}`);
      if(mesh.clipGroup&&mode){pass.setPipeline(this.editPipelines[mode]);pass.setBindGroup(2,mesh.clipGroup);}
      pass.setBindGroup(1, material); pass.setVertexBuffer(0, mesh.vertex); pass.setVertexBuffer(1, instances); pass.setIndexBuffer(mesh.index, mesh.indexFormat); pass.drawIndexed(mesh.count, count);
      if(mesh.clipGroup&&mode)pass.setPipeline(mode==='shadow'?this.sceneryShadowPipeline:mode==='depth'?this.sceneryDepthPipeline:mode==='equal'?this.sceneryEqualPipeline:this.sceneryPipeline);
      this.drawCalls++; this.triangles += mesh.count / 3 * count;
    };
    const drawGpu=(pass:GPURenderPassEncoder,draw:GpuSceneryDraw)=>{
      const mesh=draw.mesh,material=this.materials.get(mesh.material);if(!material)throw new Error(`Unknown model material ${mesh.material}`);
      pass.setBindGroup(1,material);pass.setVertexBuffer(0,mesh.vertex);pass.setVertexBuffer(1,draw.batch.instances,draw.batch.instanceOffset);pass.setIndexBuffer(mesh.index,mesh.indexFormat);pass.drawIndexedIndirect(draw.batch.indirect,draw.batch.indirectOffset);this.drawCalls++;
    };
    const drawTerrain=(pass:GPURenderPassEncoder,chunk:Resident,shadow:boolean)=>{
      const mask=this.groundMask.forTile(chunk.data.key);
      pass.setPipeline(mask?(shadow?this.minedShadowPipeline:this.minedPipeline):(shadow?this.shadowPipeline:this.scenePipeline));
      if(mask)pass.setBindGroup(2,mask);
      draw(pass,chunk.mesh,chunk.instance);
    };
    const drawMines=(pass:GPURenderPassEncoder,shadow:boolean,planes:Float32Array[])=>{
      pass.setPipeline(shadow?this.shadowPipeline:this.scenePipeline);
      for(const block of ground.draws){
        if(sphereInFrustum(planes,block.x,block.y,block.z,groundBatchRadius))draw(pass,block.mesh,block.instance);
      }
      // An unconverted journal entry can still use the old fine brick mesh.
      for(const d of mines){
        const p=d.record.prop,x=p.x-camera.position[0],y=p.y-camera.position[1],z=p.z-camera.position[2];
        if(!sphereInFrustum(planes,x+.5,y+.5,z+.5,1)||Math.hypot(x,z)>this.distance+2)continue;
        for(const mesh of d.meshes)draw(pass,mesh,d.terrainInstance!);
      }
    };
    const geometryKey=`${signature}/${this.quality}/${this.buildScene?.revision??0}/${this.damageGeometryRevision}/${ground.revision}/${this.shadowPoseRevision}`;
    // Vertical cover is independent of sun angle, wind and camera rotation.
    // Rebuild only on neighbourhood changes, not for individual rain drops.
    const coverKey=geometryKey+'/'+cover.key;
    if(this.coverSignature!==coverKey){
      this.coverSignature=coverKey;this.coverRefreshes++;
      this.uniformValues.set(cover.matrix,32);
      this.write(this.coverUniform,this.uniformValues);
      this.collectDetailCasters(camera,drawn,cover.planes,quality,this.coverBatches);
      const pass=encoder.beginRenderPass({label:'Overhead shelter',colorAttachments:[],depthStencilAttachment:{
        view:this.shelterMap.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}});
      pass.setPipeline(this.shadowPipeline);pass.setBindGroup(0,this.coverFrame);
      for(const chunk of drawn){
        const {x,z,level}=chunk.data,e=BASE_CHUNK*2**level,r=COVER_RADIUS+4;
        if(x>camera.position[0]+r||x+e<camera.position[0]-r||z>camera.position[2]+r||z+e<camera.position[2]-r)continue;
        drawTerrain(pass,chunk,true);
      }
      drawMines(pass,true,cover.planes);
      pass.setPipeline(this.sceneryShadowPipeline);
      for(const b of this.coverBatches.values())if(b.count)draw(pass,b.mesh,b.buffer,b.count,'shadow');
      pass.end();
    }
    const detailKey=geometryKey+'/'+detail.key;
    // Changes to edited objects and snapped origins are visible immediately.
    // Wind and moving players have a bounded refresh rate on the close map.
    if(!this.cacheStaticShadows||detailKey!==this.detailSignature||time-this.detailTime>=1/quality.detailShadowHz||time<this.detailTime){
      this.detailSignature=detailKey;this.detailTime=time;
      this.collectDetailCasters(camera,drawn,detail.planes,quality);
      const pass=encoder.beginRenderPass({label:'Close sun casters',colorAttachments:[],depthStencilAttachment:{
        view:this.detailShadow.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}});
      pass.setPipeline(this.shadowPipeline);pass.setBindGroup(0,this.detailFrame);
      for(const chunk of shadowChunks){
        const {x,z,level,minHeight,maxHeight}=chunk.data,e=BASE_CHUNK*2**level;
        const [min,max]=chunk.renderBounds??[minHeight,maxHeight];
        if(sphereInFrustum(detail.planes,x+e/2-camera.position[0],(min+max)/2-camera.position[1],z+e/2-camera.position[2],Math.hypot(e,e,max-min)/2))drawTerrain(pass,chunk,true);
      }
      drawMines(pass,true,detail.planes);
      pass.setPipeline(this.sceneryShadowPipeline);
      for(const b of this.detailBatches.values())if(b.count)draw(pass,b.mesh,b.buffer,b.count,'shadow');
      for(const b of this.crewBatches.values())if(b.count)draw(pass,b.mesh,b.buffer,b.count,'shadow');
      pass.end();
    }
    const staticKey=geometryKey+'/'+distant.key;
    const staticChanged=!this.cacheStaticShadows||staticKey!==this.staticShadowSignature;
    this.staticShadowSignature=staticKey;
    const staticCaster=(batch:{mesh:Mesh})=>batch.mesh.material.endsWith('-bark')&&batch.mesh.material!=='palm-bark'||batch.mesh.material==='rock'||batch.mesh.material.startsWith('wall-')||batch.mesh.material.startsWith('wood-')||['deck-cedar','brass','canvas-blue','binding','torch-wood','torch-head','linen','iron','brick','ember'].includes(batch.mesh.material);
    if(staticChanged||this.gpuProfiler?.sampling) {
      const pass=encoder.beginRenderPass({label:'Static sun casters',timestampWrites:this.gpuProfiler?.pass(0),colorAttachments:[],depthStencilAttachment:{view:this.staticShadowTexture.createView(),depthClearValue:1,depthLoadOp:staticChanged?'clear':'load',depthStoreOp:'store'}});
      if(staticChanged) {
        pass.setPipeline(this.shadowPipeline);pass.setBindGroup(0,this.frameOnly);
        for(const chunk of shadowChunks)drawTerrain(pass,chunk,true);drawMines(pass,true,lightPlanes);
        pass.setPipeline(this.sceneryShadowPipeline);
        for(const batch of this.casterBatches)if(staticCaster(batch))draw(pass,batch.mesh,batch.buffer,batch.count,'shadow');
        for(const draw of gpuDraws)if(draw.shadow&&staticCaster(draw))drawGpu(pass,draw);
      }
      pass.end();
    }
    encoder.copyTextureToTexture({texture:this.staticShadowTexture},{texture:this.shadowTexture},[this.shadowSize,this.shadowSize]);
    const shadow = encoder.beginRenderPass({ label: 'Moving sun casters', timestampWrites:this.gpuProfiler?.pass(1),colorAttachments: [], depthStencilAttachment: { view: this.shadowTexture.createView(), depthLoadOp: 'load', depthStoreOp: 'store' } });
    shadow.setPipeline(this.shadowPipeline); shadow.setBindGroup(0, this.frameOnly);
    shadow.setPipeline(this.sceneryShadowPipeline);
    for(const b of this.crewBatches.values())if(b.count)draw(shadow,b.mesh,b.buffer,b.count,'shadow');
    for (const batch of this.casterBatches)if(!staticCaster(batch))draw(shadow, batch.mesh, batch.buffer, batch.count,'shadow');
    for(const draw of gpuDraws)if(draw.shadow&&!staticCaster(draw))drawGpu(shadow,draw);
    shadow.end();
    let opaque = encoder.beginRenderPass({ label: 'Terrain, vegetation and sky', timestampWrites:this.gpuProfiler?.pass(2),colorAttachments: [{ view: this.opaque.createView(), clearValue: { r: .5, g: .7, b: .8, a: 1 }, loadOp: 'clear', storeOp: 'store' }], depthStencilAttachment: { view: this.depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    opaque.setPipeline(this.scenePipeline); opaque.setBindGroup(0, this.frameGroup);
    for (const chunk of visible) drawTerrain(opaque,chunk,false);drawMines(opaque,false,viewPlanes);
    // Only profiling splits the pass, to identify terrain vs vegetation cost.
    if(this.gpuProfiler?.sampling) {
      opaque.end();opaque=encoder.beginRenderPass({label:'Profile scenery and sky',timestampWrites:this.gpuProfiler?.pass(3),colorAttachments:[{view:this.opaque.createView(),loadOp:'load',storeOp:'store'}],depthStencilAttachment:{view:this.depth.createView(),depthLoadOp:'load',depthStoreOp:'store'}});
      opaque.setBindGroup(0,this.frameGroup);
    }
    if(this.depthPrepass){
      opaque.setPipeline(this.sceneryDepthPipeline);
      for(const b of this.crewBatches.values())if(b.count)draw(opaque,b.mesh,b.buffer,b.count,'depth');
      for(const batch of this.visibleBatches)if(batch.mesh.material!=='torch-flame'&&!batch.mesh.material.endsWith('lod3'))draw(opaque,batch.mesh,batch.buffer,batch.count,'depth');
      for(const draw of gpuDraws)if(!draw.shadow&&draw.mesh.material!=='torch-flame')drawGpu(opaque,draw);
    }
    opaque.setPipeline(this.depthPrepass?this.sceneryEqualPipeline:this.sceneryPipeline);
    for(const b of this.crewBatches.values())if(b.count)draw(opaque,b.mesh,b.buffer,b.count,this.depthPrepass?'equal':'shade');
    for(const batch of this.visibleBatches)if(batch.mesh.material!=='torch-flame'&&!batch.mesh.material.endsWith('lod3'))draw(opaque,batch.mesh,batch.buffer,batch.count,this.depthPrepass?'equal':'shade');
    for(const draw of gpuDraws)if(!draw.shadow&&draw.mesh.material!=='torch-flame')drawGpu(opaque,draw);
    opaque.setPipeline(this.sceneryPipeline);for(const batch of this.visibleBatches)if(batch.mesh.material==='torch-flame')draw(opaque,batch.mesh,batch.buffer,batch.count,this.depthPrepass?'equal':'shade');
    for(const draw of gpuDraws)if(!draw.shadow&&draw.mesh.material==='torch-flame')drawGpu(opaque,draw);
    opaque.setPipeline(this.impostorPipeline);opaque.setBindGroup(0,this.frameGroup);
    opaque.setBindGroup(2,this.farGroup);
    for(const batch of this.farBatches.values())if(batch.count)draw(opaque,batch.mesh,batch.buffer,batch.count,this.depthPrepass?'equal':'shade');
    const effectTime=performance.now();
    for(const {material,count,instances} of this.work.chips(effectTime,camera.position)){
      const key='chip-'+material;
      if(!this.chipInstances.has(material)){
        this.meshes.set(key,[this.mesh(chipGeometry(material))]);
        this.chipInstances.set(material,this.device.createBuffer({label:'Impact particles',size:chipLimit*44,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST}));
      }
      const buffer=this.chipInstances.get(material)!;
      this.write(buffer,instances);
      opaque.setPipeline(this.sceneryPipeline);opaque.setBindGroup(0,this.frameGroup);
      draw(opaque,this.meshes.get(key)![0],buffer,count);
    }
    opaque.setPipeline(this.skyPipeline); opaque.setBindGroup(0, this.frameOnly); opaque.draw(3);
    opaque.end();
    encoder.copyTextureToTexture({ texture: this.opaque }, { texture: this.composite }, { width: this.size[0], height: this.size[1] });
    // Manual depth rejection avoids sampling a simultaneously attached depth texture.
    const water = encoder.beginRenderPass({ label: 'Ocean, lakes and rivers', timestampWrites:this.gpuProfiler?.pass(4),colorAttachments: [{ view: this.composite.createView(), loadOp: 'load', storeOp: 'store' }],
      depthStencilAttachment:{view:this.waterDepth.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'} });
    water.setPipeline(this.waterPipeline); water.setBindGroup(0, this.frameGroup); water.setBindGroup(1, this.waterGroup);
    water.setVertexBuffer(0, this.waterMesh.vertex); water.setVertexBuffer(1,this.oceanInstance); water.setIndexBuffer(this.waterMesh.index, this.waterMesh.indexFormat); water.drawIndexed(this.waterMesh.count);
    for(const chunk of visible) if(chunk.water) {
      water.setVertexBuffer(0,chunk.water.vertex);water.setVertexBuffer(1,chunk.instance);water.setIndexBuffer(chunk.water.index,chunk.water.indexFormat);water.drawIndexed(chunk.water.count);
    }
    if(sprayZones>0&&waterDepth<.035){
      const droplets=this.quality==='low'?256:512;
      water.setPipeline(this.rainPipeline);water.setBindGroup(0,this.frameGroup);water.setBindGroup(1,this.waterGroup);
      water.draw(6,droplets*sprayZones,12);
      this.drawCalls++;this.triangles+=droplets*2*sprayZones;
    }
    if(climate.rain>.012&&waterDepth<.035){
      const layers=this.quality==='low'?2:this.quality==='medium'?3:4;
      water.setPipeline(this.rainPipeline);water.setBindGroup(0,this.frameGroup);water.setBindGroup(1,this.waterGroup);
      water.draw(12,1024*layers);
      this.drawCalls++;this.triangles+=4096*layers;
    }
    water.end();
    if(this.buildPreview) {
      const p=this.buildPreview,prop=p.prop,stem=`${prop.kind}-${prop.variant}`,parts=this.meshes.get(`${stem}-lod0`)!;
      const values=this.instance(prop,camera);values[8]=1;values[9]=0;values[10]=1;this.write(this.previewInstance,values);
      const brightness=p.valid?1-p.motion*.3:1;this.write(this.previewUniform,new Float32Array(p.valid?[.10*brightness,.62*brightness,1.7*brightness,1]:[1.8,.075,.045,1]));
      const pass=encoder.beginRenderPass({label:'Building ghost',colorAttachments:[{view:this.composite.createView(),loadOp:'load',storeOp:'store'}],depthStencilAttachment:{view:this.depth.createView(),depthLoadOp:'load',depthStoreOp:'store'}});
      pass.setPipeline(this.previewPipeline);pass.setBindGroup(0,this.frameGroup);pass.setBindGroup(2,this.previewGroup);for(const mesh of parts)draw(pass,mesh,this.previewInstance);pass.end();
    }
    const pose=this.work.pose(camera,this.size[0]/this.size[1],effectTime);
    if(pose&&this.work.tool!=='hands'){
      const key='equipped-'+this.work.tool;
      if(!this.meshes.has(key))this.meshes.set(key,toolGeometry(this.work.tool).map(g=>this.mesh(g)));
      this.write(this.toolInstance,pose);
      const pass=encoder.beginRenderPass({label:'First person tool',
        colorAttachments:[{view:this.composite.createView(),loadOp:'load',storeOp:'store'}],
        depthStencilAttachment:{view:this.waterDepth.createView(),depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'discard'}});
      pass.setPipeline(this.heldPipeline);pass.setBindGroup(0,this.frameGroup);
      for(const mesh of this.meshes.get(key)!)draw(pass,mesh,this.toolInstance);
      pass.end();
    }
    const post = encoder.beginRenderPass({ timestampWrites:this.gpuProfiler?.pass(5),colorAttachments: [{ view: (this.software?.target(this.size[0],this.size[1])??this.context.getCurrentTexture()).createView(), loadOp: 'clear', storeOp: 'store' }] });
    post.setPipeline(this.postPipeline); post.setBindGroup(0, this.postGroup); post.draw(3); post.end();
    this.software?.copy(encoder);
    const sampleGpuCounts=gpuMode?this.sampleGpuScenery(encoder,gpuDraws):undefined;
    this.gpuProfiler?.resolveInto(encoder);this.device.queue.submit([encoder.finish()]);
    this.reportEditSubmissions();
    this.gpuProfiler?.submitted();sampleGpuCounts?.();
    void this.software?.present().catch(error=>this.onFatal(String(error)));
    this.profiler.endStage('encodeSubmit',stage);
  }
  dispose() {this.plantRoots.reset();this.editObservers.length=0;for(const label of this.labels.values())label.remove();this.labels.clear();
    this.disposed = true;
    this.software?.dispose();
    this.gpuProfiler?.dispose();
    for(const draw of [...this.gpuNaturalDraws,...this.gpuBuiltDraws])draw.batch.dispose();this.gpuNaturalDraws=[];this.gpuBuiltDraws=[];this.gpuDraws=[];this.gpuBatches=[];this.gpuFrame?.destroy();this.gpuStatsBuffer?.destroy();this.gpuCuller?.dispose();
    this.impostors?.dispose();
    this.collisionTiles.clear();
    this.groundBatches.dispose();this.groundMask.dispose();
    for(const id of this.damaged.keys())this.removeDamagedMesh(id);this.treeGeometry.clear();
    this.chunks.forEach(c => this.destroyChunk(c)); this.chunks.clear();
    this.meshes.forEach(parts => parts.forEach(m => { m.vertex.destroy(); m.index.destroy(); }));
    if (this.waterMesh) { this.waterMesh.vertex.destroy(); this.waterMesh.index.destroy(); }
    this.oceanInstance?.destroy();
    this.toolInstance?.destroy();this.chipInstances.forEach(b=>b.destroy());this.chipInstances.clear();
    this.previewInstance?.destroy();this.previewUniform?.destroy();
    this.viewBatchGroups.forEach(m=>m.forEach(b=>b.buffer.destroy()));this.shadowBatches.forEach(b=>b.buffer.destroy());this.detailBatches.forEach(b=>b.buffer.destroy());this.coverBatches.forEach(b=>b.buffer.destroy());this.crewBatches.forEach(b=>b.buffer.destroy());this.farBatches.forEach(b=>b.buffer.destroy());this.farUniform?.destroy(); this.materialUniforms.forEach(b => b.destroy());
    this.textures.forEach(t => t.destroy()); this.targets.forEach(t => t.destroy());
    this.coverUniform?.destroy();this.shelterMap?.destroy();
    this.shadowTexture?.destroy();this.staticShadowTexture?.destroy();this.detailShadow?.destroy(); this.uniform?.destroy();this.detailUniform?.destroy();this.lightingUniform?.destroy();this.postUniform?.destroy(); this.context?.unconfigure(); this.device?.destroy();
  }
}
