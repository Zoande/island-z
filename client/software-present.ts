/**
 * SwiftShader can run the pipelines on headless Linux even when Chromium
 * cannot export a WebGPU swap chain. Render the same frame to an RGBA texture
 * and read back at most one frame at a time. Hardware adapters stay zero-copy.
 */
export class SoftwarePresent {
  private ctx:CanvasRenderingContext2D;
  private texture?:GPUTexture;
  private buffer?:GPUBuffer;
  private rowBytes=0;
  private image?:ImageData;
  busy=false;
  displayed=0;
  constructor(readonly device:GPUDevice,canvas:HTMLCanvasElement) {
    const ctx=canvas.getContext('2d',{alpha:false});
    if(!ctx)throw Error('Software display is unavailable.');
    this.ctx=ctx;
  }
  target(width:number,height:number){
    if(!this.texture||this.image?.width!==width||this.image.height!==height){
      this.dispose();
      this.image=this.ctx.createImageData(width,height);
      this.rowBytes=Math.ceil(width*4/256)*256;
      this.texture=this.device.createTexture({label:'Software viewport',size:[width,height],format:'rgba8unorm',
        usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
      this.buffer=this.device.createBuffer({label:'Software presentation',size:this.rowBytes*height,
        usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    }
    return this.texture;
  }
  copy(encoder:GPUCommandEncoder){
    encoder.copyTextureToBuffer({texture:this.texture!},{buffer:this.buffer!,bytesPerRow:this.rowBytes},
      [this.image!.width,this.image!.height]);
  }
  async present(){
    const buffer=this.buffer!,image=this.image!,stride=this.rowBytes;
    this.busy=true;
    try{
      await buffer.mapAsync(GPUMapMode.READ);
      if(this.buffer!==buffer)return;
      const bytes=new Uint8Array(buffer.getMappedRange()),line=image.width*4;
      if(line===stride)image.data.set(bytes);
      else for(let i=0;i<image.height;i++)image.data.set(bytes.subarray(i*stride,i*stride+line),i*line);
      buffer.unmap();
      this.ctx.putImageData(image,0,0);
      this.displayed++;
    }catch(error){if(this.buffer===buffer)throw error;}
    finally{this.busy=false;}
  }
  dispose(){
    this.buffer?.destroy();this.texture?.destroy();
    this.buffer=undefined;this.texture=undefined;this.image=undefined;
  }
}
