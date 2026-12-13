import type {Character} from '../shared/character';
import {coveEmblem} from './arrival';
const directions=['N','NE','E','SE','S','SW','W','NW'];
const pxPerDegree=2.2;

// A repeated tape moves under a fixed needle. The window has enough
// overscan to cross north without rebuilding a single tick on turn.
function compass(){
  const marks=[];
  for(let degrees=-135;degrees<=495;degrees+=5){
    const value=(degrees+360)%360,full=value%45===0,mid=value%15===0;
    marks.push(`<i class="${full?'cardinal':mid?'major':''}" style="left:${degrees*pxPerDegree}px">${full?directions[value/45]:''}</i>`);
  }
  return `<div class="compass"><div class="bearing-clip" aria-hidden="true"><div id="bearing-strip">${marks.join('')}</div></div>
    <div class="needle"></div><div id="bearing" aria-label="Heading">000°</div></div>`;
}
export const directionHud=`
  <div class="location">${coveEmblem}<div>
    <div id="biome">Island Z</div>
    <div class="conditions"><time id="clock">09:00</time><span id="forecast"></span></div>
  </div></div>
  ${compass()}
  <div class="status-pill" data-tooltip=" " data-tooltip-title="World connection" data-tooltip-detail="Round-trip time to the island server.">
    <i class="dot"></i><span id="status" role="status" aria-live="polite">Connecting</span><span id="ping"></span>
  </div>`;
export const quickActions=`<aside class="quick-actions">
  <button type="button" id="open-pack" aria-keyshortcuts="E"><kbd>E</kbd>Pack</button>
  <button type="button" id="open-craft" aria-keyshortcuts="B"><kbd>B</kbd>Craft</button>
</aside>
<div class="play-hint"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
  <rect x="5" y="1.4" width="14" height="21" rx="7"/><path d="M5 10h14m-7 0V2"/><path d="M7.5 8A5 5 0 0 1 10 4v4Z" fill="currentColor"/></svg>
  Click to explore</div><div class="reticle" aria-hidden="true"></div>`;
export const settingsIcon=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">
  <path d="M3 5h10m5 0h3M3 12h3m5 0h10M3 19h8m5 0h5"/><circle cx="15.5" cy="5" r="2.5"/><circle cx="8.5" cy="12" r="2.5"/><circle cx="13.5" cy="19" r="2.5"/></svg>`;

const get=(id:string)=>document.getElementById(id)!;
const write=(node:HTMLElement,text:string)=>{if(node.textContent!==text)node.textContent=text;};
export function createHud(){
  const tape=get('bearing-strip'),heading=get('bearing'),ping=get('ping'),status=get('status');
  const vitals=document.querySelector<HTMLElement>('.vitals')!;
  const bubbles=[...vitals.querySelectorAll<HTMLElement>('.bubble')],oxygen=get('oxygen'),oxygenTime=get('oxygen-time');
  const stamina=get('stamina'),staminaStatus=get('stamina-state');
  let lastAngle=NaN,lastOxygen='',lastStamina='';
  return {
    conditions(region:string,time:string,weather:string,connection:string,rtt:number){
      write(get('biome'),region);write(get('clock'),time);write(get('forecast'),weather);
      write(status,connection);status.parentElement!.classList.toggle('offline',connection!=='Online');
      write(ping,rtt>0&&connection==='Online'?Math.round(rtt)+' ms':'');
    },
    update(yaw:number,player:Character){
      const angle=Math.round((yaw*180/Math.PI%360+360)%360*5)/5;
      if(angle!==lastAngle){
        lastAngle=angle;
        tape.style.transform='translate3d('+(-angle*pxPerDegree)+'px,0,0)';
        const degrees=Math.round(angle)%360;
        write(heading,String(degrees).padStart(3,'0')+'°');
      }
      const breath=Math.max(0,player.oxygen),capacity=player.oxygenCapacity;
      const oxygenKey=[breath.toFixed(1),capacity,player.underwater,player.swimming,player.oxygenDrainRate].join('/');
      if(oxygenKey!==lastOxygen){
        lastOxygen=oxygenKey;
        vitals.classList.toggle('show-breath',player.underwater||player.swimming||breath<capacity-.05);
        vitals.classList.toggle('low-oxygen',breath<capacity*.25);
        const seconds=Math.ceil(breath/(player.underwater?player.oxygenDrainRate:1));
        write(oxygenTime,seconds+'s');
        oxygen.setAttribute('aria-valuemax',capacity.toFixed(1));oxygen.setAttribute('aria-valuenow',breath.toFixed(1));
        oxygen.setAttribute('aria-valuetext',seconds+' seconds of breath remaining');
        const fill=breath/capacity*bubbles.length;
        bubbles.forEach((b,i)=>b.style.setProperty('--fill',String(Math.max(0,Math.min(1,fill-i)))));
      }
      const state=player.exhausted?'Exhausted':player.swimming?'Swimming':
        player.posture==='crawl'?'Crawling':player.posture==='crouch'?'Crouched':'';
      const staminaKey=player.stamina.toFixed(1)+state;
      if(staminaKey!==lastStamina){
        lastStamina=staminaKey;
        stamina.setAttribute('aria-valuenow',player.stamina.toFixed(1));
        stamina.setAttribute('aria-valuetext',Math.round(player.stamina)+' percent');
        stamina.style.setProperty('--fill',String(player.stamina/100));
        vitals.classList.toggle('exhausted',player.exhausted);
        write(staminaStatus,state);
      }
    }
  };
}
