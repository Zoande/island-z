import {craftRecipe,recipes,type InventoryState,type Recipe} from '../shared/inventory';
import {workTool} from '../shared/tools';
import {itemIcon} from './item-icons';

export const recipeGroups=['Tools','Building','Furniture','Lighting','Care'] as const;
type RecipeGroup=typeof recipeGroups[number];
export function recipeGroup(id:string):RecipeGroup{
  if(workTool(id)!=='hands')return 'Tools';
  if(['bandage','crutches'].includes(id))return 'Care';
  if(['lantern','torch','torch-wall','campfire'].includes(id))return 'Lighting';
  if(['bench','chair','bed','shelves','table','sea-chest','crafting-desk'].includes(id))return 'Furniture';
  return 'Building';
}

const priority=(r:Recipe)=>(r.station==='hand'?0:5)+(recipeGroup(r.id)==='Tools'?0:r.id==='crafting-desk'?1:2);
const catalogue=[...recipes].sort((a,b)=>priority(a)-priority(b));
export function resources(inventory:InventoryState){
  const counts=new Map<string,number>();
  for(const slot of [...inventory.slots,inventory.offhand])if(slot)
    counts.set(slot.item,(counts.get(slot.item)??0)+slot.count);
  return counts;
}
const materialName=(id:string)=>id.charAt(0).toUpperCase()+id.slice(1);
export function recipeStatus(recipe:Recipe,inventory:InventoryState,counts:Map<string,number>,atDesk:boolean,connected:boolean,busy:boolean){
  const costs=Object.entries(recipe.cost).map(([id,n])=>({id,need:n,have:counts.get(id)??0}));
  const missing=costs.filter(c=>c.need>c.have);
  const reasons:string[]=[];
  if(!connected)reasons.push('Reconnect to craft.');
  if(recipe.station==='desk'&&!atDesk)reasons.push('Requires a crafting desk.');
  if(missing.length)reasons.push('Missing materials: '+missing.map(c=>
    materialName(c.id)+': '+c.have+' owned, '+c.need+' required').join(', ')+'.');
  if(!missing.length&&!craftRecipe(inventory,recipe.id))reasons.push('Pack full. Make space for this item.');
  if(busy)reasons.push('Crafting in progress.');
  return {costs,missing,reasons,available:!reasons.length};
}
export function recipeMatches(recipe:Recipe,query:string,category:string){
  const group=recipeGroup(recipe.id);
  if(category&&group!==category)return false;
  const haystack=[recipe.label,recipe.id.replaceAll('-',' '),group,...Object.keys(recipe.cost)].join(' ').toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(word=>haystack.includes(word));
}

type Options={
  inventory:InventoryState; connected:boolean; atDesk:boolean;
  busy:(id:string)=>boolean; hints:(id:string)=>string[];
};

/** Keep search, filters and scroll position stable through speculative
 * inventory changes, server replies and reconnects. */
export class RecipeBrowser {
  readonly element=document.createElement('section');
  private readonly search:HTMLInputElement;
  private readonly category:HTMLSelectElement;
  private readonly ready:HTMLButtonElement;
  private readonly grid:HTMLElement;
  private readonly summary:HTMLElement;
  private options?:Options;
  constructor(){
    this.element.className='recipe-browser';
    this.element.innerHTML=`
      <div class="recipe-tools">
        <label class="recipe-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6"/></svg>
          <input type="search" aria-label="Search recipes by item or material" placeholder="Item or material" maxlength="64">
        </label>
        <select aria-label="Recipe category"><option value="">All items</option>${recipeGroups.map(g=>'<option>'+g+'</option>').join('')}</select>
      </div>
      <div class="recipe-heading">
        <span class="recipe-summary" aria-live="polite"></span>
        <button type="button" class="recipe-ready" aria-pressed="false">Can craft</button>
      </div>
      <div class="recipe-grid" role="region" aria-label="Recipes"></div>`;
    this.search=this.element.querySelector('input')!;
    this.category=this.element.querySelector('select')!;
    this.ready=this.element.querySelector('.recipe-ready')!;
    this.summary=this.element.querySelector('.recipe-summary')!;
    this.grid=this.element.querySelector('.recipe-grid')!;
    this.search.addEventListener('input',()=>this.draw(true));
    this.category.addEventListener('change',()=>this.draw(true));
    this.ready.addEventListener('click',()=>{
      this.ready.setAttribute('aria-pressed',String(!this.onlyReady));this.draw(true);
    });
    this.grid.addEventListener('click',event=>{
      if((event.target as Element).closest('.recipe-reset')){this.reset();this.draw(true);this.search.focus();}
    });
  }
  private get onlyReady(){return this.ready.getAttribute('aria-pressed')==='true';}
  reset(){
    this.search.value='';this.category.value='';this.ready.setAttribute('aria-pressed','false');
    this.grid.scrollTop=0;
  }
  update(options:Options){this.options=options;this.draw(false);}
  private draw(resetScroll:boolean){
    if(!this.options)return;
    const {inventory,atDesk,connected,busy,hints}=this.options;
    const counts=resources(inventory),scroll=resetScroll?0:this.grid.scrollTop;
    const cards:string[]=[];
    for(const recipe of catalogue){
      if(!recipeMatches(recipe,this.search.value,this.category.value))continue;
      const working=busy(recipe.id);
      const {costs,available,reasons,missing}=recipeStatus(recipe,inventory,counts,atDesk,connected,working);
      if(this.onlyReady&&!available&&!working)continue;
      const tooltip=[...hints(recipe.output.item),'Produces '+recipe.output.count+' '+recipe.label+'.',
        ...costs.map(c=>materialName(c.id)+': '+c.have+' owned, '+c.need+' required.'),...reasons];
      const note=missing.length&&connected&&(atDesk||recipe.station==='hand')?'':reasons[0];
      const ingredients=costs.map(({id,have,need})=>
        `<span class="recipe-cost${have<need?' short':''}">${itemIcon(id)} ${materialName(id)} <b>${have}/${need}</b></span>`).join('');
      cards.push(`<article class="recipe-card${available?' available':''}">
        <div class="recipe-result"><span class="recipe-result-icon">${itemIcon(recipe.output.item)}</span>
        ${recipe.output.count>1?'<span class="recipe-amount">×'+recipe.output.count+'</span>':''}
        <h3>${recipe.label}</h3></div><div class="recipe-costs">${ingredients}</div>
        ${note&&!working?'<p class="recipe-availability">'+note+'</p>':''}
        <button type="button" class="craft-button" data-craft="${recipe.id}" aria-label="Craft ${recipe.label}"
          aria-disabled="${!available}" data-tooltip=" " data-tooltip-title="${recipe.label}"
          data-tooltip-detail="${tooltip.join('\n').replaceAll('&','&amp;').replaceAll('"','&quot;')}">${working?'Making…':'Craft'}</button>
      </article>`);
    }
    const n=cards.length;
    this.summary.textContent=(atDesk?'At desk':'By hand')+' · '+n+(n===1?' recipe':' recipes');
    this.grid.innerHTML=cards.join('')||`<div class="recipe-empty"><h3>${this.onlyReady?'Nothing ready to craft':'No matching recipes'}</h3>
      <button type="button" class="recipe-reset">Show all recipes</button></div>`;
    this.grid.scrollTop=scroll;
  }
}
