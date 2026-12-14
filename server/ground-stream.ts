import {groundPages} from '../shared/region-pages';
import type {SavedGround} from '../shared/terrain-stroke';

export interface GroundCursor {tile:number;slot:number;limit:number}
export interface GroundBatch {pages:Uint8Array[];next?:GroundCursor}

/** Slot numbers belong to an immutable metre coordinate. A later edit
 * replaces the field but never shifts its neighbours under a live reader.
 * Cursors live only in the HTTP response and hold no server resources. */
export class GroundIndex {
  private buckets=new Map<string,string[]>();
  add(key:string,id:string){
    const ids=this.buckets.get(key);
    if(ids)ids.push(id);
    else this.buckets.set(key,[id]);
  }
  get(key:string){return this.buckets.get(key);}
  read(keys:string[],field:(id:string,key:string)=>SavedGround|undefined,cursor?:GroundCursor):GroundBatch{
    const records:SavedGround[]=[];
    let bytes=0,visited=0;
    for(let tile=cursor?.tile??0;tile<keys.length;tile++){
      const key=keys[tile],ids=this.buckets.get(key);
      if(!ids)continue;
      const limit=tile===cursor?.tile?cursor.limit:ids.length;
      for(let slot=tile===cursor?.tile?cursor.slot:0;slot<limit;slot++){
        // Return control to the writer after a small number of pages, even
        // inside a single tile with thousands of excavated cells.
        if(visited++>=192||bytes>=768*1024)
          return {pages:[...groundPages(records)],next:{tile,slot,limit}};
        const value=field(ids[slot],key);
        if(!value)continue;
        records.push(value);bytes+=value[4].byteLength;
      }
    }
    return {pages:[...groundPages(records)]};
  }
}
