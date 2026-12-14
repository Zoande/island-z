import type {ItemStack} from './inventory';

export const CHEST_SLOTS=12;
export interface ChestState {revision:number;slots:(ItemStack|null)[]}
export interface TransferRequest {
  requestId:string;
  chestId:string;
  chestRevision:number;
  packRevision:number;
  operation:'store'|'take';
  slot:number;
  item:string;
  count:number;
}
export function emptyChest():ChestState {
  return {revision:0,slots:Array.from({length:CHEST_SLOTS},()=>null)};
}
export function validChest(value:unknown):value is ChestState {
  const c=value as ChestState;
  return !!c&&Number.isSafeInteger(c.revision)&&c.revision>=0&&Array.isArray(c.slots)&&
    c.slots.length===CHEST_SLOTS&&c.slots.every(s=>s===null||!!s&&typeof s.item==='string'&&
      s.item.length<=64&&Number.isSafeInteger(s.count)&&s.count>0&&s.count<=100);
}
export function hasCargo(o?:{storage?:ChestState}){
  return !!o?.storage?.slots.some(s=>s!==null);
}
