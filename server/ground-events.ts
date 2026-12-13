import {solidCells,type SolidRecord} from '../shared/destruction';

interface Group {connections:string[];solids:SolidRecord[]}

/** A brush can cross the edge of a client's subscription. Group on the exact
 * ordered subset, so no peer can receive an edit without its baseline. */
export function groundRecipients(solids:SolidRecord[],sessions:ReadonlyMap<string,{cells:ReadonlySet<string>}>){
  const keys=solids.map(solidCells);
  const groups=new Map<string,Group>();
  for(const [connection,{cells}]of sessions){
    let signature='';
    for(let i=0;i<keys.length;i++)if(keys[i].some(k=>cells.has(k)))signature+=i+',';
    if(!signature)continue;
    let group=groups.get(signature);
    if(!group){
      group={connections:[],solids:solids.filter((_,i)=>keys[i].some(k=>cells.has(k)))};
      groups.set(signature,group);
    }
    group.connections.push(connection);
  }
  return groups.values();
}
