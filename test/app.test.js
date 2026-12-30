import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { apiBase } from '../lib/providers.js'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { start } from '../server.js'
import { recipients } from '../lib/dispatch.js'
import { claudeLimits, codexLimits } from '../lib/usage.js'
import { openDatabase, root } from '../lib/database.js'

process.env.AGENTROOM_CODEX_BIN = process.env.AGENTROOM_CLAUDE_BIN = join(root, 'test', 'fixture.mjs')
delete process.env.AGENTROOM_PROJECT
delete process.env.AGENTROOM_CODEX_MODE

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'agentroom-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}
async function until(f, timeout = 16000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await f()) return
    await delay(45)
  }
  assert.fail('Timed out waiting for condition')
}
async function setup(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'agentroom-test-'))
  const project = join(directory, 'test project')
  mkdirSync(project)
  const s = await start({ directory, project, port: 0, ...options })
  const headers = { 'X-AgentRoom': '1', 'content-type': 'application/json' }
  const room = s.db.active()
  const http = (route, body, more = {}) => fetch(s.origin + '/api/' + route, {
    headers: { ...headers, ...more }, method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify({ room, ...body }) : undefined
  })
  const api = async (route, body) => {
    const res = await http(route, body)
    const result = await res.json()
    assert.ok(res.ok, JSON.stringify(result))
    return result
  }
  const send = (text, id = room, client = randomUUID()) => api('send', { room: id, text, client })
  const idle = () => until(() => !s.dispatcher.active.size)
  await s.usage.pending
  t.after(async () => {
    await s.close()
    rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
  })
  return { ...s, api, http, send, room, idle, project }
}

test('mention grammar, self suppression, quotes, code and direct chat', () => {
  assert.deepEqual(recipients('@Claude @both @codex', 'human', 'both'), ['claude','codex'])
  assert.deepEqual(recipients('@both @claude', 'claude', 'both'), ['codex'])
  assert.deepEqual(recipients('a@codex.net @claudex `@codex`\n> @both\n```\n@claude\n```', 'human', 'both'), [])
  assert.deepEqual(recipients('hello', 'human', 'codex'), ['codex'])
  assert.deepEqual(recipients('@both', 'codex', 'codex'), [])
  assert.deepEqual(recipients('Thanks!', 'human', 'both', [], 'human'), [])
  assert.deepEqual(recipients('Explain `@all`', 'human', 'both', ['tester'], 'tester'), ['tester'])
  assert.deepEqual(recipients('@claude take this', 'human', 'both', ['tester'], 'tester'), ['claude'])
  assert.deepEqual(recipients('@all', 'human', 'both', ['tester']), ['claude','codex','tester'])
})

test('each installation gets its own editable example under its data directory', t => {
  const directory = scratch(t)
  const db = openDatabase(directory)
  try {
    const project = db.room(db.active()).project
    assert.equal(basename(project), 'orbit-notes')
    assert.ok(project.startsWith(join(directory, 'example-')))
    assert.match(readFileSync(join(project, 'search.js'), 'utf8'), /export function search/)
  } finally { db.close() }
})

