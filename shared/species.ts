/** Shape and surface traits shared by the forest, the plantable catalogue,
 * collision and the timber generator. Keep existing catalogue indices stable. */
export interface TreeTraits {
  label:string;
  form:'spire'|'umbrella'|'column'|'spreading'|'weeping'|'crooked';
  height:number;
  trunk:number;
  crown:number;
  bare:number;
  limbs:number;
  lean:number;
  bark:'oak'|'birch'|'pine'|'cedar';
  spray:number;
  tint:[number,number,number];
  variants:number;
}
export const treeSpecies={
  pine:   {label:'Shore pine',form:'umbrella',height:14,trunk:.44,crown:4.7,bare:.37,limbs:24,lean:2.05,bark:'pine',spray:0,tint:[.93,.89,.69],variants:2},
  spruce: {label:'Blue spruce',form:'spire',height:22,trunk:.4,crown:3.85,bare:.12,limbs:53,lean:.34,bark:'pine',spray:1,tint:[.61,.80,1.08],variants:2},
  cedar:  {label:'Red cedar',form:'spire',height:27,trunk:.69,crown:5.2,bare:.24,limbs:50,lean:.41,bark:'cedar',spray:1,tint:[.77,.68,.39],variants:2},
  fir:    {label:'Silver fir',form:'spire',height:18,trunk:.305,crown:3.1,bare:.18,limbs:43,lean:.18,bark:'pine',spray:1,tint:[.67,.88,.79],variants:1},
  juniper:{label:'Wind juniper',form:'crooked',height:6.7,trunk:.32,crown:3.45,bare:.19,limbs:20,lean:1.55,bark:'cedar',spray:0,tint:[.63,.69,.76],variants:1},
  larch:  {label:'Golden larch',form:'spire',height:16,trunk:.27,crown:3.5,bare:.30,limbs:35,lean:.55,bark:'pine',spray:2,tint:[1.53,1.20,.46],variants:1},
  aspen:  {label:'Quaking aspen',form:'column',height:18.8,trunk:.204,crown:2.85,bare:.41,limbs:22,lean:.44,bark:'birch',spray:3,tint:[1.64,1.23,.42],variants:2},
  willow: {label:'River willow',form:'weeping',height:10.1,trunk:.485,crown:5.2,bare:.21,limbs:23,lean:.85,bark:'oak',spray:4,tint:[.98,.93,.62],variants:1},
  maple:  {label:'Sunset maple',form:'spreading',height:13.6,trunk:.39,crown:4.6,bare:.32,limbs:24,lean:.76,bark:'cedar',spray:5,tint:[2.13,.53,.26],variants:2},
  alder:  {label:'Red alder',form:'spreading',height:12,trunk:.28,crown:3.5,bare:.28,limbs:18,lean:1.27,bark:'oak',spray:3,tint:[.72,.92,.75],variants:1}
} as const satisfies Record<string,TreeTraits>;
export type ForestSpecies=keyof typeof treeSpecies;
export type TreeKind='oak'|'birch'|'palm'|ForestSpecies;
export const forestSpecies=Object.keys(treeSpecies) as ForestSpecies[];
export const forestVariants=forestSpecies.flatMap(kind=>Array.from({length:treeSpecies[kind].variants},(_,model)=>({kind,model,scale:1})));
export function isForestSpecies(kind:string):kind is ForestSpecies{
  return Object.hasOwn(treeSpecies,kind);
}
export function isTreeKind(kind:string):kind is TreeKind{
  return kind==='oak'||kind==='birch'||kind==='palm'||isForestSpecies(kind);
}
export function treeSize(kind:ForestSpecies,variant:number){
  const t=treeSpecies[kind],factor=variant===1?.79:1;
  return {height:t.height*factor,radius:t.trunk*factor};
}
