import { activity, sampleTrace } from './activity.js'
import { icon, avatar, memberColor } from './icons.js'

export const $ = id => document.getElementById(id)
export const names = new Proxy({ claude:'Claude Code',codex:'Codex CLI',both:'Group chat',human:'You',all:'All agents' },{
  get:(target,key)=>Object.hasOwn(target,key) ? target[key] : '@' + String(key).replace(/[^a-z0-9_-]/gi,'')
})
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
export const title = room => room.title || names[room.mode]
export const group = '<span class="symbol">' + icon('group', 19) + '</span>'
const fmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const labels = { checking: 'Checking…', 'signed out': 'Sign in', missing: 'Not installed', 'other provider': 'Check login', online: 'Online', busy: 'Busy', unknown: 'Unverified' }
const markup = new Map()

export function connection(s, who) {
  const status = s.jobs.some(j => (j.engine || j.agent) === who && j.running) ? 'busy' : s.agents[who].status
  return '<span class="status ' + status + '">' + esc(labels[status] || status) + '</span>'
}

export function meters(info, detail = false) {
  return [['five_hour','5-hour'], ['seven_day','Weekly']].map(([key,label]) => {
    const w = info[key]
    const reported = w.used != null
    const used = reported ? Math.round(w.used * 10) / 10 + '%' : w.tokens ? fmt.format(w.tokens) + ' tok' : '—'
    const local = w.tokens.toLocaleString() + ' room tokens in ' + w.turns + (w.turns === 1 ? ' turn' : ' turns')
    const desc = reported ? w.source + ' · ' + used + ' used · resets ' + dateTime.format(w.resets) +
      ' · checked ' + dateTime.format(w.sampled) : 'Account percentage unavailable'
    return '<div class="meter" title="' + esc(desc + ' · ' + local) + '"><span>' + label + '</span>' +
      '<progress max="100" value="' + (w.used || 0) + '" aria-label="' + label + ' usage" aria-valuetext="' +
      esc(reported ? used : 'No quota data') + '"></progress><strong>' + esc(used) + '</strong></div>' +
      (detail ? '<p class="hint">' + esc(desc) + '<br>' + esc(local) + '</p>' : '')
  }).join('')
}

export function agentList(s, detail = false) {
  return ['claude','codex'].map(who => {
    const info = s.agents[who]
    if (!detail) return '<button class="agent ' + who + '" data-account="' + who + '"><div class="agent-heading">' +
      avatar(who, true) + '<b>' + names[who] + '</b>' + connection(s, who) + '</div>' + meters(info) + '</button>'
    const command = who === 'claude' ? 'claude auth login' : 'codex login'
    const install = who === 'claude' ? '@anthropic-ai/claude-code' : '@openai/codex'
    return '<section class="detail ' + who + '"><div class="detail-title">' + avatar(who) + '<div><b>' +
      names[who] + '</b><span class="fine">' + (who === 'claude' ? '@claude' : '@codex') + '</span></div>' +
      connection(s, who) + '</div>' + meters(info, true) +
      (info.status === 'missing' ? '<p>Install with <code>npm install -g ' + install + '</code>.</p>' : '') +
      (!['online','checking'].includes(info.status) ? '<p>Run <code>' + command + '</code> in a terminal, then refresh.</p>' : '') +
      (who === 'claude' ? '<p class="hint">Claude reports percentages in supported turns. For both windows, run <code>npm run claude:usage</code> in the app folder and use that Claude session.</p>' : '') +
      '</section>'
  }).join('')
}

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const shortNames = { claude: 'Claude', codex: 'Codex', human: 'You', system: 'System' }
function chatSnippet(chat) {
  if (!chat.lastSender) return esc(chat.mode === 'both' ? 'Group chat' : 'Direct · ' + names[chat.mode])
  const who = shortNames[chat.lastSender] ?? names[chat.lastSender]
  const text = chat.lastText.replace(/\s+/g, ' ').trim()
  const snippet = text.startsWith('```') ? 'Code block' : text || (chat.hasDiff ? 'File changes' : 'Image')
  return esc(who) + ' · ' + esc(snippet)
}

export function listChats(s, filter, drafts) {
  const today = new Date().toDateString()
  const query = filter.trim().toLowerCase()
  return s.chats.filter(c => [title(c), names[c.mode], c.project, c.lastText].join(' ').toLowerCase().includes(query)).map(c => {
    const active = c.id === s.chat.id
    const draft = !active && drafts(c.id)
    const date = new Date(c.lastTime)
    const stamp = date.toDateString() === today ? time : shortDate
    const status = s.jobs.some(j => j.room === c.id && j.waiting) ? '<span class="waiting-dot" title="Needs approval">!</span>' :
      s.jobs.some(j => j.room === c.id) ? '<span class="pulse" aria-label="Pending replies"></span>' :
      c.lastTime ? '<time title="' + esc(dateTime.format(date)) + '">' + esc(stamp.format(date)) + '</time>' : ''
    const summary = draft ? '<b>Draft</b> · ' + esc(draft) : chatSnippet(c)
    return '<a class="chat-link" href="#' + c.id + '"' + (active ? ' aria-current="page"' : '') + '>' +
      (c.mode === 'both' ? group : avatar(c.mode, true)) +
      '<div class="chat-details"><div class="chat-heading"><span class="chat-name">' + esc(title(c)) + '</span>' + status +
      '</div><div class="chat-info">' + summary + '</div></div></a>'
  }).join('') || '<p class="fine">No matching chats</p>'
}

