import { groupMembers } from './team.js'
import { apiModels,providerFor } from './providers.js'
import { agents, recipients, requestedSkill } from './routing.js'
import { activity } from './activity.js'
import { settings,choiceButtons } from './settings.js'
import { contextPanel } from './context.js'
import { media } from './media.js'
import { browserPane } from './browser.js'
import { $, names, title, esc, group, agentList, listChats, conversation } from './render.js'
import { icon, avatar, icons, applyTeam } from './icons.js'
import { approvals, showTools } from './tools.js'
import { dialogs } from './dialogs.js'

icons()
const input = $('message'), timeline = $('timeline'), shell = $('shell'), menu = $('menu')
const mobile = matchMedia('(max-width:830px)')
const fine = matchMedia('(pointer:fine)')
const popup = $('suggestions')
let state, notice, refreshTimer, seq = 0, socket, retry = 500, history = [], older = false
let roomId = location.hash.slice(1), current = '', signature = '', boardKey = ''
let lastBranch = '', branchTime = 0
async function branchLabel(chat, busy) {
  const button = $('worktrees')
  const label = button.querySelector('span')
  button.classList.toggle('enabled', chat.isolated)
  const key = [chat.id, chat.project, chat.isolated, busy].join('/')
  if (key === lastBranch && Date.now() - branchTime < 20000) return
  lastBranch = key
  branchTime = Date.now()
  label.textContent = chat.isolated ? 'Separate worktrees' : 'Shared folder'
  button.title = chat.isolated ? 'Each agent has a separate branch' : 'Shared checkout · Set up Git worktrees'
  if (chat.isolated) return
  try {
    const { branch } = await api('branch?room=' + chat.id)
    if (lastBranch !== key) return
    if (branch) label.textContent = branch + ' · Shared folder'
    button.title = (branch ? branch + ' · ' : 'No Git branch · ') + 'Shared folder · Set up Git worktrees'
  } catch {}
}
let candidates = [], picked = 0, mentionIndex = 0, matches = [], index = 0
const drafts = new Map()
const options = dialogs({ getState: () => state, api, post, switchChat, toast })

const helpers={getState:()=>state,api,post,show:options.show,toast}
const providers=apiModels(helpers)
const preferences=settings({...helpers,providers}), contexts=contextPanel(helpers)
const people=groupMembers({...helpers,preferences,contexts,mention:choose})
const attachments=media({toast,room:()=>current,onChange:delivery}), browser=browserPane({...helpers,add:attachments.add,room:()=>current})
$('connections').onclick=preferences.servers
$('choices').onclick=e=>{
  const el=e.target.closest('[data-model]')
  if(el) preferences.model(el.dataset.model)
}

function toast(text) {
  $('toast').textContent = text
  $('toast').hidden = false
  clearTimeout(notice)
  notice = setTimeout(() => { $('toast').hidden = true }, 4300)
}
function act(fn) {
  return async (...args) => { try { await fn(...args) } catch (e) { toast(e.message) } }
}
async function api(route, body) {
  const headers = { 'X-AgentRoom': '1' }
  const init = { method: body === undefined ? 'GET' : 'POST', headers }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let res
  try { res = await fetch('/api/' + route, init) }
  catch { throw new Error('AgentRoom is offline. Start the local server and try again.') }
  const result = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(result.error || 'Could not complete that request.')
  return result
}
async function post(route, data = {}) {
  const value = await api(route, { room: current, ...data })
  await refresh()
  return value
}
async function refresh() {
  const ticket = ++seq
  const data = await api('state?room=' + encodeURIComponent(roomId))
  if (ticket !== seq) return
  const changed = current !== data.chat.id
  // Keep the moving 50-message window contiguous after loading older history.
  if (!changed && history.length && state) {
    const boundary = data.messages[0]?.id
    if (state.messages.some(m => m.id === boundary)) {
      history.push(...state.messages.filter(m => m.id < boundary))
    } else history = []
  }
  const projectChanged=state && (state.chat.project!==data.chat.project || state.chat.isolated!==data.chat.isolated)
  const finished=state?.jobs.some(job=>job.room===current && job.running && !data.jobs.some(j=>j.room===current && j.agent===job.agent && j.running))
  if ((changed || projectChanged) && !$('preview').hidden) browser.close()
  state = data
  if (finished && !changed && !projectChanged && !$('preview').hidden) browser.files.refresh()
  if (changed) {
    if (current) drafts.set(current, input.value)
    current = roomId = data.chat.id
    window.history.replaceState(null, '', '#' + roomId)
    history = []
    signature = boardKey = ''
    $('task').value = ''
    toggleTasks(false)
    endSearch()
    input.value = drafts.get(current) || ''
    attachments.paint()
    attempt=null
    resize()
    popup.hidden = true
    showMenu(false)
  }
  if (!history.length) older = data.older
  render(changed)
}
function schedule() {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(act(refresh), 60)
}

