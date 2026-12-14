import type {GpuSceneryCandidate,GpuSceneryConfig} from './gpu-scenery';

export const CANDIDATE_BYTES=128,INSTANCE_BYTES=44,SELECTION_BYTES=96,INDIRECT_BYTES=24,WORKGROUP_SIZE=64;
export interface SceneryDraw {
  readonly candidates:readonly GpuSceneryCandidate[];
  readonly config:GpuSceneryConfig;
  readonly capacity:number;
}
export interface Selection<T> {draws:T[];capacity:number}
interface Source<T> {candidates:readonly GpuSceneryCandidate[];selections:Selection<T>[]}
export interface SceneryPage<T> {
  sources:Source<T>[];
  candidates:number;
  instances:number;
  selections:number;
  draws:number;
}
export type PageLimits=Pick<GPUSupportedLimits,'maxBufferSize'|'maxStorageBufferBindingSize'|'maxComputeWorkgroupsPerDimension'>;

// A mesh can have several materials. They select exactly the same transforms
// even when the indexed draw arguments differ. LOD and shadow settings must
// stay distinct, including the per-model fallback for unscaled candidates.
function selectionKey(c:GpuSceneryConfig){
  return JSON.stringify([c.mode,c.level,c.tree,c.shadowLodOffset??0,c.range,c.distanceMin??0,c.distanceMax,
    c.boundaries.map(b=>[b.distance,b.width])]);
}

/** Fit all buffer bindings and dispatch dimensions, even when a single model
 * has to split across pages. Candidate arrays are copied once per page and
 * shared by all material parts and LODs in that page. */
export function planSceneryPages<T extends SceneryDraw>(draws:readonly T[],limits:PageLimits):SceneryPage<T>[] {
  const sources=new Map<readonly GpuSceneryCandidate[],Map<string,Selection<T>>>();
  for(const draw of draws){
    let parts=sources.get(draw.candidates);
    if(!parts){parts=new Map();sources.set(draw.candidates,parts);}
    const key=selectionKey(draw.config);
    let selection=parts.get(key);
    if(!selection){selection={draws:[],capacity:0};parts.set(key,selection);}
    selection.capacity=Math.max(selection.capacity,draw.capacity);
    selection.draws.push(draw);
  }
  const bytes=Math.min(limits.maxStorageBufferBindingSize,limits.maxBufferSize);
  const maxThreads=limits.maxComputeWorkgroupsPerDimension*WORKGROUP_SIZE;
  const pages:SceneryPage<T>[]=[];
  const create=():SceneryPage<T>=>({sources:[],candidates:0,instances:0,selections:0,draws:0});
  let page=create();
  for(const [candidates,parts]of sources){
    let source:Source<T>|undefined;
    for(const selection of parts.values()){
      const fits=()=>{
        const n=page.candidates+(source?0:candidates.length),drawCount=page.draws+selection.draws.length;
        return n<=maxThreads&&n*CANDIDATE_BYTES<=bytes&&
          drawCount<=maxThreads&&drawCount*INDIRECT_BYTES<=bytes&&
          (page.instances+selection.capacity)*INSTANCE_BYTES<=bytes&&
          (page.selections+1)*SELECTION_BYTES<=bytes;
      };
      if(!fits()){
        if(page.draws)pages.push(page);
        page=create();source=undefined;
        if(!fits())throw Error('Scenery selection exceeds portable GPU limits');
      }
      if(!source){
        source={candidates,selections:[]};
        page.sources.push(source);
        page.candidates+=candidates.length;
      }
      source.selections.push(selection);
      page.selections++;
      page.instances+=selection.capacity;
      page.draws+=selection.draws.length;
    }
  }
  if(page.draws)pages.push(page);
  return pages;
}
