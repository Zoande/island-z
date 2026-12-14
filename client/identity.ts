/** Reuse the original browser identity. It owns this survivor's inventory,
 * injuries, position and slot selection on the world server. */
const storageKey='island-z-player-v1';
export interface PlayerIdentity {id:string;nickname:string}
let temporary:PlayerIdentity|undefined;

export function playerIdentity():PlayerIdentity {
  if(temporary)return temporary;
  let stored:{id?:unknown;nickname?:unknown}={};
  try{stored=JSON.parse(localStorage.getItem(storageKey)??'{}')??{};}catch{/* A private tab may forbid storage. */}
  const id=typeof stored.id==='string'&&/^[-a-zA-Z0-9]{16,100}$/.test(stored.id)?stored.id:crypto.randomUUID();
  const nickname=typeof stored.nickname==='string'&&stored.nickname.trim().length<=24?stored.nickname.trim():'';
  return {id,nickname};
}

/** Collect a first-time name while the renderer loads. Returning players
 * start immediately and an unavailable storage API never blocks play. */
export function chooseName(form:HTMLFormElement):Promise<PlayerIdentity>{
  const player=playerIdentity();
  form.hidden=!!player.nickname;
  if(player.nickname)return Promise.resolve(player);
  const field=form.elements.namedItem('nickname') as HTMLInputElement;
  const join=form.querySelector('button')!;
  const validate=()=>{join.disabled=!field.value.trim()||field.value.length>24;};
  field.oninput=validate;
  validate();
  if(innerWidth>=700)field.focus({preventScroll:true});
  return new Promise(resolve=>{
    form.onsubmit=event=>{
      event.preventDefault();
      if(join.disabled)return;
      const profile={id:player.id,nickname:field.value.trim()};
      try{localStorage.setItem(storageKey,JSON.stringify(profile));}catch{temporary=profile;}
      field.blur();form.hidden=true;form.onsubmit=null;field.oninput=null;
      resolve(profile);
    };
  });
}
