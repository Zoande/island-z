import {quat,vec3} from 'gl-matrix';
import {poseGeometry,spindle,turned,rail,type Ring} from './craft-geometry';
import type {GeometryData} from './geometry';
import type {ToolId} from '../shared/tools';
import {mergeGeometry} from './catalogue-geometry';
import type {Point3} from '../shared/rocks';

/** Flint, steamed ash, ochre cord and an oiled leather gauntlet. The pivot
 * is inside the grip so the head follows a real circular arc. */
export function toolGeometry(id:ToolId,glove=true):GeometryData[]{
  const parts:GeometryData[]=[];
  const h=id==='hatchet'?.285:id==='hammer'?.335:.42;
  const wood='tool-ash',edge='chert-edge',stone='chert',cord='binding';
  parts.push(turned(wood,[[-.19,.019,.015,.006],[-.186,.023,.019,.006],[-.17,.022,.018,.006],
    [-.10,.017,.016,.001],[0,.0165,.015],[h*.52,.015,.014,-.006],[h-.072,.021,.018],[h,.022,.019],[h+.041,.019,.018],[h+.045,.017,.016]],14));
  // Each collar is built from narrow turns rather than a painted stripe.
  const wrap=(at:number,r:number,count:number)=>{
    for(let i=0;i<count;i++){
      const y=at+i*.007;
      parts.push(turned(i===0||i===count-1?'hide':cord,[[y,r-.002],[y+.001,r],[y+.005,r],[y+.007,r-.002]],12));
    }
  };
  wrap(-.078,.0205,5);wrap(h-.107,.022,7);
  const across=(material:string,profile:Ring[],round=.55)=>
    parts.push(poseGeometry(turned(material,profile,16,round),[0,h,0],quat.rotateZ(quat.create(),quat.create(),-Math.PI/2)));
  if(id==='axe'||id==='hatchet'){
    const s=id==='axe'?1:.76;
    across(stone,[[-.143*s,.082*s,.011,.024*s],[-.105*s,.067*s,.023,.019*s],[-.058*s,.042*s,.032,.006],
      [-.02,.04,.038],[.024,.039,.037],[.065,.032,.028],[.075,.028,.025]],.52);
    across(edge,[[-.167*s,.067*s,.001,.025*s],[-.162*s,.079*s,.003,.026*s],[-.143*s,.0825*s,.0115,.024*s]],.7);
    for(const sign of [-1,1])parts.push(spindle(cord,[-.043,h+.035,.027*sign],[.01,h-.086,.021*sign],.004));
  }else if(id==='pickaxe'){
    across(stone,[[-.268,.004,.005,.056],[-.218,.014,.014,.031],[-.155,.02,.02,.012],[-.07,.024,.027],
      [-.038,.033,.036],[.025,.034,.037],[.079,.024,.025],[.156,.027,.02,.022],[.208,.037,.011,.043]],.65);
    across(edge,[[.207,.037,.011,.043],[.223,.04,.006,.052],[.231,.04,.002,.058]]);
    across(edge,[[-.273,.0015,.001,.058],[-.244,.009,.01,.044]]);
  }else if(id==='hammer'){
    across(stone,[[-.119,.043,.039],[-.111,.055,.05],[-.072,.055,.05],[-.02,.043,.043],[.062,.051,.046],[.098,.041,.039]],.42);
    across(edge,[[-.122,.041,.038],[-.118,.047,.044],[-.105,.056,.051]],.44);
    for(const x of [-.04,-.032,.032,.04])across(cord,[[x,.048,.048],[x+.005,.048,.048]],.7);
  }else if(id==='shovel'){
    // Offset sections form a cupped blade, rolled shoulder and polished lip.
    parts.push(turned(stone,[[h-.06,.027,.025],[h+.005,.03,.027],[h+.018,.109,.016],
      [h+.031,.122,.017],[h+.165,.114,.014,0,.026],[h+.219,.08,.008,0,.046],[h+.247,.025,.005,0,.062]],20,.65));
    parts.push(turned(edge,[[h+.199,.095,.013,0,.038],[h+.22,.081,.009,0,.046],
      [h+.251,.025,.003,0,.062],[h+.254,.014,.001,0,.064]],18,.68));
    for(const s of [-1,1])parts.push(spindle(edge,[.027*s,h+.011,0],[.122*s,h+.021,0],.011,.009));
    parts.push(spindle(edge,[0,h-.052,.021],[0,h+.164,.04],.012,.003));
  }else{
    across(stone,[[-.094,.019,.032],[-.035,.035,.038],[.035,.035,.038],[.058,.031,.034]],.38);
    parts.push(rail(stone,[-.06,h,0],[-.15,h-.12,.015],.051,.18));
    parts.push(rail(edge,[-.15,h-.115,.015],[-.165,h-.136,.016],.036,.19));
  }
  if(glove)parts.push(...glovedHand());
  return mergeGeometry(parts);
}

function glovedHand():GeometryData[]{
  const parts=[spindle('hide',[.027,-.056,-.015],[.024,.041,-.01],.045,.036,12,.87)];
  for(let i=0;i<4;i++){
    const y=.026-.022*i,tip=.012-i*.0005;
    parts.push(spindle('glove',[.049,y,-.012],[.026,y,.028],tip*1.14,tip));
    parts.push(spindle('glove',[.029,y,.027],[-.011,y-.002,.027],tip,tip*.98));
    parts.push(spindle('glove',[-.011,y-.002,.027],[-.028,y-.005,.005],tip,tip*.92));
    parts.push(spindle('hide',[-.028,y-.005,.005],[-.023,y-.009,-.014],tip*.9,tip*.76));
  }
  parts.push(spindle('glove',[.048,.013,-.012],[.012,.052,-.026],.022,.016));
  parts.push(spindle('glove',[.012,.052,-.026],[-.025,.046,-.016],.017,.014));
  parts.push(spindle('glove',[-.025,.046,-.016],[-.027,.023,.011],.015,.012));
  const wrist:Point3=[.042,-.051,-.01],forearm:Point3=[.24,-.26,.058];
  const sleeve=(f:number):Point3=>Array.from(vec3.lerp(vec3.create(),wrist,forearm,f)) as Point3;
  parts.push(spindle('hide',wrist,sleeve(.26),.046,.048,16),
    spindle('binding',sleeve(.15),sleeve(.18),.049,.049,16),
    spindle('oilskin',sleeve(.22),forearm,.061,.095,14),
    spindle('oilskin',sleeve(.21),sleeve(.34),.062,.069,14));
  return parts;
}

export function chipGeometry(material:'wood'|'stone'|'dirt'|'sand'){
  if(material==='wood')return turned('wood-interior',[[-.99,.11,.08,.19],[0,.32,.115],[.85,.09,.045,-.06]],5);
  return turned(material==='stone'?'chert':material==='sand'?'sand-chip':'dirt-chip',
    [[-.52,.19,.24,.13],[-.08,.56,.45],[.43,.34,.21,-.19],[.62,.11,.09,-.09]],5);
}
