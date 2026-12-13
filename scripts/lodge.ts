import type {BuildObject,BuildSupport} from '../shared/object-registry';

/** Relative to the finished deck at (0,0,0). Only used in isolated captures. */
export function lodge():BuildObject[]{
  const objects:BuildObject[]=[];
  const place=(definitionId:string,x:number,z:number,y=0,rotation=0,support:BuildSupport={kind:'terrain'})=>{
    const id='lodge-'+objects.length;
    objects.push({id,definitionId,position:[x,y,z],normal:[0,1,0],rotation,variant:0,support});
    return id;
  };
  const top=(id:string):BuildSupport=>({kind:'wall',id,socket:'top'});
  const opening=(id:string):BuildSupport=>({kind:'wall',id,socket:'opening'});
  for(const sign of [-1,1]){
    const x=sign*1.5;
    const floor=place('stilt-deck',x,0,-.2);
    const porch=place('stilt-deck',x,3,-.2);
    const wall=place('wall-wood',x,1.5,0,0,{kind:'floor',id:floor,socket:'front'});
    place('wall-wood',x,-1.5,0,0,{kind:'floor',id:floor,socket:'back'});
    const side=place('wall-wood',2*x,0,0,Math.PI/2,{kind:'floor',id:floor,socket:sign<0?'left':'right'});
    place('window',2*x,0,1.05,Math.PI/2,opening(side));
    place('roof-cedar',x,0,2.5,0,top(wall));
    place('gable-vent',2*x,0,2.5,Math.PI/2,top(side));
    place('porch-rail',2*x,3,0,Math.PI/2,{kind:'floor',id:porch,socket:sign<0?'left':'right'});
    if(sign>0){
      place('door-wood',x,1.5,0,0,opening(wall));
      place('torch-wall',x-.948,1.635,.78,0,{kind:'wall',id:wall,socket:'mount'});
      place('porch-steps',x,4.5,0,0,{kind:'floor',id:porch,socket:'front'});
    }else{
      place('shutters',x,1.5,1.05,0,opening(wall));
      place('porch-rail',x,4.5,0,0,{kind:'floor',id:porch,socket:'front'});
      place('chair',-2.16,2.69,0,.91,{kind:'floor',id:porch,socket:'top'});
      const table=place('table',-1.11,3.55,0,.04,{kind:'floor',id:porch,socket:'top'});
      place('lantern',-1.44,3.53,.82,0,{kind:'furniture',id:table,socket:'top'});
      objects.at(-1)!.state={open:true};
    }
  }
  place('bed',-2.172,0);
  const desk=place('crafting-desk',-.27,-.82);
  place('lantern',.163,-.69,.99,0,{kind:'furniture',id:desk,socket:'top'});
  objects.at(-1)!.state={open:true};
  place('shelves',1.494,-1.099);
  place('sea-chest',-1.02,1.00,0,Math.PI);
  place('chair',-.092,.24,0,-2.61);
  return objects;
}
