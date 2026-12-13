import {MiningMask,maskShader} from '../client/mining-mask';

/** Read the renderer's actual fragment lookup via a compute kernel. Includes
 * exact borders, holes, negative cells and a distant camera where a float32
 * world position alone would lose all four fractional samples. */
export async function probeMining(device:GPUDevice){
  const module=device.createShaderModule({code:maskShader.replace('@group(2)','@group(0)')+`
    @group(1) @binding(0) var<storage,read> points:array<vec4f>;
    @group(1) @binding(1) var<storage,read_write> result:array<u32>;
    @compute @workgroup_size(64)
    fn probe(@builtin(global_invocation_id) id:vec3u){
      if(id.x<arrayLength(&result)){result[id.x]=select(0u,1u,minedSkin(points[id.x].xyz));}
    }
  `});
  const compilation=await module.getCompilationInfo();
  for(const entry of compilation.messages)if(entry.type==='error')throw Error('Ground lookup: '+entry.message);
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'probe'}});
  const mask=new MiningMask();
  const x0=-49123456,z0=49000128;
  const mines=[],probes:number[]=[],expected:number[]=[];
  const point=(x:number,y:number,z:number,inside:boolean)=>{
    probes.push(x,y,z,1);expected.push(+inside);
  };
  for(let z=0;z<64;z++)for(let x=0;x<64;x++){
    const y=(x+z)%4,inside=(x*5+z*13)%7!==1;
    if(inside)mines.push({record:{prop:{x:x+x0,y,z:z+z0}}});
    point(x+.5,y+.5,z+.75,inside);
    point(x+.125,y-.25,z+.875,false);
    point(x+.875,y+.5,z+.125,inside);
    point(x+.125,y+1,z+.75,inside);
  }
  point(0,0,0,true);point(1,1,1,true);point(.5,.3,-.25,false);
  const size=expected.length*4,values=new Float32Array(probes.length);
  const input=device.createBuffer({size:values.byteLength,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.STORAGE});
  const output=device.createBuffer({size,usage:GPUBufferUsage.COPY_SRC|GPUBufferUsage.STORAGE});
  const read=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  const data=device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[
    {binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}}
  ]});
  try{
    const layout=pipeline.getBindGroupLayout(0);
    for(const eye of [[.25,3.75,1.625],[87.75,-.25,-8.5]]){
      const camera=[x0+eye[0],eye[1],z0+eye[2]];
      mask.update(device,layout,1,mines,camera);
      for(let i=0;i<probes.length;i++)values[i]=probes[i]-(eye[i%4]??0);
      device.queue.writeBuffer(input,0,values);
      const group=mask.forTile(x0+':'+z0+':0');
      if(!group||mask.forTile('0:0:0'))throw Error('Wrong affected terrain tiles');
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.setBindGroup(1,data);
      pass.dispatchWorkgroups(Math.ceil(expected.length/64));pass.end();
      encoder.copyBufferToBuffer(output,0,read,0,size);device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const actual=new Uint32Array(read.getMappedRange());
      for(let i=0;i<expected.length;i++)if(actual[i]!==expected[i])throw Error('Mined surface mismatch at '+probes.slice(i*4,i*4+3).join(','));
      read.unmap();
    }
    const result={label:'Excavated ground mask',cells:mines.length,samples:expected.length*2,maxProbes:mask.probes,bytes:mask.gpuBytes};
    mask.update(device,layout,2,[],[0,0,0]);
    if(mask.gpuBytes!==0||mask.forTile(x0+':'+z0+':0'))throw Error('Empty region retained the mask');
    return result;
  }finally{mask.dispose();input.destroy();output.destroy();read.destroy();}
}
