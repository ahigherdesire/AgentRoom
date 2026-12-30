import { randomBytes } from 'node:crypto'
import { agents, check, labels } from './database.js'
import { saveUsage } from './context.js'
import { Activity } from './activity.js'
import { attach } from './images.js'
import { readSkills } from './skills.js'
import { recipients, requestedSkill } from '../public/routing.js'
import { workDir, createWorktrees } from './worktrees.js'
import { errorLine } from './process.js'
import { runCLI, promptFor } from './runner.js'
import { allowHandoff, runApi } from './api-agent.js'
import { requireProvider } from './providers.js'

export const key = () => randomBytes(32).toString('hex')
export const atLimit = room => room.consecutive_agent_turns >= room.max_turns + room.bonus

export { recipients }

export class Dispatcher {
  active = new Map()
  locks = new Set()
  approvals = new Map()

  answer(id, room, allow, answers) {
    const request = this.approvals.get(id)
    check(request && request.view.room === room, 'This request is no longer active.', 409)
    check(!allow || request.view.questions.length === answers.length, 'Answer each question first.')
    this.approvals.delete(id)
    request.respond(allow, answers)
    this.notify()
  }

  controls(turn) {
    turn.progress = message => {
      turn.activity = String(message).slice(0, 150)
      this.notify()
    }
    turn.clear = request => {
      for (const [id, pending] of this.approvals) {
        if (pending.turn === turn && (request === undefined || request === pending.request)) this.approvals.delete(id)
      }
      this.notify()
    }
    turn.ask = (request, card, respond) => {
      if (turn.controller.signal.aborted) return
      if (JSON.stringify(card).length > 250000) {
        respond(false, [])
        this.db.message(turn.room, 'system', 'Permission denied because the proposed action is too large to review. Request smaller steps.')
        this.notify()
        return
      }
      const id = key()
      const view = { ...card, id, agent: turn.agent, room: turn.room }
      this.approvals.set(id, { turn, request, respond, view })
      this.notify()
    }
    turn.controller.signal.addEventListener('abort', () => turn.clear(), { once: true })
  }
  constructor(db, usage, notify, origin, runner = runCLI, timeout = 900000) {
    Object.assign(this, { db, usage, notify, origin, runner, timeout })
    // A crash must never silently replay a filesystem operation.
    db.atomic(() => {
      for (const { room } of db.all('SELECT DISTINCT room FROM jobs WHERE running=1')) {
        db.message(room, 'system', 'A turn was interrupted. Inspect project files before retrying.')
      }
      db.run('DELETE FROM jobs WHERE running=1')
      for (const room of db.all('SELECT * FROM rooms WHERE id IN (SELECT room FROM jobs)')) {
        if (!atLimit(room)) {
          db.run('DELETE FROM jobs WHERE room=?', room.id)
          db.message(room.id, 'system', 'Queued replies were cancelled when the server restarted.')
        }
      }
    })
  }

  schedule(id, message, text, sender, mode) {
    const targets = recipients(text, sender, mode,this.db.members(id).map(m=>m.handle))
    for (const name of targets) {
      // A queued teammate will see this handoff in its conversation context.
      // Explicit human requests still get their own turns in human().
      if (this.db.get('SELECT 1 FROM jobs WHERE room=? AND agent=? AND running=0', id, name)) continue
      this.db.run('INSERT OR IGNORE INTO jobs(room,message,agent) VALUES(?,?,?)', id, message, name)
    }
  }

