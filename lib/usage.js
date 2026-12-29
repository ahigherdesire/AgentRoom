import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agents, root } from './database.js'
import { command, executable, startChild, terminate } from './process.js'

const hour = 3600000
const windows = { five_hour: 5 * hour, seven_day: 168 * hour }

export function record(db, agent, window, used, resets, source, sampled = Date.now()) {
  const seconds = Number(resets)
  if (!(window in windows) || !Number.isFinite(used) || used < 0 || used > 100 ||
      !Number.isFinite(seconds) || seconds * 1000 <= Date.now() ||
      seconds * 1000 > Date.now() + windows[window] + hour || sampled > Date.now() + 10000) return
  db.run(`INSERT INTO limits VALUES(?,?,?,?,?,?) ON CONFLICT(agent,window) DO UPDATE SET
    used=excluded.used,resets=excluded.resets,sampled=excluded.sampled,source=excluded.source
    WHERE excluded.sampled >= limits.sampled`, agent, window, used, Math.round(seconds * 1000), sampled, source)
}

export function claudeLimits(db, event, sampled = Date.now(), source = 'Claude Code') {
  for (const name of Object.keys(windows)) {
    const item = event.rate_limits?.[name]
    if (item) record(db, 'claude', name, item.used_percentage, item.resets_at, source, sampled)
  }
  const info = event.rate_limit_info ?? event.rateLimitInfo
  const name = info?.rateLimitType ?? info?.rate_limit_type
  if (info && Object.hasOwn(windows, name) && typeof info.utilization === 'number') {
    record(db, 'claude', name, info.utilization * 100, info.resetsAt ?? info.resets_at, source, sampled)
  }
}

export function codexLimits(db, result) {
  const bucket = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits
  for (const item of [bucket?.primary, bucket?.secondary]) {
    const name = { 300: 'five_hour', 10080: 'seven_day' }[item?.windowDurationMins]
    if (name) record(db, 'codex', name, item.usedPercent, item.resetsAt, 'Codex CLI')
  }
}

// Query the signed-in CLI, without starting a thread, reading credentials or spending tokens.
export function codexAccount() {
  return new Promise((resolve, reject) => {
    const proc = startChild('codex', ['app-server'], root)
    const timer = setTimeout(() => end(null), 12000)
    let done = false
    function end(result) {
      if (done) return
      done = true
      clearTimeout(timer)
      proc.stdin.end()
      terminate(proc)
      if (result) resolve(result)
      else reject(new Error('Codex usage unavailable.'))
    }
    function send(message) { proc.stdin.write(JSON.stringify(message) + '\n') }
    proc.once('error', () => end(null))
    proc.once('close', () => end(null))
    proc.stderr.resume()
    createInterface({ input: proc.stdout }).on('line', line => {
      let event
      try { event = JSON.parse(line) } catch { return }
      if (done) return
      if (event.id === 1 && event.result) {
        send({ method: 'initialized' })
        send({ method: 'account/rateLimits/read', id: 2 })
      } else if (event.id === 2 || event.error) end(event.result)
    })
    send({ method: 'initialize', id: 1, params: {
      clientInfo: { name: 'agentroom', title: 'AgentRoom', version: '1.0.0' }, capabilities: {}
    } })
  })
}

async function connection(agent) {
  try { executable(agent) } catch { return 'missing' }
  try {
    const { stdout, stderr } = await command(agent, agent === 'claude' ? ['auth','status','--json'] : ['login','status'], root)
    if (agent === 'claude') {
      const auth = JSON.parse(stdout)
      if (!auth.loggedIn) return 'signed out'
      if (/api.?key/i.test(auth.authMethod) || (auth.apiProvider && auth.apiProvider !== 'firstParty')) return 'other provider'
    } else {
      if (/api.?key/i.test(stdout + stderr)) return 'other provider'
      if (/not logged/i.test(stdout + stderr)) return 'signed out'
    }
    return 'online'
  } catch (error) {
    if (/not logged|sign in|loggedIn"\s*:\s*false/i.test(error.stderr + error.stdout)) return 'signed out'
    return 'unknown'
  }
}

export class Usage {
  status = { claude: 'checking', codex: 'checking' }
  constructor(db, notify) {
    this.db = db
    this.notify = notify
  }
  async refresh() {
    if (this.pending) return this.pending
    this.pending = Promise.all(agents.map(async agent => {
      const state = await connection(agent)
      if (this.closed) return
      this.status[agent] = state
      if (state === 'signed out' || state === 'other provider') {
        this.db.run('DELETE FROM limits WHERE agent=?', agent)
      }
      this.notify()
      if (agent === 'codex' && state === 'online') {
        const result = await codexAccount().catch(() => null)
        if (this.closed) return
        if (result) {
          this.db.run("DELETE FROM limits WHERE agent='codex'")
          codexLimits(this.db, result)
        }
      }
    })).finally(() => {
      this.pending = null
      if (!this.closed) this.notify()
    })
    return this.pending
  }
  statusLine() {
    if (['signed out','other provider'].includes(this.status.claude)) return
    try {
      const data = JSON.parse(readFileSync(join(this.db.directory, 'claude-usage.json'), 'utf8'))
      if (Number.isFinite(data.time) && data.time !== this.lastSample) {
        claudeLimits(this.db, data, data.time, 'Claude status line')
        this.lastSample = data.time
      }
    } catch {} // Optional bridge has no data until an interactive Claude turn.
  }
  snapshot() {
    this.statusLine()
    const now = Date.now()
    return Object.fromEntries(agents.map(agent => {
      const stats = { status: this.status[agent] }
      for (const [window, duration] of Object.entries(windows)) {
        stats[window] = {
          ...this.db.get('SELECT count(*) turns,coalesce(sum(tokens),0) tokens FROM activity WHERE agent=? AND time>?', agent, now-duration),
          ...this.db.get('SELECT used,resets,sampled,source FROM limits WHERE agent=? AND window=? AND resets>?', agent, window, now)
        }
      }
      return [agent, stats]
    }))
  }
  count(agent, tokens) {
    this.db.run('INSERT INTO activity VALUES(?,?,?)', agent, Date.now(), tokens || 0)
    this.db.run('DELETE FROM activity WHERE time<?', Date.now() - windows.seven_day)
  }
}