function copyBar(label) {
  return '<div class="code-head"><span>' + esc(label) + '</span><button data-copy>' + icon('copy', 14) + 'Copy</button></div>'
}

function diffCard(diff) {
  const lines = diff.replace(/\n$/, '').split('\n')
  const adds = lines.filter(l => /^\+(?!\+\+)/.test(l)).length
  const removes = lines.filter(l => /^-(?!--)/.test(l)).length
  const files = lines.filter(l => /^\+\+\+ /.test(l)).map(l => l.replace(/^\+\+\+ (b\/)?/, '').split('\t')[0])
  const file = files.length > 1 ? files.length + ' files changed' : files[0] && files[0] !== '/dev/null' ? files[0] : 'File changes'
  const body = lines.map(l => {
    const type = /^(\+\+\+|---|@@|diff --git)/.test(l) ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : ''
    return '<span class="' + type + '">' + esc(l) + '\n</span>'
  }).join('')
  const links=files.filter(name=>name && name!=='/dev/null').slice(0,40).map(name=>'<button class="file-link" data-file="'+esc(name)+'">'+icon('folder',14)+'Open '+esc(name)+'</button>').join('')
  return '<details class="diff"><summary><i class="icon-file">' + icon('diff', 18) + '</i><span class="filename">' +
    esc(file) + '</span><span class="plus">+' + adds + '</span><span class="minus">−' + removes +
    '</span><i>' + icon('right', 16) + '</i></summary>'+(links?'<div class="diff-links">'+links+'</div>':'')+'<pre>' + copyBar('Git diff') + '<code>' + body + '</code></pre></details>'
}

