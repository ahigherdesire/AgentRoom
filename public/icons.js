const paths = {
  addperson:'<circle cx="9" cy="8" r="3.6"/><path d="M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1m3-13v6m-3-3h6"/>',
  reply:'<path d="m9 5-7 7 7 7v-4.5c5.5 0 9.5.5 13 5.5-.4-8-5-10.5-13-10.5z"/>',
  attach:'<path d="m21 11-9.6 9.4A6 6 0 0 1 3 12L13.4 2a4 4 0 0 1 5.6 5.7L8.7 18a2 2 0 0 1-2.8-2.8l9.3-9.3"/>',
  slash:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m15 7-6 10"/>',
  mcp:'<path d="m3 12 8-8a3.4 3.4 0 0 1 4.8 4.8L8 16.6m-2-2.4 8-8a3.4 3.4 0 0 1 4.8 4.8L11 18.8l3 3m3.5-14a3.4 3.4 0 0 1 3.1 5.7l-6.8 6.8"/>',
  globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  preview:'<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M2 9h20m-8 0v11M6 6.5h.2m2.8 0h.2"/>',
  arrowup:'<path d="M12 20V4m-7 7 7-7 7 7" stroke-width="2.25"/>',
  external:'<path d="M14 4h6v6M11 13l9-9M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/>',
  left:'<path d="m15 6-6 6 6 6"/>',
  maximize:'<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  picture:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  book:'<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/>',
  activity:'<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  pinboard:'<rect x="3" y="4" width="18" height="17" rx="3"/><path d="M8 2v4m8-4v4M8 13l3 3 5-6"/>',
  plug:'<path d="m14 8 3-3m0 6 3-3M8 7l9 9 3-3-9-9zM11 10l-6 6a3 3 0 0 0 4 4l5-6M3 22l3-3"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  pencil: '<path d="M10 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6M17 3a2.83 2.83 0 0 1 4 4L11 17l-5 1 1-5Z"/>',
  folder: '<path d="M2.5 6a2 2 0 0 1 2-2H9l2.5 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2z"/><path d="M2.5 10h19"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  up: '<path d="M12 20V4m-7 7 7-7 7 7"/>',
  arrow: '<path d="M12 4v16m-7-7 7 7 7-7"/>',
  branch: '<circle cx="6" cy="5" r="2.5"/><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><path d="M6 8v8m12-8v1c0 5-12 1-12 7"/>',
  group: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1c0-3.5 3-5 6.5-5s6.5 1.5 6.5 5v1M15.5 4.8a3.5 3.5 0 0 1 0 6.5M18 14.5c2.5 1 3.5 2 3.5 5"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14-4L3 10m0-6v6h6m-5 3a8 8 0 0 0 14 4l3-3m0 6v-6h-6"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2.5" fill="currentColor" stroke="none"/>',
  dots: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></g>',
  pin: '<path d="m15 3 6 6m-7-5-4 4-5 .8 10.2 10.3L16 14l4-4m-10 4-7 7"/>',
  board: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m7.5 12 3 3 6-6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  double: '<path d="m2 12 4 4L15 7m-4 7 2 2 9-9"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h1"/>',
  diff: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 11h5m-2.5-2.5v5M8 17h5"/>',
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a2.5 2.5 0 0 0 5 0v-1a9 9 0 1 0-4.3 7.6"/>',
  code: '<path d="m7 7-5 5 5 5m10 0 5-5-5-5m-3-3-4 16"/>',
  send: '<path d="M3.1 9.6 21 3l-6.6 17.9-3.1-8.2L3.1 9.6ZM11.3 12.7 20 4" stroke-width="2.1"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/>',
  terminal: '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m6 9 3 3-3 3m6 0h5"/>',
  settings: '<path d="M3 7h9m4 0h5M3 17h4m4 0h10"/><circle cx="14" cy="7" r="2.4"/><circle cx="9" cy="17" r="2.4"/>',
  home: '<path d="M3 10 12 3l9 7v10H3ZM10 20v-7h4v7"/>'
}

export function icon(name, size = 20) {
  return '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>'
}

let palette=new Map()
let deepseek=new Set()
export function applyTeam(members,providers=[]) {
  palette=new Map(members.map((m,i)=>[m.handle,i%6]))
  deepseek=new Set(providers.filter(p=>p.type==='deepseek').map(p=>p.id))
  for (const m of members) if(deepseek.has(m.engine)) deepseek.add(m.handle)
}
export function memberColor(who) {
  return 'hue-'+(palette.get(who)??0)
}

export function avatar(who, small = false) {
  if (deepseek.has(who)) return '<span aria-hidden="true" class="avatar deepseek'+(small?' mini':'')+'"><img alt="" src="/vendor/deepseek.svg"></span>'
  if (who === 'both') return '<span class="pair" aria-hidden="true">' + avatar('claude') + avatar('codex') + '</span>'
  if (!['claude','codex'].includes(who) && /^[a-z][a-z0-9_-]{0,23}$/.test(who)) {
    if (who==='all') return '<span class="symbol">'+icon('group',18)+'</span>'
    return '<span aria-hidden="true" class="avatar person '+memberColor(who)+(small?' mini':'')+'">'+who.slice(0,2).toUpperCase()+'</span>'
  }
  return '<span aria-hidden="true" class="avatar ' + who + (small ? ' mini' : '') + '"><i></i></span>'
}

export function icons(parent = document) {
  for (const el of parent.querySelectorAll('[data-icon]')) {
    el.innerHTML = icon(el.dataset.icon, el.dataset.size || 20)
  }
}
