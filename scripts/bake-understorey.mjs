import {chromium} from 'playwright';
import {writeFileSync} from 'node:fs';

/** Source for the 8×4 field guide atlas. The renderer uploads every illustration
 * into its own mipmapped array layer. All roots sit at the centre of the base. */
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??'/usr/bin/chromium',args:['--disable-gpu']});
try {
  const page=await browser.newPage();
  const data=await page.evaluate(()=>{
    let seed=762349;
    const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
    const range=(a,b)=>a+(b-a)*random();
    const canvas=document.createElement('canvas'),s=320;
    canvas.width=8*s;canvas.height=4*s;
    const g=canvas.getContext('2d');
    const ink=(h,c,l)=>'hsl('+h+' '+c+'% '+l+'%)';
    const polar=(p,r,a)=>[p[0]+Math.sin(a)*r,p[1]-Math.cos(a)*r];
    const point=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
    const oval=(p,r,w,a,color)=>{
      g.fillStyle=color;g.beginPath();g.ellipse(p[0],p[1],w,r,a,0,Math.PI*2);g.fill();
    };
    const line=(a,b,width,ink)=>{
      g.lineWidth=width;g.strokeStyle=ink;g.beginPath();g.moveTo(...a);g.lineTo(...b);g.stroke();
    };
    const leaf=(p,r,ratio,a,hue,l,serrated=false)=>{
      const w=r*ratio;
      g.save();g.translate(...p);g.rotate(a);
      const gradient=g.createLinearGradient(-w,0,w,-r*.15);
      gradient.addColorStop(0,ink(hue+7,49,l*.64));
      gradient.addColorStop(.51,ink(hue,52,l));
      gradient.addColorStop(.53,ink(hue-14,57,l*1.38));
      gradient.addColorStop(1,ink(hue-5,49,l*.89));
      g.fillStyle=gradient;g.beginPath();g.moveTo(0,0);
      if(serrated){
        for(let i=1;i<=16;i++)g.lineTo(-Math.sin(i/16*Math.PI)*w*(i%2?.63:1),-r*i/16);
        for(let i=15;i>0;i--)g.lineTo(Math.sin(i/16*Math.PI)*w*(i%2?.63:1),-r*i/16);
      }else{
        g.bezierCurveTo(-w*.86,-r*.1,-w*1.45,-r*.63,0,-r);
        g.bezierCurveTo(w,-r*.64,w,-r*.14,0,0);
      }
      g.fill();line([0,0],[0,-r*.94],Math.min(1.3,w*.16),ink(hue-10,46,l*1.5));
      g.restore();
    };
    function blossom(p,palette,size,count=6){
      const offset=range(0,1.3);
      for(let j=0;j<count;j++){
        const a=offset+j*2*Math.PI/count;
        oval(polar(p,size*.56,a),size*.55,size*(count>8?.21:.44),a,ink(palette[0],palette[1],palette[2]*range(.85,1.16)));
      }
      oval(p,size*.34,size*.38,0,ink(palette[0]===6?26:44,82,palette[0]===6?12:51));
      oval([p[0]-.5,p[1]-.7],size*.15,size*.16,0,ink(49,87,68));
    }
    function grass(i){
      const hue=[47,69,55,80,74,45,79,79][i];
      const n=[135,174,152,198,120,112,64,53][i];
      const oat=i===5,cattail=i===7,reeds=i>=6;
      for(let j=0;j<n;j++){
        const t=j/n,r=range(-1,1);
        const hue0=hue+range(-11,11)+8*t;
        const light=range(29,52)*(.83+.17*t);
        const x=159+r*(reeds?85:106)*range(.5,1);
        const bend=r*range(14,53)+range(-23,23)+9;
        const h=range(85,reeds?273:236)*(1-.3*Math.abs(r))*(1-.28*t);
        const width=range(1.4,reeds?8:3.85);
        const y=321-range(0,11);
        const blade=g.createLinearGradient(x,y,x+bend,y-h);
        blade.addColorStop(0,ink(hue+9,38,10));
        blade.addColorStop(.34,ink(hue0+6,44,light*.65));
        blade.addColorStop(.95,ink(hue0-6,58,light*1.38));
        g.fillStyle=blade;
        g.beginPath();g.moveTo(x-width,y);
        g.quadraticCurveTo(x+bend*.28-width,y-h*.85,x+bend,y-h);
        g.quadraticCurveTo(x+bend*.28+width*.8,y-h*.8,x+width,y);
        g.fill();
      }
      const spikes=[29,13,31,9,16,24,8,7][i];
      for(let j=0;j<spikes;j++){
        const r=range(-1,1),x=159+r*101;
        const p=[x,321],b=[x+range(-26,22)+r*19,range(59,168)];
        const a=Math.atan2(b[0]-p[0],p[1]-b[1]);
        const color=[42,49,22,63,38,37,44,25][i];
        const stem=ink(hue+5,43,range(31,55));
        line(p,b,reeds?3.9:1.55,stem);
        if(cattail){
          line(b,polar(b,59,a),2.1,stem);
          line(b,polar(b,42,a),12,ink(21,62,18));
          line([b[0]-3,b[1]],polar([b[0]-3,b[1]],42,a),3.7,ink(26,52,36));continue;
        }
        const strength=range(.72,1.11);
        for(let k=0;k<23;k++){
          const side=k%2?-1:1;
          const q=polar(b,k*1.64,a);
          const edge=polar(q,range(3,oat?22:14),a+side*range(.19,.62));
          line(q,edge,1.2,ink(color,62,46));
          oval(edge,oat?5:3.85,oat?2.54:1.64,a+side*.41,ink(color+range(-4,7),53,range(43,72)*strength));
        }
      }
    }
    function frond(i){
      const base=[159,322],tip=[160,11],light=i===9?32:43,hue=i===9?113:84;
      line(base,tip,6,ink(hue-32,53,35));
      for(let j=0;j<27;j++)for(const side of [-1,1]){
        const f=j/27,d=.11+f*.79;
        const root=point(base,tip,d+random()*.014);
        const a=side*range(1.05,1.32)*(1-.61*f);
        const r=(1-.81*Math.pow(f,1.28))*range(121,149);
        if(i===9)leaf(root,r,.11,a,hue+range(-9,9),light*range(.71,1.26),true);
        else{
          line(root,polar(root,r,a),2.2,ink(hue,41,26));
          for(let k=0;k<11;k++)for(const sign of [-1,1]){
            const u=k/11;
            leaf(polar(root,r*u,a),range(13,25)*(1-u*.58),.24,a+sign*range(.4,1.23),
              hue+range(-9,8),light*range(.68,1.19));
          }
        }
      }
      leaf([160,54],49,.18,0,hue,light);
    }
    const flowers=[[53,28,92],[6,89,52],[241,66,63],[49,98,57],[327,72,76],[320,84,66],
      [41,20,90],[288,59,57],[307,44,61],[],[],[235,61,68]];
    function flower(i){
      const color=flowers[i-12],spike=i===14||i===17||i===20,clover=i===18;
      const n=spike?6:clover?11:9;
      for(let j=0;j<26;j++)leaf([range(98,222),320],range(48,154),.21,range(-1.06,1.06),range(73,119),range(17,42));
      for(let j=0;j<n;j++){
        const x=range(66,252),base=[160+(x-160)*.51,320];
        const top=[x,range(spike?94:27,177)];
        const a=Math.atan2(top[0]-base[0],base[1]-top[1]);
        line(base,top,3.8,ink(84,39,26));
        for(let k=1;k<7;k++){
          const p=point(base,top,k/8);
          const theta=a+range(.66,1.07)*(k%2?1:-1);
          if(clover){
            for(let s=-1;s<2;s++)leaf(p,22,.55,theta+s*1.06,105,range(22,39));
          }else leaf(p,range(28,66),spike?.13:.24,theta,range(76,110),range(24,41),i===19);
        }
        if(spike){
          line(top,polar(top,71,a),2.5,ink(77,49,29));
          for(let k=0;k<16;k++){
            const offset=polar(polar(top,k*4.68,a),11*(1-k/21),a+(k%2?1:-1)*1.44);
            blossom(offset,color,(1-.49*k/16)*range(9,14),4);
          }
        }else if(clover||i===16||i===19){
          for(let k=0;k<15;k++)blossom(polar(top,random()*14,k*2.39),color,6,5);
        }else blossom(top,color,range(12,21),i===12?12:i===13?5:6);
      }
    }
    function fungus(i){
      const red=i===21;
      for(const [x,y,r] of [[169,122,126],[71,244,56],[246,212,68]]){
        const shade=g.createLinearGradient(x-r*.28,0,x+r*.23,0);
        shade.addColorStop(0,'#7b5839');shade.addColorStop(.21,'#d7c6a9');shade.addColorStop(.55,'#eedfc7');shade.addColorStop(1,'#886446');
        line([x,323],[x,y],r*(red?.34:.53),shade);
        if(red)oval([x,y+r*.48],.17*r,.39*r,.05,shade);
        oval([x,y+r*.13],.22*r,r,.02,shade);
        const cap=g.createRadialGradient(x-.32*r,y-.25*r,.04*r,x,y,.96*r);
        cap.addColorStop(0,red?'#ff8b51':'#dfad70');cap.addColorStop(.7,red?'#c83216':'#95491f');cap.addColorStop(1,red?'#7b180d':'#4d240f');
        g.fillStyle=cap;g.beginPath();g.ellipse(x,y,r,.79*r,0,Math.PI,2*Math.PI);
        g.bezierCurveTo(x+r*.51,y+.42*r,x-r*.91,y+.41*r,x-r,y);g.fill();
        if(red)for(let k=0;k<23;k++){
          const u=range(-.88,.88),v=range(-.65,.21)*Math.sqrt(1-u*u);
          oval([x+u*r,y+v*r],range(2,6),range(3,8),.16,'#fce5b6');
        }
      }
    }
    function bush(i){
      const h=[97,90,87,76,108,87,80,113][i];
      const base=[160,322],top=[151,39];
      line(base,top,9,'#5e4028');
      for(let j=0;j<11;j++)for(const side of [-1,1]){
        const f=j/11;
        const a=side*range(.57,1.27);
        const root=point(base,top,.09+f*.84);
        const tip=polar(root,range(86,137)*(1-.65*f),a);
        line(root,tip,4-(f*2.4),'#654320');
        for(let k=0;k<7;k++){
          const p=point(root,tip,k/7);
          const ang=a+(k%2?1:-1)*range(.39,1.21);
          const r=range(26,52);
          leaf(p,r,[.26,.51,.4,.14,.33,.52,.11,.5][i],ang,h+range(-7,10),range(17,45),i===2||i===5);
          if(i===6||i===3)for(let n=0;n<3;n++)leaf(p,r,.08,ang+range(-.65,.65),h+range(-9,11),range(19,38));
        }
        if(random()>.64)continue;
        if(i===0||i===2||i===4||i===6){
          const color=[[322,41,80],[],[351,67,65],[],[39,33,93],[],[47,94,58]][i];
          for(let k=0;k<(i===2?2:6);k++)blossom(polar(tip,range(0,16),k*2.38),color,i===2?18:range(7,13));
        }else if(i!==7){
          for(let k=0;k<7;k++){
            const q=polar(tip,range(2,14),k*2.38);
            oval(q,6,6,a,i===1?'#35416e':i===5?'#b32c24':'#f08d12');
            oval([q[0]-1.7,q[1]-1.7],1.9,1.9,a,i===1?'#bac6d8':'#ffd192');
          }
        }
      }
    }
    g.lineCap='round';
    for(let i=0;i<32;i++){
      g.save();g.translate((i%8)*s,Math.floor(i/8)*s);
      g.beginPath();g.rect(2,2,s-4,s-3);g.clip();
      if(i<8)grass(i);
      else if(i<10)frond(i);
      else if(i<12){
        for(let n=0;n<21;n++)leaf([159,320],range(135,300),i===10?.198:.139,range(-.58,.58),range(74,114),range(21,48),i===11);
      }else if(i===21||i===22)fungus(i);
      else if(i<24)flower(i);
      else bush(i-24);
      g.restore();
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const image=Buffer.from(data,'base64');
  writeFileSync(new URL('../public/textures/understorey.png',import.meta.url),image);
  console.log('32 field guide layers, '+Math.round(image.length/1024)+' KiB');
}finally{await browser.close();}
