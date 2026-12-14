import {chromium} from 'playwright';
import {writeFileSync} from 'node:fs';

/** Draw individual needles and leaves once at asset build time. Each square
 * is copied to an independent texture layer before generating its mip chain. */
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--disable-gpu']});
try {
  const page=await browser.newPage();
  const data=await page.evaluate(()=>{
    let seed=684099;
    const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
    const range=(a,b)=>a+(b-a)*random();
    const canvas=document.createElement('canvas'),s=512;
    canvas.width=3*s;canvas.height=2*s;
    const g=canvas.getContext('2d');
    const point=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
    const polar=(p,r,angle)=>[p[0]+r*Math.sin(angle),p[1]-r*Math.cos(angle)];
    const ink=(h,s,l)=>'hsl('+h+' '+s+'% '+l+'%)';
    const line=(a,b,color,width)=>{
      g.lineWidth=width;g.strokeStyle=color;g.beginPath();g.moveTo(...a);g.lineTo(...b);g.stroke();
    };
    function leaf(start,a,r,ratio,hue,lum,shape){
      g.save();g.translate(...start);g.rotate(a);
      const w=r*ratio;
      g.beginPath();g.moveTo(0,0);
      if(shape==='maple'){
        for(const [x,y] of [[-.62,.14],[-1,.35],[-.47,.36],[-.82,.83],[-.28,.68],[0,1.1],[.28,.68],[.82,.83],[.47,.36],[1,.35],[.62,.14]])g.lineTo(x*w,-r*y);
      }else{
        const base=shape==='aspen'?-.14:.09;
        g.bezierCurveTo(-w,-r*base,-w,-r*.63,0,-r);
        g.bezierCurveTo(w,-r*.6,w*1.1,-r*base,0,0);
      }
      g.closePath();
      const color=g.createLinearGradient(-w,0,w,-r*.2);
      color.addColorStop(0,ink(hue+5,43,lum*.72));color.addColorStop(.48,ink(hue,52,lum));
      color.addColorStop(.51,ink(hue-5,58,lum*1.24));color.addColorStop(1,ink(hue,53,lum*.95));
      g.fillStyle=color;g.fill();
      line([0,2],[0,-r*.81],ink(hue-11,49,lum*1.24),.83);
      g.restore();
    }
    for(const [index,shape] of ['pine','spruce','larch','aspen','willow','maple'].entries()){
      g.save();g.translate((index%3)*s,Math.floor(index/3)*s);
      g.beginPath();g.rect(3,3,s-6,s-6);g.clip();
      g.translate(s/2,505);g.scale(.875,.86);g.translate(-s/2,-507);
      const deciduous=index>2;
      const tones=[93,117,73,79,97,82],base=tones[index];
      const root=[254,507],tip=[range(227,275),50];
      const count=[9,15,12,9,7,9][index];
      line(root,tip,'#493724',7);
      const sprays=[];
      for(let j=0;j<count;j++){
        const f=j/count;
        for(const side of [-1,1]){
          const a=point(root,tip,.05+f*.9+random()*.04);
          const angle=side*(range(.89,1.51)-f*.32);
          const b=polar(a,range(146,204)*(1-.59*f),angle);
          const hue=base+range(-8,7);
          line(a,b,ink(33,38,21+9*f),3.7*(1-f*.63));
          for(let k=1;k<=5;k++){
            const start=point(a,b,k/5);
            const theta=angle*.5+range(-.94,.83);
            const end=polar(start,range(34,56)*(1-.26*f),theta);
            sprays.push({start,end,theta,hue:hue+range(-8,6),gain:range(.84,1.22)*(.89+k*.034+f*.11)});
          }
        }
      }
      for(let i=0;i<5;i++){
        const theta=range(-.75,.75);
        sprays.push({start:point(root,tip,.94),end:polar(tip,10,theta),theta,hue:base-8,gain:1.15});
      }
      for(const {start,end,theta,hue,gain} of sprays){
        line(start,end,'#554526',2.2);
        if(!deciduous){
          const n=[42,29,44][index],length=[41,28,30][index];
          for(let j=0;j<n;j++){
            const f=shape==='pine'?Math.sqrt(random()):random(),p=point(start,end,f);
            const a=theta+range(-1.32,1.32)*(1.14-.42*f);
            const size=range(.47,1.1)*length;
            const lum=range(16,35)*gain*(.88+.34*f);
            line(p,polar(p,size,a),ink(hue+range(-8,7),range(26,61),lum),range(1.05,2.7));
            if(j%3===0)line(p,polar(p,size*.81,a+.11),ink(hue-11,49,lum*1.35),1);
          }
        }else{
          const n=shape==='willow'?16:7;
          for(let j=0;j<n;j++){
            const f=j/(n-1),side=j%2===0?-1:1;
            const a=shape==='willow'?theta*.61+side*range(.09,.49):theta+side*range(.7,1.76)*(1-f*.82);
            const lum=range(22,39)*gain;
            leaf(point(start,end,f),a,range(19,38)*(shape==='willow'?1.5:1),[0,0,0,.62,.16,.71][index],hue+range(-7,6),lum,shape);
          }
        }
      }
      g.restore();
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const image=Buffer.from(data,'base64');
  writeFileSync(new URL('../public/textures/sprays.png',import.meta.url),image);
  console.log('Six branch sprays, '+Math.round(image.length/1024)+' KiB');
}finally{await browser.close();}