  async human(id, text, client, reply = null, images = []) {
    const db = this.db
    const room = db.room(id)
    if (db.get('SELECT id FROM messages WHERE room=? AND client_id=?', id, client)) return
    check(text || images.length,'Write a message or attach an image.')
    let quoted
    if (reply) {
      quoted = db.get('SELECT sender FROM messages WHERE id=? AND room=?',reply,id)
      check(quoted && quoted.sender !== 'system','The original message is not in this chat.')
    }
    const targets = recipients(text, 'human', room.mode, db.members(id).map(m=>m.handle), quoted?.sender)
    const skill = requestedSkill(text)
    if (!targets.length && skill) {
      const found = await Promise.allSettled(agents.map(async agent => {
        const cwd = await workDir(room.project,agent,db.isolated(room.project))
        return (await readSkills(agent,cwd)).some(s=>s.name === skill)
      }))
      const matches = agents.filter((agent,i) => found[i].value)
      check(matches.length, 'No matching skill. Type / to choose one or mention an agent explicitly.')
      check(matches.length === 1, 'Both agents offer this skill. Choose one from the slash menu, or use @both.')
      targets.push(matches[0])
      check(db.room(id).project === room.project, 'The project changed. Please resend your message.',409)
    }
    this.checkAgents(targets.map(target=>db.engine(id,target)))
    db.atomic(() => {
      // A new explicit request replaces stale paused handoffs. A plain note resumes them.
      if (atLimit(room) && targets.length) db.run('DELETE FROM jobs WHERE room=? AND running=0', id)
      const title = room.title || text.replace(/@[a-z][\w-]*/gi, '').replace(/\s+/g, ' ').trim().slice(0, 60) || (images.length ? images[0].name : labels[room.mode] || '@'+room.mode)
      db.run('UPDATE rooms SET consecutive_agent_turns=0,bonus=0,title=?,example=0 WHERE id=?', title, id)
      const message = db.message(id, 'human', text, null, client)
      if (reply) db.run('UPDATE messages SET reply_to=? WHERE id=?',reply,message)
      attach(db,message,images)
      for (const target of targets) db.run('INSERT INTO jobs(room,message,agent) VALUES (?,?,?)',id,message,target)
    })
    this.pump()
  }

  checkAgents(targets) {
    for (const name of targets) {
      if (!agents.includes(name)) { requireProvider(this.db,name); continue }
      const status = this.usage.status[name]
      const cli = name === 'claude' ? 'claude auth login' : 'codex login'
      check(status !== 'missing', 'Install ' + name + ' and refresh Agents before sending.', 409)
      check(status !== 'signed out', 'Sign in with ' + cli + ' and refresh Agents. Your draft is saved.', 409)
      check(status !== 'other provider', 'Switch ' + name + ' to a subscription login first.', 409)
    }
  }

  agentPost(session, text, diff, images = []) {
    const { db } = this
    const room = db.room(session.room)
    const sender = session.agent
    check(room.mode === 'both' || room.mode === sender, 'This agent is not in the chat.', 403)
    check(!session.posted, 'A reply has already been posted for this turn.', 409)
    if (session.manual) check(!atLimit(room), 'Turn limit reached. Continue in AgentRoom.', 409)
    db.atomic(() => {
      if (session.manual) db.run('UPDATE rooms SET consecutive_agent_turns=consecutive_agent_turns+1 WHERE id=?', room.id)
      const msg = db.message(room.id, sender, text, diff || null)
      session.output = msg
      attach(db,msg,images)
      if (session.log) db.run('UPDATE messages SET trace=? WHERE id=?',JSON.stringify(session.log.snapshot()),msg)
      this.schedule(room.id, msg, text, sender, room.mode)
    })
    session.posted = true
    this.pump()
  }

  resume(id) {
    const room = this.db.room(id)
    check(atLimit(room), 'This chat is already running.')
    this.db.run('UPDATE rooms SET bonus=bonus+max_turns WHERE id=?', id)
    this.pump()
  }

  session(token, manualAgent) {
    const turn = this.active.get(token)
    if (turn && !turn.controller.signal.aborted && !manualAgent) return turn
    if (agents.includes(manualAgent)) {
      const name = manualAgent === 'claude' ? 'manual_key' : 'manual_codex_key'
      const room = this.db.get('SELECT id,mode FROM rooms WHERE ' + name + '=?', token)
      if (room && (room.mode === 'both' || room.mode === manualAgent)) {
        return { room: room.id, agent: manualAgent, manual: true }
      }
    }
    check(false, 'Expired or invalid MCP access.', 403)
  }

