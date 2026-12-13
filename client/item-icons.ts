import {objectRegistry} from '../shared/object-registry';
const icons:Record<string,string>={rock:'<path d="M6 24 11 10 25 6 34 17 30 30 16 32Z"/><path d="m11 10 9 10 14-3M20 20l-4 12"/>',tree:'<path d="M17 32V20h6v12M20 4c-7 0-12 6-10 10-6 5-2 13 6 12h8c8 1 12-7 6-12C32 10 27 4 20 4Z"/>',wood:'<path d="M7 7h26v26H7ZM13 7v26M20 7v26M27 7v26M7 13h26M7 27h26"/>',stone:'<path d="M5 8h30v24H5ZM5 16h30M5 24h30M15 8v8M27 8v8M11 16v8M23 16v8M16 24v8M29 24v8"/>',torch:'<path d="M17 22h6l-1 13h-4ZM14 18h12l-3 5h-6ZM20 3c1 6 7 7 5 13-1 3-9 3-10 0-2-4 3-5 3-9 1 2 2 2 2-4Z"/>'};
Object.assign(icons,{floor:'<path d="m4 22 16-9 16 9-16 9ZM4 22v5l16 9 16-9v-5M20 31v5M12 18l16 9M20 13l16 9"/>',roof:'<path d="m3 25 17-17 17 17M7 22v11h26V22M12 16l17 17M20 8l13 14"/>',fire:'<path d="m7 30 26 5M7 35l26-5M20 4c0 7 10 10 7 18-3 7-16 7-16-1 0-4 5-6 6-11 1 3 3 4 3-6Z"/>',bed:'<path d="M5 34V10h3v17h27v7M8 18h12v9M20 20h15v7M12 18v-5h7v5M5 30h30"/>',table:'<path d="M4 16h32v5H4ZM8 21v15M32 21v15M5 16l5-8h20l5 8M10 21h20"/>',chair:'<path d="M10 4h20v18H10ZM8 22h24v5H8ZM10 27v9M30 27v9M10 10h20M10 16h20"/>',door:'<path d="M7 36V4h26v32M12 9h17v27H12ZM24 22h2M12 14h17M12 30h17"/>',window:'<path d="M5 8h30v25H5ZM8 11h24v19H8ZM20 11v19M8 21h24M3 34h34"/>'});

