import {excavate,groundLookup,type TerrainStroke} from '../shared/terrain-stroke';
import {collisionBoxes} from '../shared/volume-collision';
import type {SolidRecord} from '../shared/destruction';

export interface GroundJob {
  task:'excavate';
  stroke:TerrainStroke;
  cells:SolidRecord[];
}
export function runGroundJob(job:GroundJob) {
  const {records,removed,added}=excavate(job.stroke,groundLookup(job.cells));
  return {removed,added,changes:records.map(r=>({
    id:r.id,volume:r.volume,boxes:collisionBoxes(r.source,r.volume,.1)
  }))};
}
