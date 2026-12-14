import {BUILD_CELL} from './object-registry';

/** Building silhouettes live for kilometres. Excavations only replace the
 * near terrain mesh, with a prefetch band ahead of the walking camera. */
export const GROUND_TILE=64;
export const GROUND_PREFETCH=256;
export const MAX_GROUND_TILES=112;
export function groundTile(x:number,z:number){
  return Math.floor(x/GROUND_TILE)+':'+Math.floor(z/GROUND_TILE);
}
export function parentCell(key:string){
  const [x,z]=key.split(':').map(Number);
  return Math.floor(x*GROUND_TILE/BUILD_CELL)+':'+Math.floor(z*GROUND_TILE/BUILD_CELL);
}
export function groundTiles(x:number,z:number,range=GROUND_PREFETCH,width=GROUND_TILE){
  const keys:string[]=[];
  for(let j=Math.floor((z-range)/width);j<=Math.floor((z+range)/width);j++){
    for(let i=Math.floor((x-range)/width);i<=Math.floor((x+range)/width);i++){
      const dx=Math.max(i*width-x,0,x-(i+1)*width);
      const dz=Math.max(j*width-z,0,z-(j+1)*width);
      if(dx*dx+dz*dz<=range*range)keys.push(i+':'+j);
    }
  }
  return keys;
}
