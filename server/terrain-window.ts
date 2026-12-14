import {groundTiles} from '../shared/ground-regions';

// A player only collides with the few metres around their feet. Keep enough
// beyond each refresh for a sprint, a full reconnect replay and a tool swing.
// Smaller buckets avoid waking an entire quarry on either side of a seam.
const WIDTH=16;
export const PHYSICS_RADIUS=36;
export const REFRESH_STEP=12;
export const physicsTile=(x:number,z:number)=>Math.floor(x/WIDTH)+':'+Math.floor(z/WIDTH);
export const physicsTiles=(x:number,z:number)=>groundTiles(x,z,PHYSICS_RADIUS,WIDTH);