async function providerFixture(t, respond) {
  const calls = []
  const server=createServer(async(req,res)=>{
    const chunks=[]
    for await (const part of req) chunks.push(part)
    const body=chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null
    const request={path:req.url,auth:req.headers.authorization,body}
    calls.push(request)
    res.setHeader('content-type','application/json')
    if (req.url==='/v1/models') return res.end(JSON.stringify({data:[{id:'demo/test'}]}))
    const message=respond(request)
    res.end(JSON.stringify({choices:[{message}],usage:{prompt_tokens:23,completion_tokens:7,total_tokens:30}}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  return {calls,profile:{type:'compatible',id:'review',base:'http://127.0.0.1:'+server.address().port+'/v1',
    model:'demo/test',tools:false,key:'private-'+randomUUID()}}
}

test('DeepSeek host is pinned and remote APIs require HTTPS without URL credentials', ()=>{
  assert.equal(apiBase('deepseek','https://wrong.example'),'https://api.deepseek.com')
  assert.equal(apiBase('compatible','https://example.org/v1/chat/completions/'),'https://example.org/v1')
  for(const url of ['http://example.com','https://name:pass@example.org','https://example.org/?key=bad','file:///dev/null'])
    assert.throws(()=>apiBase('compatible',url))
})

test('DeepSeek request uses the selected model and keeps tool reasoning out of history',async t=>{
  const s=await setup(t)
  const savedFetch=globalThis.fetch
  const requests=[]
  const secret='test-'+randomUUID()
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(!String(url).startsWith('https://')) return savedFetch(url,options)
    const body=JSON.parse(options.body)
    requests.push({url,auth:options.headers.Authorization,body})
    return Response.json({choices:[{message:requests.length===1 ? {
      reasoning_content:'private-fixture',tool_calls:[{id:'t1',type:'function',function:{name:'update_task',arguments:JSON.stringify({action:'add',text:'Review changes'})}}]
    }:{content:'Completed the task.',reasoning_content:'private-fixture'}}],usage:{prompt_tokens:10,completion_tokens:12}})
  })
  await s.api('provider-save',{type:'deepseek',id:'deepseek',model:'deepseek-flash',tools:true,key:secret})
  const {room}=await s.api('create',{mode:'deepseek',title:'',project:s.project})
  await s.api('choice',{room,agent:'deepseek',model:'deepseek-v4-pro',effort:'high'})
  await s.send('Add a task',room)
  await s.idle()
  assert.equal(requests.length,2)
  assert.equal(requests[0].url,'https://api.deepseek.com/chat/completions')
  assert.equal(requests[0].auth,'Bearer '+secret)
  assert.equal(requests[0].body.model,'deepseek-v4-pro')
  assert.equal(requests[0].body.reasoning_effort,'high')
  assert.equal(requests[1].body.messages.at(-2).reasoning_content,'private-fixture')
  const state=await s.api('state?room='+room)
  assert.equal(state.tasks[0].text,'Review changes')
  assert.equal(state.messages.at(-1).text,'Completed the task.')
  assert.ok(!JSON.stringify(state).includes('private-fixture'))
  assert.ok(!JSON.stringify(state).includes(secret))
})

test('compatible provider handles direct chats, groups, usage, per-chat models and key removal',async t=>{
  const s=await setup(t)
  const {calls,profile}=await providerFixture(t,()=>({content:'Verified.',reasoning_content:'hidden-test-data'}))
  assert.equal((await s.http('provider-save',{...profile,id:'claude'})).status,400)
  assert.deepEqual((await s.api('provider-models',profile)).models,['demo/test'])
  await s.api('provider-save',profile)
  const {room}=await s.api('create',{mode:'review',title:'Direct',project:s.project})
  await s.api('choice',{room,agent:'review',model:'alternative',effort:'high'})
  await s.send('read this',room)
  await s.idle()
  const state=await s.api('state?room='+room)
  assert.equal(calls[1].path,'/v1/chat/completions')
  assert.equal(calls[1].auth,'Bearer '+profile.key)
  assert.equal(calls[1].body.model,'alternative')
  assert.equal(calls[1].body.reasoning_effort,'high')
  assert.equal(calls[1].body.tools,undefined)
  assert.equal(state.messages.at(-1).text,'Verified.')
  assert.equal(state.contexts.review.cumulative,30)
  assert.ok(!JSON.stringify(state).includes(profile.key))
  assert.ok(!JSON.stringify(state).includes('hidden-test-data'))
  assert.ok(!JSON.stringify(s.db.all('SELECT * FROM providers')).includes(profile.key))
  assert.equal((await s.http('provider-models',{...profile,key:'',base:profile.base+'/wrong'})).status,409)
  const group=await s.api('create',{mode:'both',title:'Group',project:s.project,providers:['review']})
  await s.send('note',group.room)
  assert.equal(calls.length,2)
  await s.send('@review please check',group.room)
  await s.idle()
  assert.equal(calls[2].body.model,profile.model)
  assert.match(calls[2].body.messages.at(-1).content,/note/)
  await s.api('provider-remove',{id:'review'})
  assert.equal((await s.http('send',{room,text:'stop',client:randomUUID()})).status,409)
  assert.equal(calls.length,3)
})

test('API file tools wait for approval, decline reads and write only within the chosen folder',async t=>{
  const s=await setup(t)
  const call=(name,args)=>({id:randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}})
  const {calls,profile}=await providerFixture(t,({body})=>body.messages.length===2 ? {tool_calls:[
    call('read_file',{path:'private.txt'}),call('write_file',{path:'../escape.txt',text:'bad'}),
    call('write_file',{path:'approved.txt',text:'approved'}),call('update_task',{action:'add',text:'Verify file'})
  ]} : {content:'Done.'})
  writeFileSync(join(s.project,'private.txt'),'test-do-not-send')
  await s.api('provider-save',{...profile,tools:true,key:''})
  const {room}=await s.api('create',{mode:'review',title:'Tools',project:s.project})
  await s.send('test tools',room)
  for(const [expected,allow] of [['Send private',false],['Write approved',true]]) {
    await until(()=>s.dispatcher.approvals.size>0)
    const card=[...s.dispatcher.approvals.values()][0].view
    assert.ok(card.title.startsWith(expected),card.title)
    await s.api('approval',{room,id:card.id,allow})
  }
  await s.idle()
  assert.equal(calls.length,2)
  assert.ok(!JSON.stringify(calls[1].body).includes('test-do-not-send'))
  assert.equal(readFileSync(join(s.project,'approved.txt'),'utf8'),'approved')
  assert.throws(()=>readFileSync(join(s.project,'../escape.txt')))
  assert.equal(s.db.tasks(room)[0].text,'Verify file')
  assert.equal((await s.api('state?room='+room)).contexts.review.cumulative,60)
})

test('Windows protects an opt-in saved key and reuses it only for the saved profile',{skip:process.platform!=='win32'},async t=>{
  const s=await setup(t)
  const {profile,calls}=await providerFixture(t,()=>({content:'ok'}))
  await s.api('provider-save',{...profile,remember:true})
  const entry=s.db.get('SELECT * FROM providers WHERE id=?',profile.id)
  const path=join(s.db.directory,'credentials','provider-'+entry.secret+'.dpapi')
  assert.ok(!readFileSync(path).includes(profile.key))
  await s.api('provider-models',{...profile,key:''})
  assert.equal(calls[0].auth,'Bearer '+profile.key)
  await s.api('provider-remove',{id:profile.id})
  assert.throws(()=>readFileSync(path))
})
test('sidebar only includes a short preview of the latest message in each room', async t => {
  const s = await setup(t)
  const other = await s.api('create', { mode:'both', title:'Other', project:'' })
  await s.send('Earlier message')
  await s.send('x'.repeat(156))
  const state = await s.api('state?room=' + other.room)
  const preview = state.chats.find(c => c.id === s.room)
  assert.equal(preview.lastText, 'x'.repeat(140))
  assert.equal(preview.lastSender, 'human')
  assert.ok(preview.lastTime > 0)
  assert.equal(state.chats.find(c => c.id === other.room).lastText, null)
  assert.deepEqual(state.messages, [])
})

test('desktop UI and socket require a session cookie, while scoped MCP still works', async t => {
  const desktopKey = randomUUID()
  const s = await setup(t, { desktopKey })
  const cookie = 'AgentRoom' + new URL(s.origin).port + '=' + desktopKey
  assert.equal((await fetch(s.origin)).status, 403)
  assert.equal((await s.http('state')).status, 403)
  assert.equal((await s.http('state', null, { cookie: cookie + 'extra' })).status, 403)
  assert.equal((await s.http('state', null, { cookie })).status, 200)
  const url = s.origin.replace('http', 'ws') + '/live'
  const rejected = new WebSocket(url, {origin:s.origin})
  await once(rejected, 'error')
  const socket = new WebSocket(url, {origin:s.origin, headers:{cookie}})
  await once(socket,'message')
  socket.close()
  const res = await s.http('send', { text:'@codex check-mcp',client:randomUUID() }, { cookie })
  assert.ok(res.ok)
  await s.idle()
  assert.ok(s.db.tasks(s.room).some(task => task.done))
})

test('a second server cannot start crash recovery on an active database', async t => {
  const s = await setup(t)
  await assert.rejects(start({directory:s.db.directory, port:0}), /already using/)
  await s.send('The first copy is still running')
  assert.equal((await s.api('state')).messages.length,1)
})

test('a handoff to a queued teammate costs one turn and carries the handoff forward', async t => {
  const seen = []
  const s = await setup(t, { runner: async ({job,prompt}) => {
    seen.push([job.agent,prompt])
    return {text:job.agent === 'claude' ? '@codex verify the change' : 'verified'}
  } })
  await s.send('@both review')
  await s.idle()
  assert.deepEqual(seen.map(([agent])=>agent), ['claude','codex'])
  assert.match(seen[1][1],/@codex verify the change/)
})

test('loopback, host/origin, API headers, WebSocket updates and duplicate sends', async t => {
  const s = await setup(t)
  assert.equal((await fetch(s.origin + '/api/state')).status, 403)
  assert.equal((await s.http('state', null, { origin: 'https://example.org' })).status, 403)
  assert.equal((await s.http('state', null, { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await fetch(s.origin + '/.agentroom/room.sqlite')).status, 404)
  assert.equal((await s.http('limit', { value: 40 })).status, 400)
  const socket = new WebSocket(s.origin.replace('http','ws') + '/live', { origin: s.origin })
  await once(socket, 'message')
  const next = once(socket, 'message')
  const client = randomUUID()
  await s.send('a note', s.room, client)
  assert.equal((await next)[0].toString(), 'changed')
  socket.close()
  await s.send('a note', s.room, client)
  assert.equal((await s.api('state')).messages.length, 1)
})

test('each direct chat replies by default, uses its own cwd and records actual token events', async t => {
  const s = await setup(t)
  for (const agent of ['claude','codex']) {
    const { room } = await s.api('create', { mode: agent, title: '', project: '' })
    await s.send('plain text', room)
    await s.idle()
    const data = await s.api('state?room=' + room)
    assert.equal(data.chat.title, 'plain text')
    assert.equal(data.messages.length, 2)
    assert.equal(data.messages.at(-1).text, 'Handled by ' + agent + ' in ' + room)
    assert.equal(data.agents[agent].five_hour.tokens, agent === 'claude' ? 150 : 234)
    assert.equal(data.agents[agent].seven_day.turns, 1)
    assert.equal(Math.round(data.agents[agent].five_hour.used), agent === 'claude' ? 29 : 41)
    const list = await s.api('skills', { room, agent })
    assert.equal(list.skills[0].name, 'test-skill')
  }
  assert.equal(s.db.recent(s.room).length, 0)
})

test('real HTTP MCP tool roundtrip, task update, sender binding and no duplicate final reply', async t => {
  const s = await setup(t)
  await s.send('@both check-mcp')
  await s.idle()
  const { messages, tasks, chat } = await s.api('state')
  assert.deepEqual(messages.map(m => m.sender), ['human','claude','codex'], JSON.stringify(messages))
  assert.ok(messages[1].code_diff.includes('+new'))
  assert.equal(tasks[0].done, 1)
  assert.equal(chat.consecutive_agent_turns, 2)
  const { url } = await s.api('terminal', { agent: 'claude' })
  await s.api('unlink', {})
  assert.equal((await fetch(url, { method: 'POST' })).status, 403)
})

test('four-turn cap, persisted handoff, Continue grant, human reset and stop', async t => {
  const s = await setup(t)
  await s.send('@claude loop')
  await s.idle()
  const a = await s.api('state')
  assert.equal(a.chat.consecutive_agent_turns, 4)
  assert.equal(a.chat.paused, true)
  assert.equal(a.jobs.length, 1)
  await s.api('continue', {})
  await s.idle()
  const b = await s.api('state')
  assert.equal(b.chat.consecutive_agent_turns, 8)
  assert.equal(b.chat.paused, true)
  await s.send('@codex wait-forever')
  assert.equal(s.db.room(s.room).consecutive_agent_turns, 1)
  await delay(500)
  await s.api('stop', {})
  assert.equal(s.dispatcher.active.size, 0)
  assert.equal(s.db.room(s.room).consecutive_agent_turns, 1)
  await s.send('done')
  assert.equal(s.db.room(s.room).consecutive_agent_turns, 0)
  assert.equal((await s.api('state')).jobs.length, 0)
})

test('interactive approvals are chat-bound, single use, decline works, stop revokes outstanding requests', async t => {
  const s = await setup(t)
  const { room: other } = await s.api('create', { mode: 'both', title: 'other', project: '' })
  for (const agent of ['claude','codex','claude']) {
    await s.send('@' + agent + ' permission')
    await until(() => s.dispatcher.approvals.size)
    const { approvals } = await s.api('state?room=' + s.room)
    const id = approvals[0].id
    assert.equal((await s.http('approval', { room: other, id, allow: true })).status, 409)
    if (s.db.recent(s.room).length > 4) {
      await s.api('stop', {})
      assert.equal(s.dispatcher.approvals.size, 0)
    } else {
      await s.api('approval', { id, allow: agent === 'claude' })
      await s.idle()
      assert.equal(s.db.recent(s.room).at(-1).text, agent === 'claude' ? 'Edit allow' : 'Command decline')
    }
    assert.equal((await s.http('approval', { id, allow: true })).status, 409)
  }
})

test('shared checkout serializes, worktrees run in parallel and survive reuse, toggle back never merges', async t => {
  let live = 0, peak = 0
  const paths = []
  const s = await setup(t, { runner: async ({cwd}) => {
    peak = Math.max(peak, ++live)
    paths.push(cwd)
    await delay(160)
    live--
    return { text: 'done' }
  } })
  const git = (...args) => execFileSync('git', args, { cwd: s.project, windowsHide: true, encoding: 'utf8' }).trim()
  git('init','-q','-b','main')
  writeFileSync(join(s.project,'source.txt'),'original')
  git('add','source.txt')
  git('-c','user.name=Test','-c','user.email=test@example.org','-c','commit.gpgSign=false','commit','-qm','initial')
  assert.equal((await s.api('branch?room=' + s.room)).branch, 'main')
  await s.send('@both check')
  await s.idle()
  assert.equal(peak, 1)
  assert.deepEqual(paths, [s.project,s.project])
  await s.api('worktrees', {})
  await s.api('worktrees', {})
  await s.send('@both work separately')
  await s.idle()
  assert.equal(peak, 2)
  assert.deepEqual(paths.slice(2).map(p => basename(p)).sort(), ['claude','codex'])
  await s.api('shared', {})
  assert.equal((await s.api('state')).chat.isolated, false)
  assert.equal(git('branch','--show-current'), 'main')
  assert.match(git('worktree','list'), /agentroom\/codex/)
})

test('SQLite restart and window matching preserve real percentages and reject expired data', t => {
  const directory = scratch(t)
  let db = openDatabase(directory, directory)
  const now = Math.floor(Date.now() / 1000)
  claudeLimits(db, { rate_limits: {
    five_hour: { used_percentage: 45, resets_at: now - 1 },
    seven_day: { used_percentage: 72, resets_at: now + 8400 }
  } })
  codexLimits(db, { rateLimits: {
    primary: { windowDurationMins: 15, usedPercent: 90, resetsAt: now + 60 },
    secondary: { windowDurationMins: 300, usedPercent: 0, resetsAt: now + 150 }
  } })
  db.task(db.active(), 'add', 'persisted')
  db.message(db.active(), 'human', 'test')
  db.close()
  db = openDatabase(directory, directory)
  assert.deepEqual(db.all('SELECT used FROM limits ORDER BY used').map(r => r.used), [0,72])
  assert.equal(db.tasks(db.active())[0].text, 'persisted')
  assert.equal(db.recent(db.active())[0].text, 'test')
  db.close()
})

test('explicit codex exec mode remains available', async t => {
  process.env.AGENTROOM_CODEX_MODE = 'exec'
  t.after(() => { delete process.env.AGENTROOM_CODEX_MODE })
  const s = await setup(t)
  await s.send('@codex batch')
  await s.idle()
  assert.equal(s.db.recent(s.room).at(-1).text, 'Batch @codex batch')
})

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL9WQAAAABJRU5ErkJggg=='
const photo = {name:'proof.png',data:'data:image/png;base64,'+png}

test('model lists, effort validation, native skills, images, public activity, subagents and token breakdowns',async t=>{
  const s=await setup(t)
  for (const agent of ['claude','codex']) {
    const {models}=await s.api('models',{agent})
    const model='test-'+agent
    assert.equal(models[0].value,model)
    assert.equal((await s.http('choice',{agent,model,effort:'invalid'})).status,400)
    await s.api('choice',{agent,model,effort:'high'})
    await s.api('send',{client:randomUUID(),text:'@'+agent+' /test-skill activity',files:[photo]})
    await s.idle()
    const data=await s.api('state')
    const msg=data.messages.at(-1)
    assert.equal(msg.sender,agent,msg.text)
    assert.equal(msg.text,'Activity recorded with image')
    assert.equal(msg.trace.effort,'high')
    assert.ok(msg.trace.events.some(e=>e.kind==='child' && e.status==='done'))
    assert.ok(msg.trace.events.some(e=>e.kind==='search'))
    assert.ok(msg.trace.events.some(e=>e.kind==='skill'))
    assert.ok(!JSON.stringify(data).includes('do not display'))
    const c=data.contexts[agent]
    assert.equal(c.cumulative,agent==='claude'?150:234)
    assert.equal(c.used.window,agent==='claude'?200000:120000)
    assert.equal(c.used.last.total,agent==='claude'?150:134)
    assert.equal(c.used.cached,agent==='claude'?30:70)
    assert.equal(c.used.input,agent==='claude'?130:200)
    assert.equal(c.turns,1)
  }
})

test('image trip through MCP, reply routing, image-only notes and rejection of foreign quotes',async t=>{
  const s=await setup(t)
  writeFileSync(join(s.project,'proof.png'),Buffer.from(png,'base64'))
  await s.send('@codex check-mcp image-mcp')
  await s.idle()
  const msg=(await s.api('state')).messages.at(-1)
  assert.equal(msg.sender,'codex',msg.text)
  const id=msg.images[0].id
  const image=await fetch(s.origin+'/images/'+id)
  assert.equal(image.headers.get('content-type'),'image/png')
  assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'),png)
  await s.api('send',{reply:msg.id,text:'activity',client:randomUUID()})
  await s.idle()
  const data=await s.api('state')
  assert.equal(data.messages.at(-2).reply.id,msg.id)
  assert.equal(data.messages.at(-1).sender,'codex')
  assert.equal(data.messages.at(-1).text,'Activity recorded with image')
  await s.api('send',{text:'',files:[photo],client:randomUUID()})
  assert.equal((await s.api('state')).messages.at(-1).images.length,1)
  const {room}=await s.api('create',{title:'Other',project:'',mode:'both'})
  assert.equal((await s.http('send',{room,reply:msg.id,text:'activity',client:randomUUID()})).status,400)
  assert.equal((await s.http('send',{text:'bad',client:randomUUID(),files:[{...photo,data:'data:image/png;base64,SGVsbG8='}]})).status,400)
})

test('compact and restore context separately, preserve transcript and reject stale summaries',async t=>{
  const s=await setup(t)
  const agent='codex'
  await s.send('Old message content')
  const info=await s.api('context',{agent})
  assert.ok(info.draft.includes('Old message content'))
  const params={agent,latest:info.latest,summary:'Keep the decision'}
  await s.api('compact',params)
  await s.api('delegation',{agent,enabled:false})
  const data=await s.api('state')
  assert.equal(data.contexts.codex.delegation,0)
  assert.equal(data.contexts.codex.count,0)
  assert.equal(data.contexts.claude.count,1)
  assert.equal(data.messages.length,1)
  await s.send('@codex verify-context')
  await s.idle()
  assert.equal((await s.api('state')).messages.at(-1).text,'Compacted')
  assert.equal((await s.http('compact',params)).status,409)
  await s.api('compact',{...params,restore:true})
  await s.send('@codex verify-context')
  await s.idle()
  assert.equal((await s.api('state')).messages.at(-1).text,'Full history')
})

test('project MCP tools can be inspected, toggled, removed and restricted by project',async t=>{
  const s=await setup(t)
  const {url}=await s.api('terminal',{agent:'codex'})
  const config={name:'team',type:'http',url,target:'codex'}
  assert.equal((await s.http('connector/save',{config,enabled:true,trusted:false})).status,400)
  const {id}=await s.api('connector/save',{config,enabled:true,trusted:true})
  assert.equal((await s.api('state')).connectors[0].inspected.tools.length,3)
  await s.api('connector/action',{action:'disable',id})
  assert.equal((await s.api('state')).connectors[0].enabled,false)
  await s.api('connector/action',{action:'enable',id})
  const {room}=await s.api('create',{mode:'both',title:'Private',project:''})
  assert.equal((await s.api('state')).connectors.length,0)
  assert.equal((await s.http('connector/action',{room,id,action:'remove'})).status,404)
  await s.api('connector/action',{id,action:'remove'})
  assert.equal(s.db.connectors(s.project).length,0)
})

test('standalone Codex keeps sandbox policies without inherited desktop runtime bindings',async()=>{
  const {cliEnv}=await import('../lib/process.js')
  const before=process.env.CODEX_WINDOWS_REGISTERED_CORE
  try{
    process.env.CODEX_WINDOWS_REGISTERED_CORE='host'
    const env=cliEnv()
    assert.equal(env.CODEX_WINDOWS_REGISTERED_CORE,undefined)
    assert.equal(env.CODEX_PERMISSION_PROFILE,process.env.CODEX_PERMISSION_PROFILE)
    assert.equal(env.CODEX_SANDBOX_NETWORK_DISABLED,process.env.CODEX_SANDBOX_NETWORK_DISABLED)
  } finally {
    if(before===undefined) delete process.env.CODEX_WINDOWS_REGISTERED_CORE
    else process.env.CODEX_WINDOWS_REGISTERED_CORE=before
  }
})

test('named members can ping peers, use their own CLI and tools, and share one limit',async t=>{
  const s=await setup(t)
  const reviewer={handle:'reviewer',engine:'codex',role:'Review changes'}
  await s.api('member',reviewer)
  await s.api('member',{handle:'tester',engine:'claude',role:'Run the tests'})
  assert.equal((await s.http('member',reviewer)).status,409)
  assert.equal((await s.http('member',{...reviewer,handle:'both'})).status,400)
  const active=(await s.api('state')).members.map(m=>m.handle)
  assert.deepEqual(recipients('@all','reviewer','both',active),['claude','codex','tester'])
  assert.deepEqual(recipients('@both','human','both',active),['claude','codex'])
  assert.deepEqual(recipients('@tester @tester @unknown','human','both',active),['tester'])
  await s.api('choice',{agent:'reviewer',model:'test-codex',effort:'low'})
  await s.send('@reviewer team-handoff')
  await s.idle()
  const data=await s.api('state')
  assert.deepEqual(data.messages.map(m=>m.sender),['human','reviewer','tester','codex'])
  assert.equal(data.chat.consecutive_agent_turns,3)
  assert.equal(data.contexts.reviewer.used.total,234)
  assert.equal(data.contexts.tester.used.total,150)
  assert.equal(data.settings.codex.model,'')
  assert.equal(data.settings.reviewer.model,'test-codex')
  await s.api('send',{reply:data.messages[1].id,client:randomUUID(),text:'check-mcp'})
  await s.idle()
  assert.equal((await s.api('state')).messages.at(-1).sender,'reviewer')
  await s.api('member',{...reviewer,active:false,edit:true})
  assert.ok(!(await s.api('state')).contexts.reviewer)
  await s.api('member',{...reviewer,active:true,edit:true})
  assert.equal((await s.api('state')).contexts.reviewer.turns,2)
  await s.api('limit',{value:2})
  await s.send('@all hello')
  await until(()=>s.dispatcher.active.size===0)
  assert.equal((await s.api('state')).jobs.length,2)
  await s.api('stop',{})
})

test('new-project creation is scoped to the parent and never overwrites an existing folder',async t=>{
  const s=await setup(t)
  const form={project:s.project,mode:'both',title:'Team',newFolder:'New project'}
  await s.api('create',form)
  const data=await s.api('state')
  assert.equal(data.chat.project,join(s.project,form.newFolder))
  assert.equal((await s.http('create',form)).status,400)
  for(const newFolder of ['..','../escaped','nested/x','a\\b','C:','NUL']) {
    assert.equal((await s.http('create',{...form,newFolder})).status,400)
  }
})

test('stdio discovery lists tools and passes native config only to the chosen engine',async t=>{
  const s=await setup(t)
  const {cliArgs}=await import('../lib/runner.js')
  const config={name:'local_tools',type:'stdio',target:'claude',command:'node',args:[join(root,'test','tool-server.mjs')]}
  await s.api('connector/save',{config,enabled:true,trusted:true})
  const {connectors}=await s.api('state')
  assert.equal(connectors[0].inspected.tools[0].name,'status')
  const args=engine=>cliArgs(engine,s.origin,false,'default',{},connectors)
  assert.equal(args('codex').some(a=>a.includes('local_tools')),false)
  const claude=args('claude')
  const native=JSON.parse(claude[claude.indexOf('--mcp-config')+1])
  assert.deepEqual(native.mcpServers.local_tools.args,config.args)
  assert.equal(native.mcpServers.local_tools.command,process.execPath)
})

test('project file viewer scopes listings, code, images and web assets to the selected checkout',async t=>{
  const s=await setup(t)
  const {siteResource}=await import('../lib/files.js')
  const render=path=>'files?room='+s.room+'&path='+encodeURIComponent(path)
  const dir=join(s.project,'src')
  mkdirSync(dir)
  writeFileSync(join(dir,'sample file.js'),'export const x = 2')
  writeFileSync(join(s.project,'proof.png'),Buffer.from(png,'base64'))
  writeFileSync(join(s.project,'index.html'),'<h1>Sample</h1>')
  writeFileSync(join(s.project,'bad.bin'),Buffer.from([0,1,2]))
  writeFileSync(join(s.project,'huge.txt'),Buffer.alloc(2*1024*1024+1))
  writeFileSync(join(s.project,'.env.production'),'ignore')
  const other=join(s.project,'..','other')
  mkdirSync(other)
  writeFileSync(join(other,'private.html'),'unrelated')
  symlinkSync(other,join(s.project,'outside'),process.platform==='win32'?'junction':'dir')
  const list=await s.api(render(''))
  assert.equal(list.entries[0].name,'src')
  assert.ok(!list.entries.some(e=>e.name==='outside'||e.name.startsWith('.env')))
  const file=await s.api(render('src/sample file.js'))
  assert.equal(file.kind,'text')
  assert.equal(file.text,'export const x = 2')
  assert.equal((await s.api(render(join(dir,'sample file.js')))).path,'src/sample file.js')
  assert.equal((await s.api(render('proof.png'))).data,photo.data)
  assert.equal((await s.http(render('bad.bin'))).status,415)
  assert.equal((await s.http(render('huge.txt'))).status,413)
  for(const p of ['../other/private.html','..\\other\\private.html',join(other,'private.html'),'.env.production','outside/private.html','index.html:meta']) {
    assert.equal((await s.http(render(p))).status,403,p)
    await assert.rejects(()=>siteResource(s.project,p))
  }
  assert.equal((await s.http(render('')+'&tree=codex')).status,404)
  assert.equal((await siteResource(s.project,'')).body.toString(),'<h1>Sample</h1>')
  assert.equal((await siteResource(s.project,'src/sample file.js')).contentType,'text/javascript; charset=utf-8')
  await assert.rejects(()=>siteResource(s.project,'bad.bin'))
})
