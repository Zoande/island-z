import {emptyChest,type TransferRequest} from '../shared/storage';
import {transferStack,type InventoryState} from '../shared/inventory';
import {solidRay,type BuildScene} from '../shared/build-scene';
import type {BuildObject} from '../shared/object-registry';
import type {Point3} from '../shared/rocks';

/** The interaction requires a nearby, visible chest. Test both lid and lock
 * so the station can be used from either side of a low table. */
export function prepareTransfer(scene:BuildScene,eye:Point3,pack:InventoryState,r:TransferRequest){
  if(typeof r.chestId!=='string'||r.chestId.length>100)throw Error('Choose a storage chest');
  const box=scene.placed.get(r.chestId),o=box?.object;
  if(!o||o.definitionId!=='sea-chest')throw Error('This chest is gone');
  const [x,y,z]=o.position;
  if(![.35,.61].some(h=>{
    const v:Point3=[x-eye[0],y+h-eye[1],z-eye[2]],d=Math.hypot(...v);
    return d>0&&d<=3.55&&scene.raycast(eye,v.map(n=>n/d)as Point3,3)?.solid?.id===o.id;
  }))throw Error('Stand within 3 m and face the chest');
  const damaged=scene.edits.get(o.id);
  if(damaged&&(damaged.removed||damaged.fall||damaged.volume.mask||Object.keys(damaged.volume.bricks).length))
    throw Error('Repair the chest before storing items');
  const chest=o.storage??emptyChest();
  if(chest.revision!==r.chestRevision||pack.revision!==r.packRevision)throw Error('Contents changed. Try that stack again.');
  const result=transferStack(pack,chest,r);
  if(!result)throw Error('Check the stack and available space');
  return {object:{...o,storage:result.chest},inventory:result.pack};
}

/** Cargo survives loss of its supports. Place the same chest on the next
 * floor or exposed soil instead of duplicating its contents into debris. */
export function landChest(scene:BuildScene,o:BuildObject,unsupported:ReadonlySet<string>):BuildObject{
  const [x,y,z]=o.position,c=Math.cos(o.rotation),s=Math.sin(o.rotation);
  const below=scene.nearby(x,z,1.5).filter(b=>b.id!==o.id&&!unsupported.has(b.id)&&b.collider.bottom<y);
  let landing=-Infinity;
  for(const [u,v] of [[0,0],[-.50,-.26],[-.50,.26],[.50,-.26],[.50,.26]]){
    const px=x+c*u+s*v,pz=z-s*u+c*v;
    const h=scene.groundSurface(px,pz,y).height;
    landing=Math.max(landing,h-.012);
    const origin:Point3=[px,y+.015,pz];
    for(const solid of below){
      const t=solidRay(solid,origin,[0,-1,0],Math.max(0,y+.015-h));
      if(t!==null&&t>.014)landing=Math.max(landing,origin[1]-t);
    }
  }
  return {...o,position:[x,Math.min(y,landing),z],support:{kind:'terrain'}};
}
