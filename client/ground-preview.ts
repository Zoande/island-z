import {excavate,groundLookup,type TerrainStroke} from '../shared/terrain-stroke';
import {terrainMeshes,terrainId} from '../shared/terrain-volume';
import type {SolidRecord} from '../shared/destruction';
import type {VolumeMesh} from '../shared/volume';

export type PreviewInput={queuedAt?:number;signature:string;cells:SolidRecord[];strokes:TerrainStroke[]};
export type PreviewCell={record:SolidRecord;meshes:VolumeMesh[]};
export function predictGround(input:PreviewInput):PreviewCell[]{
  const base=groundLookup(input.cells),changed=new Map<string,SolidRecord>();
  for(const stroke of input.strokes){
    const job=excavate(stroke,p=>changed.get(terrainId(p))??base(p));
    if(job.removed||job.added)for(const record of job.records)changed.set(record.id,record);
  }
  return [...changed.values()].map(record=>({record,meshes:terrainMeshes(record.source,record.volume)}));
}