function fileReference(path) {
  return path.length<=1024 && !/[<>|?*\n\r]/.test(path) && !/^[a-z]{2,}:/i.test(path) &&
    /(?:^|[\\/])(?:[\w .@()+\[\]-]+\.[\w]{1,12}|README|LICENSE|Dockerfile|Makefile)(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?$/iu.test(path)
}
function fileLink(el,path) {
  const button=document.createElement('button')
  button.className='file-link'
  button.dataset.file=path
  button.title='Open '+path+' in Files'
  button.textContent=el.textContent
  el.replaceWith(button)
}

export function renderMarkdown(text) {
  const div = document.createElement('div')
  const clean = DOMPurify.sanitize(marked.parse(text, { breaks: true, gfm: true }), {
    ALLOWED_TAGS: ['a','p','br','strong','em','b','i','s','del','ul','ol','li','blockquote','pre','code','hr','h2','h3','h4','h5','h6','table','thead','tbody','tr','th','td'],
    ALLOWED_ATTR: ['class','href','title'], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false
  })
  div.innerHTML = clean
  for (const el of div.querySelectorAll('[class]')) {
    if (el.tagName !== 'CODE' || !/^language-[a-z0-9_+#.-]{1,35}$/i.test(el.className)) el.removeAttribute('class')
  }
  for (const link of div.querySelectorAll('a')) {
    let path=link.getAttribute('href')||''
    try { path=decodeURIComponent(path) } catch {}
    if (!/^https?:\/\//i.test(path)) {
      if(fileReference(path)) fileLink(link,path)
      else link.removeAttribute('href')
    }
    else { link.target = '_blank'; link.rel = 'noopener noreferrer' }
  }
  for(const el of div.querySelectorAll('code')) {
    if(el.closest('pre,a,button')) continue
    const value=el.textContent.trim()
    if(fileReference(value)) fileLink(el,value)
    else if (/^(?:localhost|127\.0\.0\.1):\d{1,5}(?:\/\S*)?$/i.test(value)) {
      const a=document.createElement('a')
      a.href='http://'+value
      a.textContent=value
      a.target='_blank'
      a.rel='noopener noreferrer'
      el.replaceWith(a)
    }
  }
  const walker = document.createTreeWalker(div, NodeFilter.SHOW_TEXT)
  const nodes = []
  while (walker.nextNode()) {
    const el = walker.currentNode
    if (el.nodeValue.includes('@') && !el.parentElement.closest('pre,code,a,button')) nodes.push(el)
  }
  for (const node of nodes) {
    const parts = node.nodeValue.split(/(?<![\w.@\\])(@[a-z][\w-]{0,23})(?![\w-])/gi)
    node.replaceWith(...parts.map((part, i) => {
      if (i % 2 === 0) return part
      const tag = document.createElement('span')
      const handle=part.toLowerCase().slice(1).replace(/^chatgpt$/,'codex')
      tag.className='tag ' + (['claude','codex','both','all'].includes(handle)?handle:'teammate '+memberColor(handle))
      tag.textContent = part
      return tag
    }))
  }
  for (const pre of div.querySelectorAll('pre')) {
    const code = pre.querySelector('code')
    const content = pre.textContent
    const language = code?.className?.slice(9).toLowerCase() || 'text'
    if (language === 'diff' || language === 'patch') {
      pre.outerHTML = diffCard(content)
      continue
    }
    let html = esc(content)
    if (language !== 'text' && content.length < 40000 && hljs.getLanguage(language)) {
      try { html = hljs.highlight(content, { language, ignoreIllegals: true }).value } catch {}
    }
    const pretty = { js: 'JavaScript', javascript: 'JavaScript', ts: 'TypeScript', typescript: 'TypeScript', py: 'Python', python: 'Python', json: 'JSON', css: 'CSS', html: 'HTML' }
    pre.innerHTML = copyBar(Object.hasOwn(pretty, language) ? pretty[language] : language) + '<code>' + html + '</code>'
  }
  return div.innerHTML
}

export function renderMessage(m) {
  const cached = markup.get(m.id)
  const stamp = JSON.stringify([m.trace,m.images,m.reply])
  if (cached?.time === m.time && cached.text === m.text && cached.diff === m.code_diff && cached.stamp === stamp) return cached.html
  const human = m.sender === 'human'
  let html
  if (m.sender === 'system') {
    html = '<div data-id="' + m.id + '" class="system">' + esc(m.text) + activity(m.trace,false,m.id) + '</div>'
  } else {
    let body
    try { body = renderMarkdown(m.text) } catch { body = esc(m.text).replaceAll('\n','<br>') }
    const quote = m.reply ? '<button class="quoted" data-jump="' + m.reply.id + '"><b>' + esc(names[m.reply.sender]) +
      '</b><span class="ellipsis">' + esc(m.reply.text) + '</span></button>' : ''
    const gallery = m.images?.length ? '<div class="gallery count-' + m.images.length + '">' +
      m.images.map(img => '<button data-image="' + esc(img.id) + '" data-name="' + esc(img.name) + '" title="View image"><img alt="' +
        esc(img.name) + '" src="/images/' + esc(img.id) + '" loading="lazy"></button>').join('') + '</div>' : ''
    const trace = m.trace || (m.example && !human ? sampleTrace(m.sender) : null)
    const model = [trace?.actual || trace?.model,trace?.effort,trace?.usage?.total && trace.usage.total.toLocaleString() + ' tokens'].filter(Boolean).join(' · ')
    const actions = '<div class="msg-actions"><button data-reply="' + m.id + '" aria-label="Reply to ' + names[m.sender] + '" title="Reply">' +
      icon('reply',16) + '</button><button data-copy-msg="' + m.id + '" aria-label="Copy message" title="Copy message">' + icon('copy',15) + '</button></div>'
    html = '<article class="message ' + (['human','claude','codex'].includes(m.sender)?m.sender:'teammate '+memberColor(m.sender)) + '" data-id="' + m.id + '">' +
      (human ? '' : avatar(m.sender)) + '<div class="bubble"><div class="byline"><div class="author">' + names[m.sender] +
      '</div><div class="stamp"><time datetime="' + new Date(m.time).toISOString() + '" title="' + esc(dateTime.format(m.time)) + '">' +
      esc(time.format(m.time)) + '</time>' + (human ? '<i title="Saved locally">' + icon('double',16) + '</i>' : '') +
      '</div>' + actions + '</div>' + quote + activity(trace,false,m.id) + gallery +
      (m.text ? '<div class="content">' + body + '</div>' : '') + (m.code_diff ? diffCard(m.code_diff) : '') +
      (model ? '<button class="model-used" data-stats="'+m.sender+'" title="Context and tokens">' + esc(model) + '</button>' : '') + '</div></article>'
  }
  if (markup.size > 180) markup.delete(markup.keys().next().value)
  markup.set(m.id, { stamp, text: m.text, time: m.time, diff: m.code_diff, html })
  return html
}

export function conversation(room, messages) {
  if (!messages.length) {
    const shared = room.mode === 'both'
    return '<div class="empty">' + avatar(room.mode) + '<h2>' + esc(room.title || (shared ? 'Start a group chat' : 'Message ' + names[room.mode])) +
      '</h2><p>' + (shared ? 'Mention an agent to get started. They can tag each other as they work.' :
        'Send a message to ' + names[room.mode] + '. No mention needed.') + '</p>' +
      (shared ? '<div class="quick">' + ['claude','codex','both',...(room.handles || [])].map(who =>
        '<button class="plain" data-who="' + who + '">@' + who + '</button>').join('') + '<button class="plain" id="invite-start">'+icon('addperson',16)+'Add teammate</button></div>' : '') + '</div>'
  }
  let prev = ''
  return messages.map(m => {
    const d = day.format(m.time)
    const label = m.example ? 'Example chat' : d === day.format(Date.now()) ? 'Today' : d
    const separator = prev !== label ? '<div class="day">' + label + (m.example && room.example ?
      '<button title="Dismiss example" id="dismiss" aria-label="Dismiss example">' + icon('close', 14) + '</button>' : '') + '</div>' : ''
    prev = label
    return separator + renderMessage(m)
  }).join('')
}
