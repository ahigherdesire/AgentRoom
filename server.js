import { execFile } from 'node:child_process'
import express from 'express'
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import { z } from 'zod'
import { basename, join } from 'node:path'
import { readdir, stat } from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { root, dataRoot, openDatabase, check, folder, labels } from './lib/database.js'
import { Dispatcher, atLimit, key } from './lib/dispatch.js'
import { Usage } from './lib/usage.js'
import { workDir } from './lib/worktrees.js'
import { readSkills, catalog, validateChoice } from './lib/skills.js'
import { uploads } from './lib/images.js'
import { connectorRoutes } from './lib/connectors.js'
import { mountFiles } from './lib/files.js'
import { browserServer } from './lib/browser.js'
import { report,compact,setDelegation } from './lib/context.js'
import { command,errorLine } from './lib/process.js'
import { mountMCP } from './mcp-server.js'
import { providerId, providerRoutes, profiles, requireProvider, modelId } from './lib/providers.js'

const idSchema = z.string().uuid()
const handle=z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_-]{0,23}$/,'Use 1–24 letters, numbers, dashes or underscores, starting with a letter.')
const name = z.string().trim().max(80)
const mode = z.union([z.enum(['both','claude','codex']),providerId])
const portNumber = value => z.coerce.number().int().min(0).max(65535).parse(value)