function connect() {
  socket = new WebSocket('ws://' + location.host + '/live')
  socket.onmessage = schedule
  socket.onopen = () => { $('connection').hidden = true; retry = 500 }
  socket.onclose = () => {
    $('connection').hidden = false
    setTimeout(connect, retry)
    retry = Math.min(10000, retry * 1.7)
  }
  socket.onerror = () => socket.close()
}
function syncHTML(el, html) {
  if (el._html === html) return
  const opened=[...el.querySelectorAll('details[open]')].map(d=>d.dataset.trace)
  el.innerHTML = html
  for(const d of el.querySelectorAll('[data-trace]')) d.open=opened.includes(d.dataset.trace)
  el._html = html
}
function chatList() {
  const draft = id => drafts.get(id)?.trim().slice(0,140) || attachments.summary(id)
  syncHTML($('chats'), listChats(state, $('filter').value, draft))
}
function render(changed) {
  const { chat, messages, tasks, jobs, refreshing } = state
  const following = changed || nearBottom()
  const local = jobs.filter(j => j.room === current)
  document.title = title(chat) + ' · AgentRoom'
  $('project-name').textContent = chat.private ? 'Private folder' : chat.name
  $('project').title = chat.project
  branchLabel(chat, local.length)
  $('title').textContent = title(chat)
  applyTeam(state.members || [],state.providers)
  $('api-count').textContent=state.providers?.length || '+'
  const directApi=providerFor(state,chat.mode)
  $('pick-skill').hidden=$('tools').hidden=!!directApi
  chat.handles=(state.members||[]).filter(m=>m.active).map(m=>m.handle)
  delivery()
  $('team').hidden=$('manage-team').hidden=chat.mode!=='both'
  $('member-count').textContent=chat.handles.length?chat.handles.length+3:'Team'
  $('people').textContent = chat.mode === 'both' ? ['You','Claude Code','Codex CLI',...chat.handles.map(h=>'@'+h)].join(', ') : 'You, ' + names[chat.mode]
  $('people').title=$('people').textContent
  syncHTML($('portraits'), avatar(chat.mode))
  input.placeholder = chat.mode === 'both' ? (mobile.matches ? 'Message the group…' : 'Message the group…  @ to mention, / for skills') : 'Message ' + names[chat.mode] + '…'
  $('mention').hidden = chat.mode !== 'both'
  syncHTML($('choices'),choiceButtons(state))
  contexts.update()
  $('connector-count').textContent=1+state.connectors.filter(s=>s.enabled).length
  $('unlink').hidden = !chat.linked
  $('refresh').classList.toggle('spinning', refreshing)
  $('refresh').setAttribute('aria-busy', String(refreshing))
  $('guard').hidden = !chat.paused || !!state.approvals.length
  $('approvals').hidden = !state.approvals.length
  syncHTML($('approvals'), approvals(state.approvals))
  $('stop').hidden = !jobs.length
  if (document.activeElement !== $('slider') || changed) {
    $('slider').value = chat.max_turns
    sliderPaint()
  }
  $('used').textContent = chat.consecutive_agent_turns + ' of ' + (chat.max_turns + chat.bonus) + ' turns used'
  chatList()
  syncHTML($('agents'), agentList(state))
  const done = tasks.filter(t => t.done).length
  $('task-count').textContent = done + ' / ' + tasks.length
  $('task-progress').max = tasks.length || 1
  $('task-progress').value = done
  const nextBoard = JSON.stringify(tasks)
  if (nextBoard !== boardKey) {
    boardKey = nextBoard
    const focusId = document.activeElement.dataset?.taskId
    $('task-items').innerHTML = tasks.map(t =>
      '<div><label><input type="checkbox" data-task-id="' + t.id + '"' + (t.done ? ' checked' : '') + '><span>' +
      esc(t.text) + '</span></label><button class="icon" data-remove="' + t.id + '" aria-label="Remove task" title="Remove task">' + icon('close', 16) + '</button></div>').join('')
    if (focusId) document.querySelector('[data-task-id="' + focusId + '"]')?.focus()
  }
  const next = [current, chat.title, chat.example,chat.handles.join(','), messages.length, messages[0]?.id, messages.at(-1)?.id, history.length,JSON.stringify(messages.map(m=>m.trace))].join('/')
  if (signature !== next) {
    signature = next
    const expanded = new Set([...$('messages').querySelectorAll('details[open]')].map(el=>el.dataset.trace || 'diff'+el.closest('[data-id]').dataset.id))
    $('messages').innerHTML = conversation(chat, [...history, ...messages])
    if (!changed) for(const d of $('messages').querySelectorAll('details')) {
      if(expanded.has(d.dataset.trace || 'diff'+d.closest('[data-id]').dataset.id)) d.open=true
    }
    if (!$('find').hidden) findMatches()
  }
  $('older').hidden = !older
  const waiting = local.filter(j => j.running || !chat.paused)
  syncHTML($('thinking'), waiting.filter((j, n) => waiting.findIndex(k => k.agent === j.agent) === n).map(j =>{
    const children=j.trace?.events?.filter(row=>row.kind==='child' && row.status==='running') || []
    const count=j.trace?.usage?.total
    const label=j.waiting?' · Waiting for approval':j.running ? (j.activity ? ' · ' + esc(j.activity) : ' is thinking…') + '<i></i>' : ' is queued'
    return '<div class="working"><div class="thinking ' + (j.engine || j.agent) + '">' + avatar(j.agent, true) + names[j.agent] + label +
      (count?' <small>'+count.toLocaleString()+' tokens</small>':'')+'</div>'+
      (children.length?'<div class="children">'+icon('group',16)+'<b>'+children.length+' subagent'+(children.length===1?'':'s')+' working</b> '+esc(children.map(c=>c.label).join(' · '))+'</div>':'')+
      activity(j.trace,true,'live-'+j.agent)+'</div>'
  }).join(''))
  if (chat.example && !local.length && (changed || timeline.scrollTop===0)) {timeline.scrollTop=0;onScroll();return}
  if (following && $('find').hidden) bottom()
  else onScroll()
}
function nearBottom() { return timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop < 75 }
function bottom() { timeline.scrollTop = timeline.scrollHeight; onScroll() }
function onScroll() { $('jump').hidden = nearBottom() }
timeline.onscroll = onScroll
$('jump').onclick = bottom
document.fonts.ready.then(() => { if (nearBottom() && !state?.chat.example) bottom() })
$('older').onclick = act(async () => {
  const id = current
  const before = history[0]?.id || state.messages[0]?.id
  const result = await api('history?room=' + id + '&before=' + before)
  if (id !== current || before !== (history[0]?.id || state.messages[0]?.id)) return
  const old = timeline.scrollHeight
  history.unshift(...result.messages)
  older = result.older
  render(false)
  timeline.scrollTop = timeline.scrollHeight - old
})

