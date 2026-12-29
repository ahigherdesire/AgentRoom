import { icon } from './icons.js'

const verbs = {
  child:['group','Running','Used','subagent'], command:['terminal','Running','Ran','command'], search:['globe','Searching','Searched','web search'],
  read:['book','Reading','Read','file'], edit:['pencil','Editing','Edited','file'],
  tool:['mcp','Using','Used','tool'], find:['search','Searching files','Searched files','file search'],
  skill:['slash','Loading','Loaded','skill'], note:['activity','','','update'],
  web:['globe','Opening','Opened','page']
}
const esc = value => String(value ?? '').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c])
const time = ms => ms >= 1000 ? (ms/1000).toFixed(1)+'s' : ms + 'ms'
export function activity(trace, running = false, id = '') {
  if (!trace?.events?.length) return ''
  const totals = new Map()
  for (const event of trace.events) {
    if (event.kind !== 'note') totals.set(event.kind,(totals.get(event.kind)||0)+1)
  }
  const groups = [...totals].map(([kind,n]) => {
    if (kind === 'search') return 'Searched the web' + (n>1 ? ' ' + n + ' times' : '')
    if (kind === 'find') return 'Searched files'
    const [, ,verb,word] = verbs[kind]
    return verb + ' ' + n + ' ' + word + (n===1 ? '' : 's')
  })
  let summary = groups.map((label,i)=>i ? label.toLowerCase() : label).join(', ') || 'Progress updates'
  const active = trace.events.findLast(row => row.status === 'running')
  if (running && active) {
    const [,verb,,word] = verbs[active.kind]
    summary = (active.kind === 'search' ? 'Searching the web' : verb + ' ' + (active.kind === 'find' ? '' : word)) + '…'
  }
  const rows = trace.events.map((row,n) => {
    const [symbol,present,past] = verbs[row.kind]
    const status = row.status === 'running' ? present : past
    const extra = row.kind === 'search' ? ' the web' : row.kind === 'child' ? ' subagent' : row.kind === 'command' ? ' command' : row.kind === 'skill' ? ' skill' : ''
    const tail = row.status === 'failed' ? 'Failed' : row.status === 'stopped' ? 'Stopped' :
      row.status === 'running' ? 'Running' : row.ms != null ? time(row.ms) : ''
    if (row.kind === 'note') return '<div class="public-note">' + esc(row.label) + '</div>'
    return '<details data-trace="' + id + '-' + n + '" class="event ' + row.status + '"><summary>' + icon(symbol,15) +
      '<span>' + esc(status + extra) + '</span><span class="ellipsis">' + esc(row.label) + '</span><small>' +
      tail + '</small>' + icon('right',14) + '</summary><div><pre>' + esc(row.label) + '</pre>' +
      (row.detail ? '<p>' + esc(row.detail) + '</p>' : '') + (row.code != null ? '<p>Exit code ' + row.code + '</p>' : '') + '</div></details>'
  }).join('')
  return '<details data-trace="' + id + '" class="activity-log"><summary>' + icon(verbs[active?.kind || totals.keys().next().value || 'note'][0],16) +
    '<span>' + esc(summary) + '</span>' + icon('down',14) + '</summary><div class="events">' + rows + '</div></details>'
}

export function sampleTrace(sender) {
  const events = sender === 'claude' ? [
    {kind:'read',label:'search.js',detail:'Review the title filter',status:'done'}
  ] : [
    {kind:'command',label:'node --test',detail:'Check existing test coverage',status:'done',code:0},
    {kind:'read',label:'search.js',detail:'Check where to normalize the query',status:'done'}
  ]
  return {events}
}