export async function start(options = {}) {
  const app = express()
  app.disable('x-powered-by')
  const http = createServer(app)
  const ws = new WebSocketServer({ noServer: true, maxPayload: 2048 })
  const port = portNumber(options.port ?? process.env.PORT ?? 3456)
  await new Promise((resolve, reject) => {
    http.once('error', reject)
    http.listen(port, '127.0.0.1', resolve)
  })
  const actual = http.address().port
  const origin = 'http://127.0.0.1:' + actual
  const hosts = new Set(['localhost:' + actual, '127.0.0.1:' + actual])
  // Desktop sessions use an ephemeral port and a private, session-only cookie.
  // The CLI authenticates independently with a scoped MCP capability.
  const authorized = req => !options.desktopKey ||
    (req.method === 'POST' && /^\/mcp\/[a-f0-9]{64}(?:\/(?:claude|codex))?$/.test(req.url)) ||
    (req.headers.cookie || '').split(/;\s*/).includes('AgentRoom' + actual + '=' + options.desktopKey)
  const allowed = req => hosts.has(req.headers.host) &&
    authorized(req) &&
    (!req.headers.origin || req.headers.origin === 'http://' + req.headers.host) &&
    !['cross-site','same-site'].includes(req.headers['sec-fetch-site'])
  const storeDir = options.directory ?? dataRoot
  // Keep a separate OS-backed lock. Opening another copy must never cancel
  // running jobs in the first one during crash recovery.
  let lock, db
  try {
    mkdirSync(storeDir, { recursive:true, mode:0o700 })
    lock = new DatabaseSync(join(storeDir, 'instance.sqlite'))
    lock.exec('BEGIN EXCLUSIVE')
    db = openDatabase(storeDir, options.project)
  } catch (error) {
    lock?.close()
    http.close()
    if (error.errcode === 5) throw new Error('AgentRoom is already using this data folder. Close the other window or server first.')
    throw error
  }
  const preview = browserServer(actual,db)
  const notify = () => {
    for (const client of ws.clients) {
      if (client.readyState === 1 && client.bufferedAmount < 65536) client.send('changed')
    }
  }
  const usage = options.usage || new Usage(db, notify)
  const dispatcher = new Dispatcher(db, usage, notify, origin, options.runner, options.timeout)
  app.use((req, res, next) => {
    if (!allowed(req)) return res.sendStatus(403)
    res.set({
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; connect-src 'self' ws://127.0.0.1:" + actual + ' ws://localhost:' + actual,
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
      'Cache-Control': 'no-store'
    })
    next()
  })
  app.use('/api/send',express.json({ limit:'24mb' }))
  app.use(express.json({ limit: '1mb' }))
  app.use('/api', (req, res, next) => {
    if (req.get('X-AgentRoom') !== '1' || (req.method === 'POST' && !req.is('json'))) return res.sendStatus(403)
    next()
  })
  const publicDeps = {
    'marked.js': 'marked/lib/marked.umd.js', 'purify.js': 'dompurify/dist/purify.min.js',
    'highlight.js': '@highlightjs/cdn-assets/highlight.min.js',
    'geist.woff2':'@fontsource-variable/geist/files/geist-latin-wght-normal.woff2',
    'mono.woff2':'@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2',
    'claude.svg':'@lobehub/icons-static-svg/icons/claude.svg',
    'openai.svg':'@lobehub/icons-static-svg/icons/openai.svg',
    'deepseek.svg':'@lobehub/icons-static-svg/icons/deepseek-color.svg'
  }
  for (const [file, path] of Object.entries(publicDeps)) {
    app.get('/vendor/' + file, (req, res) => res.sendFile(join(root, 'node_modules', path)))
  }
  app.get('/images/:id',(req,res) => {
    const img = db.get('SELECT mime,bytes FROM images WHERE id=?',idSchema.parse(req.params.id))
    check(img,'Image unavailable.',404)
    res.type(img.mime).send(Buffer.from(img.bytes))
  })
  app.use(express.static(join(root, 'public'), { index: 'index.html', dotfiles: 'deny' }))
  mountMCP(app, db, dispatcher, notify)
  mountFiles(app,db)
  http.on('upgrade', (req, socket, head) => {
    if (!allowed(req) || !req.headers.origin) return socket.destroy()
    if (req.url === '/preview') return preview.handleUpgrade(req,socket,head,client=>preview.emit('connection',client))
    if (req.url !== '/live') return socket.destroy()
    ws.handleUpgrade(req, socket, head, client => {
      client.alive = true
      client.on('error', () => client.terminate())
      client.on('pong', () => { client.alive = true })
      client.send('changed')
    })
  })

  function state(requested) {
    const chats = db.all(`SELECT r.id,r.title,r.mode,r.project,r.updated,r.example,
      m.sender AS lastSender, m.time AS lastTime, substr(m.text,1,140) AS lastText,
      m.code_diff IS NOT NULL AS hasDiff
      FROM rooms r LEFT JOIN messages m ON m.id = (
        SELECT id FROM messages WHERE room = r.id ORDER BY id DESC LIMIT 1
      ) ORDER BY r.updated DESC,r.rowid DESC`)
    const id = chats.find(c => c.id === requested)?.id ?? db.active()
    const { manual_key, manual_codex_key, ...chat } = db.room(id)
    const jobs = db.all('SELECT room,agent,running FROM jobs ORDER BY id')
    const participants=db.participants(id)
    const approvals = [...dispatcher.approvals.values()].map(a => a.view)
    for (const job of jobs) {
      const turn = job.running && [...dispatcher.active.values()].find(t => t.agent === job.agent && t.room === job.room)
      job.engine=db.engine(job.room,job.agent)
      job.activity = turn?.activity || ''
      if (job.room === id && job.running && !turn?.posted) job.trace = turn?.log.snapshot()
      job.waiting = !!job.running && approvals.some(a => a.room === job.room && a.agent === job.agent)
    }
    const recent = db.recent(id, 51)
    return {
      chats, chat: { ...chat, name: basename(chat.project) || chat.project,
        private: chat.project === join(db.directory, 'chats', id), isolated: db.isolated(chat.project), paused: atLimit(chat), linked: !!(manual_key || manual_codex_key) },
      jobs, approvals: approvals.filter(a => a.room === id), tasks: db.tasks(id), messages: recent.slice(-50), older: recent.length > 50,
      windows:process.platform === 'win32',
      providers:profiles(db),
      members:db.members(id,true),
      contexts:Object.fromEntries(participants.map(who=>[who,report(db,id,who)])),
      settings:Object.fromEntries(participants.map(who=>[who,db.settings(id,who)])),
      connectors:db.connectors(chat.project), agents: usage.snapshot(), refreshing: !!usage.pending
    }
  }
  app.get('/api/state', (req, res) => res.json(state(req.query.room)))
  app.get('/api/history', (req, res) => {
    const { room, before } = z.object({ room: idSchema, before: z.coerce.number().int().positive() }).parse(req.query)
    const recent = db.recent(room, 51, before)
    res.json({ messages: recent.slice(-50), older: recent.length > 50 })
  })
  app.get('/api/branch', async (req, res) => {
    const room = db.room(idSchema.parse(req.query.room))
    const cwd = room.project
    try {
      const { stdout } = await command('git', ['--no-optional-locks','symbolic-ref','--short','HEAD'], cwd)
      return res.json({ branch: stdout.trim() })
    } catch {
      try {
        const { stdout } = await command('git', ['--no-optional-locks','rev-parse','--short','HEAD'], cwd)
        return res.json({ branch: 'Detached ' + stdout.trim() })
      } catch { return res.json({ branch: null }) }
    }
  })
  app.get('/api/folders', async (req, res) => {
    const path = folder(req.query.path || homedir())
    let children
    try {
      children = (await readdir(path, { withFileTypes: true })).filter(item =>
        item.isDirectory() && (req.query.hidden === 'true' || !item.name.startsWith('.')))
        .map(item => item.name).sort((a,b) => a.localeCompare(b, undefined, { numeric: true }))
    } catch { check(false, 'Could not read that folder. Choose another location.') }
    const drives = []
    if (process.platform === 'win32') {
      await Promise.all([...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(async letter => {
        const drive = letter + ':\\'
        if (await stat(drive).then(s => s.isDirectory(), () => false)) drives.push(drive)
      }))
    }
    res.json({ path, parent: join(path, '..'), children, drives: drives.sort() })
  })

  function post(route, shape, action) {
    app.post('/api/' + route, async (req, res) => {
      const body = z.object(shape).parse(req.body)
      if (body.room) db.room(body.room)
      if (body.room && body.agent && route!=='terminal') db.engine(body.room,body.agent)
      const result = await action(body)
      notify()
      res.json(result ?? { ok: true })
    })
  }
  providerRoutes(db,post)
  post('create', { mode, title:name, project:z.string().max(4096),newFolder:z.string().trim().max(100).optional(),
    providers:z.array(providerId).max(12).default([]) }, body=>{
    if(!['claude','codex','both'].includes(body.mode)) requireProvider(db,body.mode)
    const invited=body.mode==='both' ? [...new Set(body.providers)] : []
    for (const id of invited) requireProvider(db,id)
    let project=body.project
    if(body.newFolder) {
      const child=body.newFolder
      check(!/[<>:"/\\|?*\x00-\x1f]/.test(child) && !/[. ]$/.test(child) &&
        !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(child),'Choose a valid folder name.')
      project=join(folder(project),child)
      try {mkdirSync(project,{mode:0o700})}
      catch(err) {check(false,err.code==='EEXIST'?'That folder already exists. Choose it directly or enter a different name.':'Could not create this project folder. Check the parent folder permissions.')}
    }
    return {room:db.atomic(()=>{
      const room=db.create(body.mode,body.title,project)
      for(const id of invited) db.run('INSERT INTO members(room,handle,engine,role) VALUES(?,?,?,?)',
        room,id,id,'Help with the project and review changes when asked.')
      return room
    })}
  })
  post('select', { room: idSchema }, ({ room }) => ({ room: db.select(room) }))
  post('rename', { room: idSchema, title: name.min(1) }, ({ room, title }) => {
    db.run('UPDATE rooms SET title=? WHERE id=?', title, room)
  })
  const idle = room => {
    check(!db.get('SELECT 1 FROM jobs WHERE room=?', room), 'Stop or finish queued replies first.', 409)
    check(!dispatcher.locks.has(db.room(room).project), 'Worktree setup is still running.', 409)
  }
  post('delete', { room: idSchema }, ({ room }) => {
    idle(room)
    return db.atomic(() => {
      db.run('DELETE FROM rooms WHERE id=?', room)
      const next = db.get('SELECT id FROM rooms ORDER BY updated DESC LIMIT 1')
      return { room: next ? db.select(next.id) : db.create('both', '', '') }
    })
  })
  post('dismiss', { room: idSchema }, ({ room }) => {
    idle(room)
    check(db.room(room).example, 'Example already dismissed.')
    db.atomic(() => {
      db.run('DELETE FROM messages WHERE room=? AND example=1', room)
      db.run('DELETE FROM tasks WHERE room=?', room)
      db.run("UPDATE rooms SET title='',example=0 WHERE id=?", room)
    })
  })
  post('project', { room: idSchema, project: z.string().min(1) }, ({ room, project }) => {
    idle(room)
    const path = folder(project)
    db.atomic(() => {
      db.run('INSERT OR IGNORE INTO projects(path) VALUES (?)', path)
      db.run('UPDATE rooms SET project=?,manual_key=NULL,manual_codex_key=NULL WHERE id=?', path, room)
      if (db.room(room).example) {
        db.run('DELETE FROM messages WHERE room=? AND example=1', room)
        db.run('DELETE FROM tasks WHERE room=?', room)
        db.run("UPDATE rooms SET title='',example=0 WHERE id=?", room)
      }
    })
  })
  post('shared', { room: idSchema }, ({ room }) => {
    const { project } = db.room(room)
    idle(room)
    check(!db.get('SELECT 1 FROM jobs JOIN rooms ON rooms.id=jobs.room WHERE rooms.project=?', project),
      'Finish other turns in this project before changing folders.', 409)
    db.run('UPDATE projects SET isolated=0 WHERE path=?', project)
  })
  post('worktrees', { room: idSchema }, async ({ room }) => {
    idle(room)
    await dispatcher.isolate(db.room(room).project)
  })
  connectorRoutes(post,db)
  post('send', { room:idSchema,text:z.string().trim().max(24000),client:idSchema,reply:z.number().int().positive().nullable().optional(),
    files:z.array(z.object({ name:z.string().max(255),data:z.string().max(5600000) })).max(4).default([]) },
    ({ room,text,client,reply,files }) => dispatcher.human(room,text,client,reply,uploads(files)))
  post('task', { room: idSchema, action: z.enum(['add','complete','reopen','remove']), text: z.string().trim().min(1).max(320) },
    ({ room, action, text }) => {
      db.task(room, action, text)
      db.run('UPDATE rooms SET example=0 WHERE id=?', room)
    })
  post('limit', { room: idSchema, value: z.number().int().min(1).max(12) }, ({ room, value }) => {
    db.run('UPDATE rooms SET max_turns=? WHERE id=?', value, room)
    dispatcher.pump()
  })
  post('approval', { room: idSchema, id: z.string().regex(/^[a-f0-9]{64}$/), allow: z.boolean(),
    answers: z.array(z.string().trim().min(1).max(4000)).max(20).default([]) },
    ({ id, room, allow, answers }) => dispatcher.answer(id, room, allow, answers))
  const inventory = { room:idSchema, agent:handle, fresh:z.boolean().optional() }
  async function directory(room,agent) {
    const c = db.room(room)
    check(['claude','codex'].includes(db.engine(room,agent)), 'CLI skills and sandbox checks require a coding CLI.')
    return workDir(c.project,db.engine(room,agent),db.isolated(c.project))
  }
  post('sandbox',{room:idSchema},async ({room})=>{
    check(process.platform==='win32','This check is for the Windows sandbox.')
    const cwd=await directory(room,'codex')
    try {
      const cmd=join(process.env.SystemRoot || 'C:\\Windows','System32','cmd.exe')
      const {stdout}=await command('codex',['sandbox','--',cmd,'/d','/c','echo','agentroom-ok'],cwd,{timeout:30000})
      return {ready:stdout.includes('agentroom-ok')}
    } catch(e) {return {ready:false,error:errorLine(e.stderr || e.message)}}
  })
  post('context',inventory,({room,agent})=>report(db,room,agent,true))
  post('delegation',{...inventory,enabled:z.boolean()},({room,agent,enabled})=>{
    setDelegation(db,room,agent,enabled)
  })
  post('compact',{...inventory,latest:z.number().int().min(0),summary:z.string().trim().max(6000),restore:z.boolean().optional()},
    ({room,agent,latest,summary,restore})=>{
      idle(room)
      compact(db,room,agent,latest,summary,restore)
    })
  post('member',{room:idSchema,handle,engine:z.union([z.enum(['codex','claude']),providerId]),role:z.string().trim().min(1).max(1800),
    edit:z.boolean().optional(),active:z.boolean().default(true)},body=>{
    const {room,handle,engine,role,edit,active}=body
    check(db.room(room).mode==='both','Add teammates in a group chat.')
    if(!['claude','codex'].includes(engine) && active) requireProvider(db,engine)
    if(!['claude','codex'].includes(engine)) check(db.get('SELECT 1 FROM providers WHERE id=?',engine),'Choose a configured API model.')
    check(!['claude','codex','chatgpt','both','all','you','me','system','human','constructor','prototype','everyone','here'].includes(handle),'Choose another handle. This one is reserved.')
    const existing=db.members(room,true).find(item=>item.handle===handle)
    check(edit ? existing : !existing,edit?'Teammate unavailable.':'This handle is in use.',409)
    if(existing) {
      check(existing.engine===engine,'Create a new teammate to use a different CLI.')
      check(!db.get('SELECT 1 FROM jobs WHERE room=? AND agent=?',room,handle),'Wait for this teammate to finish or stop the agents first.',409)
    }
    db.run(`INSERT INTO members(room,handle,engine,role,active) VALUES(?,?,?,?,?)
      ON CONFLICT(room,handle) DO UPDATE SET role=excluded.role,active=excluded.active`,room,handle,engine,role,Number(active))
    return {handle}
  })
  post('skills',inventory,async ({room,agent,fresh})=>{
    const skills = await readSkills(db.engine(room,agent),await directory(room,agent),fresh)
    return { skills:skills.map(({name,description})=>({name,description})) }
  })
  post('models',inventory,async ({room,agent,fresh})=>({
    models:await catalog(db.engine(room,agent),await directory(room,agent),'models',fresh)
  }))
  post('choice',{ ...inventory,model:z.string().max(180),effort:z.string().max(32) },async ({room,agent,model,effort})=>{
    const engine=db.engine(room,agent)
    if (['claude','codex'].includes(engine)) await validateChoice(engine,await directory(room,agent),model,effort)
    else {
      const p=requireProvider(db,engine)
      if(model) modelId.parse(model)
      check((p.type==='deepseek' ? ['','off','low','high','max'] : ['','low','medium','high']).includes(effort),'Unsupported effort.')
    }
    db.run('INSERT OR REPLACE INTO agent_settings(room,agent,model,effort) VALUES(?,?,?,?)',room,agent,model,effort)
  })
  post('search-mode', { room: idSchema, search: z.enum(['default','live','cached','disabled']) }, ({ room, search }) => {
    db.run('UPDATE rooms SET search=? WHERE id=?', search, room)
  })
  post('continue', { room: idSchema }, ({ room }) => dispatcher.resume(room))
  post('stop', {}, async () => { await dispatcher.stop() })
  post('refresh', {}, () => { usage.refresh() })
  post('terminal', { agent: z.enum(['claude','codex']) }, ({ agent }) => {
    const room = db.room(db.active())
    check(room.mode === 'both' || room.mode === agent, 'Select a chat containing ' + labels[agent] + ' first.')
    const name = agent === 'claude' ? 'manual_key' : 'manual_codex_key'
    const token = room[name] || key()
    db.run('UPDATE rooms SET ' + name + '=? WHERE id=?', token, room.id)
    return { url: origin + '/mcp/' + token + '/' + agent }
  })
  post('unlink', { room: idSchema }, ({ room }) => {
    db.run('UPDATE rooms SET manual_key=NULL,manual_codex_key=NULL WHERE id=?', room)
  })
  app.use((req, res) => res.sendStatus(404))
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    if (err instanceof z.ZodError) return res.status(400).json({ error: 'Check ' + (err.issues[0].path.join('.') || 'input') + '. ' + err.issues[0].message })
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message })
    console.error('AgentRoom request error:', err.code || err.name)
    res.status(500).json({ error: 'Local operation failed. Check storage and folder permissions.' })
  })
  usage.refresh()
  const refresh = setInterval(() => { if (ws.clients.size) usage.refresh() }, 300000)
  const heartbeat = setInterval(() => {
    for (const client of ws.clients) {
      if (!client.alive) client.terminate()
      else { client.alive = false; client.ping() }
    }
    if (ws.clients.size) notify()
  }, 30000)

  async function close() {
    clearInterval(refresh)
    clearInterval(heartbeat)
    usage.closed = true
    for (const client of ws.clients) client.terminate()
    ws.close()
    for (const client of preview.clients) client.terminate()
    preview.close()
    const stopped = new Promise(resolve => http.close(resolve))
    await dispatcher.stop(true)
    await stopped
    db.close()
    lock.close()
  }
  return { origin, close, db, dispatcher, usage }
}