  pump() {
    if (this.closed) return
    const { db } = this
    const jobs = db.all(`SELECT jobs.*,rooms.project,projects.isolated FROM jobs
      JOIN rooms ON rooms.id=jobs.room JOIN projects ON projects.path=rooms.project
      WHERE running=0 AND consecutive_agent_turns < max_turns+bonus ORDER BY jobs.id`)
    for (const job of jobs) {
      job.engine=db.engine(job.room,job.agent)
      if (this.locks.has(job.project) || atLimit(db.room(job.room))) continue
      // Serialize access in shared folders. Parallel jobs require verified isolated worktrees.
      if ([...this.active.values()].some(turn =>
        !agents.includes(turn.engine) || !agents.includes(job.engine) ||
        turn.engine === job.engine || !turn.isolated || !job.isolated || turn.project !== job.project)) continue
      const token = key()
      const turn = { ...job, controller: new AbortController(), posted: false }
      db.atomic(() => {
        db.run('UPDATE jobs SET running=1 WHERE id=?', job.id)
        db.run('UPDATE rooms SET consecutive_agent_turns=consecutive_agent_turns+1 WHERE id=?', job.room)
      })
      turn.log = new Activity(db.settings(job.room,job.agent), this.notify)
      this.controls(turn)
      this.active.set(token, turn)
      turn.completion = this.execute(token, turn)
    }
    this.notify()
  }

  async execute(token, turn) {
    const { db, usage } = this
    const { agent, engine, room, controller, isolated } = turn
    const { signal } = controller
    try {
      const cli=agents.includes(engine)
      const cwd = await workDir(turn.project, engine, cli && isolated)
      if (signal.aborted) return
      turn.cwd = cwd
      if (usage.status[engine] === 'checking' && usage.pending) await usage.pending
      if (signal.aborted) return
      this.checkAgents([engine])
      const handoffSignal=AbortSignal.any([signal,AbortSignal.timeout(this.timeout)])
      if (!await allowHandoff(db,turn,handoffSignal)) throw new Error('Handoff declined or expired.')
      if (signal.aborted) return
      const result = cli ? await this.runner({
        job: turn, cwd, url: this.origin + '/mcp/' + token, db, signal, timeout: this.timeout,
        prompt: promptFor(db, turn, db.room(room), isolated)
      }) : await runApi({job:turn,db,cwd,signal,timeout:this.timeout})
      if (signal.aborted) return
      usage.count(engine, result.tokens)
      if (!turn.posted) {
        if (!result.text) throw new Error('No response received. Check the CLI connection.')
        this.agentPost(turn, result.text, result.diff)
      }
    } catch (e) {
      if (!signal.aborted) {
        const message = db.message(room, 'system', (labels[agent] || '@'+agent) + ' · ' + errorLine(e.message))
        turn.output ||= message
        turn.error = true
      }
    } finally {
      const trace = turn.log.finish(signal.aborted ? 'stopped' : turn.error ? 'failed' : 'done')
      saveUsage(db,turn,trace.usage)
      if (turn.output) db.run('UPDATE messages SET trace=? WHERE id=?', JSON.stringify(trace),turn.output)
      turn.clear()
      this.active.delete(token)
      db.run('DELETE FROM jobs WHERE id=?', turn.id)
      this.pump()
      if (!this.closed && engine === 'codex' && !signal.aborted) usage.refresh()
    }
  }

  async isolate(path) {
    check(!this.locks.has(path), 'Worktree setup is already in progress.', 409)
    check(![...this.active.values()].some(t => t.project === path), 'Wait for the project to be idle.', 409)
    this.locks.add(path)
    try {
      await createWorktrees(path)
      this.db.run('UPDATE projects SET isolated=1 WHERE path=?', path)
    } finally {
      this.locks.delete(path)
      this.pump()
    }
  }

  async stop(shutdown = false) {
    const { db } = this
    if (shutdown) this.closed = true
    const turns = [...this.active.values()]
    db.atomic(() => {
      for (const { room } of db.all('SELECT DISTINCT room FROM jobs')) {
        if (shutdown && atLimit(db.room(room)) && !turns.some(t => t.room === room)) continue
        db.run('DELETE FROM jobs WHERE room=? AND running=0', room)
        const msg = db.message(room, 'system', shutdown ? 'Server stopped. Check any interrupted changes.' : 'Agents stopped. Queued replies cleared.')
        for (const turn of turns.filter(t=>t.room === room && !t.output && t.log.events.length)) {
          turn.output = turns.filter(t=>t.room===room).length > 1 ? db.message(room,'system',(labels[turn.agent] || '@'+turn.agent) + ' stopped.') : msg
        }
      }
    })
    for (const turn of turns) turn.controller.abort()
    this.notify()
    await Promise.allSettled(turns.map(t => t.completion))
  }
}
