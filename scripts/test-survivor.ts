import type {Page} from 'playwright';
/** A fresh local profile per benchmark. Reloads within a run use the same survivor. */
export async function testSurvivor(page:Page,nickname:string){
  const profile={id:crypto.randomUUID(),nickname};
  await page.addInitScript(player=>localStorage.setItem('island-z-player-v1',JSON.stringify(player)),profile);
}