function openBrowser(url) {
  const open = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe')
  execFile(open, ['url.dll,FileProtocolHandler', url], { windowsHide: true },
    err => { if (err) console.warn('Open ' + url + ' in your browser.') })
}

if (import.meta.main) {
  const launch = process.argv.includes('--open') && process.platform === 'win32'
  try {
    const server = await start()
    console.log('AgentRoom is ready at ' + server.origin.replace('127.0.0.1', 'localhost'))
    if (launch) openBrowser(server.origin.replace('127.0.0.1','localhost'))
    let stopping = false
    const close = async () => {
      if (stopping) return
      stopping = true
      await server.close()
    }
    process.on('SIGINT', close)
    process.on('SIGTERM', close)
  } catch (error) {
    if (launch && error.code === 'EADDRINUSE') {
      const url = 'http://localhost:' + portNumber(process.env.PORT ?? 3456)
      const page = await fetch(url, { signal: AbortSignal.timeout(1800), redirect: 'error' })
        .then(r => r.text()).catch(() => '')
      if (page.includes('<title>AgentRoom</title>')) {
        openBrowser(url)
        process.exitCode = 0
      } else {
        console.error('Another application is using ' + url)
        process.exitCode = 1
      }
    } else {
      console.error(error.code === 'EADDRINUSE' ? 'Port in use. Check for an existing AgentRoom server.' : error.message)
      process.exit(1)
    }
  }
}
