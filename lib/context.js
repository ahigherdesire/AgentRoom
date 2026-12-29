import { check, labels } from './database.js'

export function memory(db, room, agent) {
  const row = db.get('SELECT * FROM memories WHERE room=? AND agent=?',room,agent)
  return row ? { ...row,used:row.used ? JSON.parse(row.used) : null }
    : { boundary:0, summary:'', delegation:1, used:null, cumulative:0, turns:0 }
}

function ensure(db,room,agent) {
  db.run('INSERT OR IGNORE INTO memories(room,agent) VALUES(?,?)',room,agent)
}

export function saveUsage(db,job,usage) {
  if (!usage?.total) return
  ensure(db,job.room,job.agent)
  db.run('UPDATE memories SET used=?,cumulative=cumulative+?,turns=turns+1 WHERE room=? AND agent=?',
    JSON.stringify({ ...usage,time:Date.now(), model:job.log.choice.actual || job.log.choice.model }),
    usage.total,job.room,job.agent)
}

export function setDelegation(db,room,agent,enabled) {
  ensure(db,room,agent)
  db.run('UPDATE memories SET delegation=? WHERE room=? AND agent=?',Number(enabled),room,agent)
}

// Both the preview and dispatcher use this exact history window. Image bytes
// are sent only for the current request and its explicit reply target.
export function historyFor(db,room,agent,ignore=0) {
  const stored = memory(db,room,agent)
  const messages = db.recent(room,21)
  const context = [], rows = []
  let left = 32000
  for (const m of messages.reverse()) {
    if (m.id <= stored.boundary || context.length === 20) break
    if (m.id === ignore || m.example || m.sender === 'system') continue
    const entry = JSON.stringify({sender:m.sender,reply:m.reply,images:m.images?.map(i=>i.name),
      text:m.text.slice(0,6000),diff:m.code_diff?.slice(0,4000)})
    if (entry.length > left) break
    left -= entry.length
    context.unshift(entry)
    rows.unshift(m)
  }
  const tasks = JSON.stringify(db.tasks(room)).slice(0,8000)
  return { stored, context, rows, tasks }
}

const estimate = text => Math.ceil([...text].length / 4)
export function report(db,room,agent,detail=false) {
  const {stored,context,rows,tasks} = historyFor(db,room,agent)
  const {boundary,compacted,cumulative,turns,used,delegation,summary} = stored
  const latest = db.get('SELECT max(id) AS id FROM messages WHERE room=?',room).id || 0
  const breakdown = {history:estimate(context.join('\n')),summary:estimate(summary),tasks:estimate(tasks==='[]'?'':tasks)}
  const data = {boundary,compacted,cumulative,turns,used,delegation,breakdown,count:rows.length,latest}
  if (detail) {
    const excerpts = rows.map(m => {
      const text = (m.text || 'Image').replace(/```[\s\S]*?```/g,'[code]').replace(/\s+/g,' ').trim()
      const files = m.code_diff?.match(/^\+\+\+ .+$/gm)?.slice(0,4).join(', ')
      return (labels[m.sender] || (m.sender==='human'?'You':'@'+m.sender)) + ' · ' + text.slice(0,190) + (text.length>190?'…':'') + (files ? ' ('+files.slice(0,130)+')':'')
    })
    data.draft = [summary,...excerpts].filter(Boolean).join('\n').slice(-4500)
    data.summary = summary
  }
  return data
}

export function compact(db,room,agent,latest,summary,restore) {
  const before = report(db,room,agent)
  check(restore || latest === before.latest,'Messages changed. Reopen context to review the new messages.',409)
  ensure(db,room,agent)
  db.run('UPDATE memories SET boundary=?,summary=?,compacted=? WHERE room=? AND agent=?',
    restore ? 0 : latest, restore ? '' : summary, restore ? null : Date.now(),room,agent)
}

const count = n => Number.isSafeInteger(n) && n>0 ? n : 0
export function tokenStats(raw, claude=false) {
  if (!raw) return
  const cached=count(raw.cachedInputTokens ?? raw.cached_input_tokens ?? raw.cache_read_input_tokens)
  const written=count(raw.cacheWriteInputTokens ?? raw.cache_creation_input_tokens)
  const input=count(raw.inputTokens ?? raw.input_tokens) + (claude ? cached + written : 0)
  const output=count(raw.outputTokens ?? raw.output_tokens)
  const reasoning=count(raw.reasoningOutputTokens ?? raw.reasoning_output_tokens)
  const total=count(raw.totalTokens) || input + output
  return { input,output,cached,written,reasoning,total }
}

export function observe(job,stats,last,window) {
  if (!stats?.total) return
  job.log.choice.usage = { ...stats,last:last?.total ? last : undefined,window:count(window) || null }
  job.log.notify()
}