function sidebar(show) {
  shell.classList.toggle('drawer', mobile.matches && show)
  shell.classList.toggle('collapsed', !mobile.matches && !show)
  document.querySelector('main').inert = show && mobile.matches
  if (show && mobile.matches) $('new-chat').focus()
}
function setWidth() {
  $('expand').innerHTML = icon(mobile.matches ? 'menu' : 'panel')
  sidebar(!mobile.matches)
  if (state) render(false)
}
setWidth()
mobile.addEventListener('change', setWidth)
$('expand').onclick = () => sidebar(true)
$('collapse').onclick = $('scrim').onclick = () => { sidebar(false); $('expand').focus() }
async function switchChat(id) {
  if (!id) return
  if (mobile.matches) sidebar(false)
  if (location.hash !== '#' + id) window.history.pushState(null, '', '#' + id)
  roomId = id
  await api('select', { room: id }).catch(() => {})
  await refresh()
  if (fine.matches) input.focus()
}
window.onhashchange = act(() => switchChat(location.hash.slice(1) || state?.chat.id))
$('chats').onclick = act(async event => {
  const link = event.target.closest('a')
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  await switchChat(link.hash.slice(1))
})
$('filter-button').onclick = () => {
  const f = $('filter')
  f.hidden = !f.hidden
  if (f.hidden) { f.value = ''; chatList() } else f.focus()
}
$('filter').oninput = chatList
$('filter').onkeydown = e => { if (e.key === 'Escape') $('filter-button').click() }
$('new-chat').onclick = options.newChat
$('project').onclick = $('move').onclick = options.project
$('worktrees').onclick = options.worktrees
$('rename').onclick = options.rename
$('delete').onclick = options.remove
$('agents').onclick = $('accounts').onclick = options.accounts
$('refresh').onclick = act(async () => { await post('refresh'); toast('Checking both CLI connections…') })
$('unlink').onclick = act(async () => { await post('unlink'); toast('Manual terminal access revoked.') })
$('stop').onclick = act(async () => {
  if (!state.jobs.length) return toast('No agents are running.')
  await post('stop')
  toast('All agent turns stopped.')
})
$('continue').onclick = act(() => post('continue'))
function sliderPaint() {
  const slider = $('slider')
  $('limit-value').value = slider.value
  slider.style.setProperty('--amount', ((slider.value - slider.min) * 100 / (slider.max - slider.min)) + '%')
}
$('slider').oninput = sliderPaint
$('slider').onchange = act(e => post('limit', { value: Number(e.target.value) }))