Object.assign(icons,{sand:'<path d="M4 29q8-13 16-17 8 4 16 17ZM11 26h.1M19 21h.1M27 26h.1M20 30h.1"/>',dirt:'<path d="m5 20 9-9 17 2 4 12-11 8-15-4ZM5 20l13 4 13-11M18 24l6 9"/>'});
icons['resource-wood']='<path d="M10 8h22a4 4 0 0 1 0 8H10M10 24h22a4 4 0 0 1 0 8H10"/><circle cx="10" cy="12" r="4"/><circle cx="10" cy="28" r="4"/><path d="M18 10h11M18 26h11"/>';
icons.crutches='<path d="M5 5h12M7 5l2 13h4l2-13M9 18l2 18M8 14h6M23 5h12M25 5l2 13h4l2-13M27 18l2 18M26 14h6M9 36h4M27 36h4"/>';
icons.bandage='<path d="m4 14 10-10 22 22-10 10ZM12 13l15 15M15 10l15 15M9 16l15 15M18 17h.1M22 21h.1M26 25h.1"/>';
export function itemIcon(id:string):string {const key=id==='wood'?'resource-wood':id==='stone'?'rock':objectRegistry.get(id)?.icon??id;return `<svg viewBox="0 0 40 40" aria-hidden="true">${icons[key]??icons.wood}</svg>`;}
Object.assign(icons,{
  shovel:'<path d="M29 4l7 7-5 5h-5l-2-2V9ZM26 14 14 26M10 19l11 11c-4 4-10 6-16 5-1-6 1-12 5-16ZM25 12l3 3"/>',
  pickaxe:'<path d="m6 31 18-21 4 4L10 35H6ZM9 5Q25 4 32 15q4 5 4 15-6-10-12-15T9 5ZM25 6l3-3 5 4-4 4"/>',
  hatchet:'<path d="m7 31 19-25 5 4-19 25H7ZM20 12 9 10Q7 17 14 22l6-3M29 13l5 2 2-4-5-3"/>',
  axe:'<path d="M6 33Q17 16 26 5l4 4L10 35H6ZM22 10 10 4Q4 10 4 19l13 1M9 5q-1 8 4 14M29 9l6 3-3 6-6-2"/>',
  hammer:'<path d="m6 31 15-19 5 5-15 18H6ZM11 10l5-6 10 2 10 9-5 9-10-7ZM18 5l-5 6M30 11l-5 9"/>',
  hoe:'<path d="M6 33 29 5l4 3L10 36ZM29 13l5 7-12 1-6 10 13 3 6-12M16 31l13 3"/>',
});
Object.assign(icons,{
  'stilt-deck':'<path d="M4 13 20 5l16 8-16 9ZM4 13v5l16 9 16-9v-5M20 22v13M17 25v10h6V25M5 19v9h4v-7m22 0v7h4v-9M10 10l16 9M16 7l16 9"/>',
  'porch-frame':'<path d="M3 5h34v5H3zM6 10v25h5V10m18 0v25h5V10M11 18l8-8M29 18l-8-8M4 35h9m14 0h9"/>',
  'mine-support':'<path d="M4 7h32v5H4zM7 12v23h5V12m16 0v23h5V12M12 19l7-7m9 7-7-7M6 27h7m14 0h7M3 34l9 1m16 0h9M4 3l8 3m10-4 9 4"/>',
  'porch-rail':'<path d="M6 35V8l3-3 3 3v27ZM28 35V8l3-3 3 3v27ZM12 12h16v5H12ZM12 24h16v5H12Z"/>',
});
Object.assign(icons,{
  'roof-cedar':'<path d="M3 25 14 9l15-3 9 14-17 5-7-10-8 12ZM14 9l9 12 15-3M20 17l15-4M17 13l15-4M21 25v6L6 34v-7"/>',
  'roof-lean':'<path d="M4 23 14 9l22-3-9 13ZM4 23v4l23-4 9-13V6M11 22l10-14M19 20l9-13M7 27v7m25-19v13"/>',
  'gable-vent':'<path d="M3 30 20 8l17 22ZM11 30l9-17 9 17M17 22h6m-8 4h10"/>',
});
Object.assign(icons,{
  'porch-steps':'<path d="M4 33v-7h9v-7h9v-7h14v6h-8v7h-9v7Zm0-7 7-5h2M13 19l7-5h2m0-2 6-5h8v5"/>',
  stairs:'<path d="M4 35v-6h7v-6h7v-6h7v-6h10M6 22 28 4h7M6 22v7m12-17v6m10-14v7M10 35l23-20"/>',
});
Object.assign(icons,{
  shutters:'<path d="M5 6h30v28H5zM20 6v28M9 12h7m8 0h7M9 17h7m8 0h7M9 22h7m8 0h7M9 27h7m8 0h7"/>',
  'loft-hatch':'<path d="M3 19 20 9l17 10-17 11ZM3 19v4l17 11 17-11v-4M11 19l9-5 9 5-9 5ZM16 16l9 5"/>',
});
icons.ladder='<path d="M7 36 13 4h3l-6 32Zm17 0 6-32h3l-6 32ZM15 9h14M14 15h14M13 21h14M12 27h14M11 33h14"/>';
Object.assign(icons,{
  'sea-chest':'<path d="M4 16q0-7 6-7h20q6 0 6 7v15H4zM4 18h32M10 9v22M30 9v22M17 16h6v7h-6zM20 20v1"/>',
  bench:'<path d="M3 19 27 9l10 5-24 10ZM3 19v4l10 5 24-10v-4M7 25v8h4v-6m19-6v8h4V19M11 31l19-8"/>',
  shelves:'<path d="M7 4h26v32H7zM7 14h26M7 24h26M12 14V8h4v6m6 0 3-6 4 2-2 4M13 24v-6h6v6m5 0v-5h4v5M9 33h22"/>',
  lantern:'<path d="M9 34h22v-5H9zM12 29l-2-15 5-5h10l5 5-2 15M10 14h20M16 9V7a4 4 0 0 1 8 0v2M19 18c0 3-4 4-2 8q3 4 6 0c2-3-1-6-4-8Z"/>',
});

icons.hands='<path d="M12 34C9 29 4 25 4 20c0-3 3-4 5-1l4 4V8c0-4 5-4 5 0v9V5c0-4 5-4 5 0v12V7c0-4 5-4 5 0v12-8c0-4 5-4 5 0v11c0 5-2 8-4 12Zm1-11q8-1 9 5M12 37h17"/>';
