import {VERTEX_FLOATS} from '../shared/mesh';

export const terrainLayout:GPUVertexBufferLayout={arrayStride:28,attributes:[
  {shaderLocation:0,offset:0,format:'float32x3'},
  {shaderLocation:1,offset:12,format:'snorm16x4'},
  {shaderLocation:3,offset:20,format:'unorm8x4'},
  {shaderLocation:6,offset:24,format:'unorm8x4'}
]};

/** Retain exact positions at LOD joins, mined faces and steep cliffs. Surface
 * coordinates already come from XYZ. Cumulative rounding preserves the sum
 * of eight normalized layer weights even where all eight meet. */
export function terrainVertices(source:Float32Array){
  const vertices=new Float32Array(source.length/VERTEX_FLOATS*7);
  const normals=new Int16Array(vertices.buffer),bytes=new Uint8Array(vertices.buffer);
  for(let i=0,j=0;i<source.length;i+=VERTEX_FLOATS,j+=7){
    vertices[j]=source[i];vertices[j+1]=source[i+1];vertices[j+2]=source[i+2];
    for(let k=0;k<3;k++)normals[j*2+6+k]=Math.round(32767*Math.min(1,Math.max(-1,source[i+3+k])));
    let sum=0,last=0;
    for(let k=0;k<8;k++){
      sum+=Math.max(0,source[i+8+k]);
      const next=Math.min(255,Math.round(sum*255));
      bytes[j*4+20+k]=next-last;
      last=next;
    }
  }
  return vertices;
}
