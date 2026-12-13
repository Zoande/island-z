import {objectDefinition,type BuiltKind} from '../shared/object-registry';
import {objectBoxes,OPENINGS} from '../shared/build-parts';
import {hash} from '../shared/noise';
import {dressedBoard} from './joinery-geometry';
import {boxGeometry,mergeGeometry} from './catalogue-geometry';
import type {GeometryData} from './geometry';

/** The collision boxes double as clipping planes for each course, post and
 * sill. Cutting in a window never leaves a stray trim piece across its pane. */
export function cladWall(id:string,opening?:'door'|'window'):GeometryData[]{
  const definition=objectDefinition(id);
  const {width:w,depth:d,height:h}=definition.wall!;
  const regions=objectBoxes({kind:id as BuiltKind,x:0,y:0,z:0,rotation:0,scale:1,variant:0,aperture:opening})!;
  const parts:GeometryData[]=[];
  const timber=id==='wall-wood',brick=id==='wall-brick';
  const backing=timber?'wood-oiled':'mortar';
  // A continuous tongue behind the boards prevents pinholes at distance.
  for(const {center,size} of regions)parts.push(boxGeometry(center,[size[0],size[1],d*.61],backing));
  const board=(x:number,y:number,width:number,height:number,depth:number,material:string,bevel=.008)=>{
    for(const region of regions){
      const a=Math.max(x-width/2,region.center[0]-region.size[0]/2);
      const b=Math.min(x+width/2,region.center[0]+region.size[0]/2);
      const lo=Math.max(y-height/2,region.center[1]-region.size[1]/2);
      const hi=Math.min(y+height/2,region.center[1]+region.size[1]/2);
      if(b-a<.004||hi-lo<.004)continue;
      parts.push(dressedBoard({center:[(a+b)/2,(lo+hi)/2,0],size:[b-a,hi-lo,depth],bevel,material},parts.length));
    }
  };
  if(timber){
    const n=14;
    for(let i=0;i<n;i++){
      const depth=d*(.773+.061*hash(i,1,39));
      board(0,h*(i+.5)/n,w-.005,h/n-.004,depth,i%9===5?'deck-cedar':'wall-wood');
    }
    for(const sign of [-1,1])board(sign*(w/2-.078),h/2,.154,h,d,'wood-oiled',.012);
    for(const y of [.088,h-.088])board(0,y,w-.22,.176,d*.97,'wood-honey');
    if(!opening)board(0,h*.5,.087,h-.29,d*.93,'wood-oiled');
    for(const side of [-1,1])for(const x of [-w/2+.074,w/2-.074])for(const y of [.24,h-.24])
      parts.push(boxGeometry([x,y,side*(d/2-.0055)],[.035,.035,.01],'iron'));
  }else{
    const rows=brick?11:7,columns=brick?6:4,unit=w/columns,dy=h/rows;
    for(let j=0;j<rows;j++){
      let left=-w/2;
      for(let i=0;left<w/2-.01;i++){
        const right=Math.min(w/2,-w/2+unit*(i+1-(j%2)*.5)+(brick?0:(hash(i,j,731)-.5)*.24));
        const surface=brick?(hash(i,j,38)<.21?'brick-smoked':'brick'):hash(i,j,24)<.28?'limestone':'wall-stone';
        board((right+left)/2,(j+.5)*dy,right-left-.011,dy-.012,d*(.86+.075*hash(i,j,94)),surface,brick?.011:.022);
        left=right;
      }
    }
  }
  if(opening){
    const a=OPENINGS[opening],frame=timber?'wood-oiled':'limestone';
    for(const sign of [-1,1])board(sign*(a.width/2+.064),a.bottom+a.height/2,.13,a.height+.13,d*.989,frame);
    board(0,a.bottom+a.height+.072,a.width+.41,.144,d,frame,.013);
    if(opening==='window')board(0,a.bottom-.063,a.width+.37,.126,d,'wood-honey',.014);
  }
  return mergeGeometry(parts);
}

/** One material for callers that only need the clipped silhouette. */
export function wallGeometry(id:string,opening?:'door'|'window'):GeometryData{
  const material=objectDefinition(id).material??id;
  return mergeGeometry(cladWall(id,opening).map(mesh=>({...mesh,material})))[0];
}