function showMenu(show) {
  menu.hidden = !show
  $('more').setAttribute('aria-expanded', String(show))
}
$('more').onclick = () => showMenu(menu.hidden)
$('menu-search').onclick = () => $('search').click()
$('menu-context').onclick = () => $('context').click()
document.addEventListener('click', e => {
  if (!e.target.closest('#more')) showMenu(false)
  if (!e.target.closest('#composer, [data-who]')) popup.hidden = true
})
document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]')) return
  if (event.key === 'Escape') {
    if (!menu.hidden) { showMenu(false); $('more').focus() }
    else if (!popup.hidden) popup.hidden = true
    else if (!$('quote').hidden) attachments.reply(null)
    else if (!$('find').hidden) endSearch()
    else if (shell.classList.contains('drawer')) sidebar(false)
    else if (!$('board').hidden) toggleTasks(false)
  }
  if (!event.isComposing && event.key.toLowerCase()==='f' && (event.ctrlKey || event.metaKey) && $('preview').hidden) {
    event.preventDefault()
    if ($('find').hidden) $('search').click()
    else $('query').select()
  }
  if (event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    options.newChat()
  }
})

function toggleTasks(open) {
  $('board').hidden = !open
  $('task-toggle').setAttribute('aria-expanded', String(open))
}
$('task-toggle').onclick = () => toggleTasks($('board').hidden)
$('task-form').onsubmit = act(async e => {
  e.preventDefault()
  const value = $('task').value.trim()
  if (!value) return
  await post('task', { action: 'add', text: value })
  $('task').value = ''
  $('task').focus()
})
function taskText(id) { return state.tasks.find(t => t.id === Number(id)).text }
$('task-items').onchange = act(async e => {
  const el = e.target
  try { await post('task', { text: taskText(el.dataset.taskId), action: el.checked ? 'complete' : 'reopen' }) }
  catch (err) { el.checked = !el.checked; throw err }
})
$('task-items').onclick = act(e => {
  const id = e.target.closest('[data-remove]')?.dataset.remove
  if (id && confirm('Remove this task from the board?')) return post('task', { action: 'remove', text: taskText(id) })
})

function endSearch() {
  $('find').hidden = true
  $('query').value = ''
  document.querySelector('.found')?.classList.remove('found')
  matches = []
}
function match(delta = 0) {
  document.querySelector('.found')?.classList.remove('found')
  if (matches.length) {
    index = (index + matches.length + delta) % matches.length
    const el = matches[index]
    el.classList.add('found')
    el.scrollIntoView({ block: 'center' })
  }
  $('matches').textContent = matches.length ? (index + 1) + ' / ' + matches.length : $('query').value ? '0 results' : ''
}
function findMatches() {
  const query = $('query').value.trim().toLowerCase()
  matches = !query ? [] : [...$('messages').querySelectorAll('[data-id]')].filter(el => el.textContent.toLowerCase().includes(query))
  index = matches.length - 1
  match()
}
$('search').onclick = () => {
  if (!$('find').hidden) return endSearch()
  $('find').hidden = false
  $('query').placeholder = older ? 'Search loaded messages…' : 'Search this conversation…'
  $('query').focus()
  findMatches()
}
$('query').oninput = findMatches
$('prev').onclick = () => match(-1)
$('next').onclick = () => match(1)
$('end-find').onclick = endSearch
$('query').onkeydown = event => { if (event.key === 'Enter') match(event.shiftKey ? -1 : 1) }

