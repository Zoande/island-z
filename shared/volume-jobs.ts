import {meshVolume,SparseVolume,type EditBrush,type SolidSource,type VolumeState} from './volume';
import {solidComponents} from './solid-components';
import {collisionBoxes} from './volume-collision';
import {isTerrainSource,terrainMeshes} from './terrain-volume';
export type VolumeJob={id:number;task:'mesh'|'components'|'boxes'|'edit';source:SolidSource;state:VolumeState;step?:number;localized?:boolean;templateUrl?:string;warm?:boolean;lods?:boolean;brush?:EditBrush;repair?:boolean};
export function runVolumeJob(job:VolumeJob){const start=performance.now();if(job.task==='edit'){const v=new SparseVolume(job.source,job.state,true),changed=v.edit(job.brush!,job.repair);return {id:job.id,task:job.task,result:{state:v.state,changed},milliseconds:performance.now()-start};}return {id:job.id,task:job.task,result:job.task==='mesh'?(isTerrainSource(job.source)?terrainMeshes(job.source,job.state):meshVolume(job.source,job.state)):job.task==='boxes'?collisionBoxes(job.source,job.state,job.step):solidComponents(job.source,job.state,job.step),milliseconds:performance.now()-start};}
