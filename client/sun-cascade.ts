import {mat4} from 'gl-matrix';
import {frustumPlanes} from './culling';

/** Keep shadow texels fixed in world space while the camera turns and walks.
 * Matrices still consume camera-relative floats at both ends of a 30 km island.
 * Quantize in the light's basis, so recentering shifts by whole texels. */
export function sunCascade(camera:ArrayLike<number>,sun:[number,number,number],radius:number,size:number){
  const view=mat4.lookAt(mat4.create(),sun,[0,0,0],Math.abs(sun[1])>.9999?[0,0,1]:[0,1,0]);
  const texel=2*radius/size,grid=texel*64;
  const origin=[];
  for(let i=0;i<3;i++){
    const absolute=camera[0]*view[i]+camera[1]*view[4+i]+camera[2]*view[8+i];
    const tile=Math.round(absolute/grid);
    origin.push(tile);
    view[12+i]=absolute-tile*grid-(i===2?600:0);
  }
  const matrix=mat4.multiply(mat4.create(),mat4.orthoZO(mat4.create(),-radius,radius,-radius,radius,1,1200),view);
  return {matrix,planes:frustumPlanes(matrix),texel,key:origin.join(',')+':'+sun.join(',')};
}