function delivery() {
  if (!state) return
  const {chat, jobs} = state
  const {files, quote} = attachments.draft()
  const text = input.value.trim()
  const visible = chat.mode === 'both' && (text || files.length)
  $('delivery').hidden = !visible
  if (!visible) return
  const targets = recipients(text, 'human', chat.mode, chat.handles, quote?.sender)
  const skill = !targets.length && requestedSkill(text)
  const resumes = chat.paused && jobs.some(j => j.room === current && !j.running)
  let label
  if (targets.length) {
    label = targets.some(who => !agents.includes(who) && !chat.handles?.includes(who))
      ? 'Resume the paused teammate before replying'
      : 'Asking ' + targets.map(who => names[who]).join(', ')
  } else if (skill) label = 'Using /' + skill + ' · Choose an agent if both have it'
  else label = resumes ? 'Note · Resumes queued replies' : 'Note · No agent will reply'
  const hint = $('delivery-label')
  if (hint.textContent !== label) hint.textContent = hint.title = label
  $('ask-both').hidden = !!targets.length || !!skill
}
$('ask-both').onclick = () => {
  input.setRangeText('@both ', 0, 0, 'preserve')
  input.focus()
  input.setSelectionRange(input.value.length, input.value.length)
  popup.hidden = true
  resize()
}
function resize() {
  input.style.height = 'auto'
  input.style.height = input.scrollHeight + 'px'
  delivery()
}
let queryId=0, slash=false, skillMatch=''
async function complete() {
  const ticket=++queryId
  const head = input.value.slice(0, input.selectionStart)
  let skill = head.match(/^\s*(?:@([a-z][a-z0-9_-]{0,23})\s+)?[/$]([a-z0-9_:@.-]*)$/i)
  if (providerFor(state,skill?.[1] || state.chat.mode)) skill=null
  const match = state.chat.mode==='both' && head.match(/(?:^|\s)@([\w-]*)$/)
  slash=!!skill
  picked = 0
  if (skill) {
    candidates=[]
    const room=current
    skillMatch=skill[1]?.toLowerCase().replace(/^chatgpt$/,'codex') || state.chat.mode
    const agents=['both','all'].includes(skillMatch)?['claude','codex']:[skillMatch]
    const query=skill[2].toLowerCase()
    popup.hidden=false
    popup.setAttribute('aria-label','Installed skills')
    popup.innerHTML='<div class="popup-info">Reading installed skills…</div>'
    const results=await Promise.allSettled(agents.map(async agent=>{
      const {skills}=await api('skills',{room,agent})
      return skills.map(s=>({...s,agent}))
    }))
    if (ticket!==queryId || current!==room || popup.hidden) return
    const list=results.flatMap(r=>r.value||[])
    candidates=list.filter(s=>s.name.toLowerCase().includes(query)).sort((a,b)=>
      a.name.toLowerCase().indexOf(query)-b.name.toLowerCase().indexOf(query) || a.name.localeCompare(b.name))
    if (['both','all'].includes(skill[1]?.toLowerCase())) candidates=candidates.filter(s=>s.agent==='claude' && list.some(x=>x.name===s.name && x.agent==='codex')).map(s=>({...s,agent:skillMatch}))
    if(!candidates.length) {
      popup.innerHTML='<div class="popup-info">'+(results.every(r=>r.status==='rejected')?'Skills unavailable. Check the CLI connections.':'No matching skills.')+'</div>'
      return
    }
    paintPopup()
    return
  }
  popup.setAttribute('aria-label','Mentions')
  candidates = match ? ['claude','codex','both',...state.chat.handles,...(state.chat.handles.length?['all']:[])].filter(name =>
    name.startsWith(match[1].toLowerCase()) || (name === 'codex' && 'chatgpt'.startsWith(match[1].toLowerCase()))) : []
  popup.hidden = !candidates.length
  if (popup.hidden) return
  mentionIndex = head.lastIndexOf('@')
  paintPopup()
}
function paintPopup() {
  if(slash) {
    popup.innerHTML=candidates.map((skill,n)=>'<button type="button" data-skill="'+n+'" role="option" aria-selected="'+(n===picked)+'">'+
      (skill.agent==='both'?group:avatar(skill.agent,true))+'<div class="skill-copy"><b>/'+esc(skill.name)+'</b><span class="fine">'+names[skill.agent]+'</span>'+
      '<div class="ellipsis fine">'+esc(skill.description)+'</div></div></button>').join('')
  } else popup.innerHTML = candidates.map((who,n) => '<button type="button" role="option" aria-selected="' + (n === picked) +
    '" data-who="' + who + '">' + (who === 'both' ? group : avatar(who,true)) + '@' + who +
    '<span class="fine push">' + (who === 'both' ? 'Claude + Codex' : names[state.members?.find(m=>m.handle===who)?.engine || who]) + '</span></button>').join('')
  popup.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
}
function pick(item) {
  if (!slash) return choose(item,true)
  const prefix=(state.chat.mode==='both'?'@'+item.agent+' ':'')+'/'+item.name+' '
  const tail=input.value.slice(input.selectionEnd).trimStart()
  input.value=prefix+tail
  input.setSelectionRange(prefix.length,prefix.length)
  popup.hidden=true
  input.focus()
  resize()
}
$('pick-skill').onclick=()=>{
  const trigger=input.value.match(/^\s*(@[a-z][a-z0-9_-]{0,23}\s+)?(?:[/$][\w:@.-]*\s*)?/i)
  const prefix=(trigger[1]||'')+'/'
  input.value=prefix+input.value.slice(trigger[0].length)
  input.focus()
  input.setSelectionRange(prefix.length,prefix.length)
  complete()
  resize()
}
function choose(who, replace = false) {
  const start = replace ? mentionIndex : input.selectionStart
  const prefix = !replace && start && !/\s/.test(input.value[start-1]) ? ' ' : ''
  input.setRangeText(prefix + '@' + who + ' ', start, input.selectionEnd, 'end')
  popup.hidden = true
  input.focus()
  resize()
}
input.oninput = () => { resize(); complete() }
input.onclick = complete
$('mention').onclick = () => {
  if (!popup.hidden) { popup.hidden = true; return }
  const space = input.selectionStart && !/\s/.test(input.value[input.selectionStart-1]) ? ' ' : ''
  input.setRangeText(space + '@', input.selectionStart, input.selectionEnd, 'end')
  input.focus()
  complete()
  resize()
}
popup.onmousedown = e => e.preventDefault()
popup.onclick = e => {
  const who = e.target.closest('[data-who]')?.dataset.who
  if (who) choose(who, true)
  const el=e.target.closest('[data-skill]')
  if(el) pick(candidates[Number(el.dataset.skill)])
}
$('messages').onclick = act(async e => {
  if (e.target.closest('#invite-start')) return people.editor()
  if (e.target.closest('#dismiss')) return options.dismiss()
  const who = e.target.closest('[data-who]')?.dataset.who
  if (who) return choose(who)
  const el=e.target.closest('button,a')
  if(el?.dataset.file) {
    const article=el.closest('article')
    const sender=[...history,...state.messages].find(m=>m.id===Number(article?.dataset.id))?.sender
    const engine=state.members?.find(m=>m.handle===sender)?.engine || sender
    const tree=state.chat.isolated && ['claude','codex'].includes(engine) ? engine : undefined
    return browser.files.show(el.dataset.file,tree)
  }
  if(el?.dataset.stats) return state.contexts[el.dataset.stats] ? contexts.draw(el.dataset.stats) : toast('Resume this teammate in Group members to inspect its context.')
  if(el?.dataset.image) return attachments.view(el)
  if(el?.href && !e.ctrlKey && !e.metaKey && !e.shiftKey) {e.preventDefault();return browser.open(el.href)}
  if(el?.dataset.jump) {
    const id=Number(el.dataset.jump), room=current
    while(older && current===room && (history[0]?.id||state.messages[0]?.id)>id) {
      const before=history[0]?.id||state.messages[0]?.id
      await $('older').onclick()
      if((history[0]?.id||state.messages[0]?.id)===before) break
    }
    const article=$('messages').querySelector('[data-id="'+id+'"]')
    if(!article) return toast('Original message unavailable.')
    article.scrollIntoView({block:'center'})
    article.classList.add('found')
    setTimeout(()=>article.classList.remove('found'),1800)
    return
  }
  if(el?.dataset.reply || el?.dataset.copyMsg) {
    const m=[...history,...state.messages].find(m=>m.id===Number(el.dataset.reply || el.dataset.copyMsg))
    if(el.dataset.reply) return attachments.reply(m)
    await navigator.clipboard.writeText([m.text,m.code_diff,...(m.images||[]).map(i=>location.origin+'/images/'+i.id)].filter(Boolean).join('\n'))
    return toast('Message copied.')
  }
  const copy = e.target.closest('[data-copy]')
  if (copy) {
    const text = copy.closest('pre').querySelector('code').textContent
    await navigator.clipboard.writeText(text)
    copy.innerHTML = icon('check',14) + 'Copied'
    setTimeout(() => { copy.innerHTML = icon('copy',14) + 'Copy' }, 1600)
  }
})
$('approvals').onsubmit = act(async event => {
  event.preventDefault()
  const form = event.target
  const allow = event.submitter?.value === 'allow'
  const answers = allow ? new FormData(form).getAll('answer') : []
  const buttons = form.querySelectorAll('button')
  buttons.forEach(el => { el.disabled = true })
  try { await post('approval', { id: form.dataset.approval, allow, answers }) }
  finally { buttons.forEach(el => { el.disabled = false }) }
})
$('tools').onclick = () => showTools({
  getState: () => state, show: options.show, post, api, insert(prefix) {
    input.value = prefix + input.value.replace(/^@(both|claude|codex)\s+/i, '')
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
    resize()
  }
})
$('code').onclick = () => {
  const start = input.selectionStart
  const text = input.value.slice(start, input.selectionEnd)
  const first = start && input.value[start - 1] !== '\n' ? '\n' : ''
  input.setRangeText(first + '```\n' + text + '\n```\n', start, input.selectionEnd, 'end')
  if (!text) input.setSelectionRange(start + first.length + 4, start + first.length + 4)
  input.focus()
  popup.hidden = true
  resize()
}
input.onkeydown = event => {
  if (event.isComposing || event.keyCode === 229) return
  if (!popup.hidden && candidates.length && !event.shiftKey) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      picked = (picked + (event.key === 'ArrowUp' ? -1 : 1) + candidates.length) % candidates.length
      paintPopup()
      return
    }
    if (event.key === 'Tab' || event.key === 'Enter') {
      event.preventDefault()
      pick(candidates[picked])
      return
    }
  }
  if (event.key === 'Enter' && !event.shiftKey && (fine.matches || event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    $('composer').requestSubmit()
  }
}
let attempt
$('composer').onsubmit = act(async e => {
  e.preventDefault()
  const draft=attachments.draft()
  if ((!input.value.trim() && !draft.files.length) || $('send').disabled || !state) return input.focus()
  const text = input.value, room = current
  const reply=draft.quote?.id||null
  if (attempt?.room !== room || attempt.text !== text || attempt.reply!==reply || attempt.files.length!==draft.files.length ||
      attempt.files.some((file,i)=>file!==draft.files[i])) attempt = { text,room,reply,files:[...draft.files],client:crypto.randomUUID() }
  const sentAttempt=attempt
  popup.hidden = true
  $('send').disabled = true
  try {
    await api('send', sentAttempt)
    attachments.sent(room,sentAttempt)
    attempt = null
    if (current === room && input.value === text) { input.value = ''; resize(); input.focus() }
    if (drafts.get(room) === text) drafts.delete(room)
    await refresh()
    if (current === room) bottom()
  } finally { $('send').disabled = false }
})

async function boot() {
  try {
    await refresh()
    if (location.hash.length > 1) await api('select', { room: current })
    connect()
  } catch (err) {
    $('connection').hidden = false
    toast(err.message)
    setTimeout(boot, 3000)
  }
}
boot()
