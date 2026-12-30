import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { agents } from '../public/routing.js'

export const root = resolve(import.meta.dirname, '..')
export const dataRoot = resolve(process.env.AGENTROOM_DATA || join(root, '.agentroom'))
export { agents }
export const labels = { claude: 'Claude Code', codex: 'Codex CLI', both: 'Group chat' }

export function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status })
}

export function folder(input) {
  check(typeof input === 'string' && input.length <= 4096, 'Choose a project folder.')
  const path = input.trim().replace(/^~(?=$|[\\/])/, () => homedir())
  check(isAbsolute(path), 'Enter an absolute folder path.')
  try {
    const real = realpathSync.native(path)
    if (statSync(real).isDirectory()) return real
  } catch {}
  check(false, 'Folder unavailable. Check the path and permissions.')
}

export function openDatabase(directory = dataRoot, initial = process.env.AGENTROOM_PROJECT) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(directory, 'room.sqlite'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, mode TEXT NOT NULL,
      project TEXT NOT NULL, updated INTEGER NOT NULL, example INTEGER DEFAULT 0,
      max_turns INTEGER DEFAULT 4, consecutive_agent_turns INTEGER DEFAULT 0,
      bonus INTEGER DEFAULT 0, manual_key TEXT UNIQUE, manual_codex_key TEXT UNIQUE,
      search TEXT NOT NULL DEFAULT 'default'
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
      sender TEXT NOT NULL, text TEXT NOT NULL, code_diff TEXT, time INTEGER NOT NULL,
      example INTEGER DEFAULT 0, client_id TEXT, UNIQUE(room,client_id)
    );
    CREATE INDEX IF NOT EXISTS timeline ON messages(room,id);
    CREATE TABLE IF NOT EXISTS images (
      id TEXT PRIMARY KEY, message INTEGER REFERENCES messages ON DELETE CASCADE,
      name TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS image_message ON images(message);
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
      text TEXT NOT NULL COLLATE NOCASE, done INTEGER DEFAULT 0, UNIQUE(room,text)
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room TEXT NOT NULL REFERENCES rooms ON DELETE CASCADE,
      message INTEGER NOT NULL REFERENCES messages ON DELETE CASCADE,
      agent TEXT NOT NULL, running INTEGER DEFAULT 0, UNIQUE(message, agent)
    );
    CREATE TABLE IF NOT EXISTS projects (path TEXT PRIMARY KEY, isolated INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS activity (agent TEXT, time INTEGER, tokens INTEGER);
    CREATE INDEX IF NOT EXISTS by_time ON activity(time);
    CREATE TABLE IF NOT EXISTS limits (
      agent TEXT, window TEXT, used REAL, resets INTEGER, sampled INTEGER, source TEXT,
      PRIMARY KEY(agent,window)
    );
    CREATE TABLE IF NOT EXISTS agent_settings (
      room TEXT REFERENCES rooms ON DELETE CASCADE, agent TEXT, model TEXT, effort TEXT,
      PRIMARY KEY(room,agent)
    );
    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, base TEXT NOT NULL, model TEXT NOT NULL,
      tools INTEGER NOT NULL, auth TEXT NOT NULL, secret TEXT
    );
    CREATE TABLE IF NOT EXISTS members (
      room TEXT REFERENCES rooms ON DELETE CASCADE, handle TEXT NOT NULL,
      engine TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY(room,handle)
    );
    CREATE TABLE IF NOT EXISTS memories (
      room TEXT REFERENCES rooms ON DELETE CASCADE, agent TEXT, boundary INTEGER DEFAULT 0,
      summary TEXT DEFAULT '', compacted INTEGER, delegation INTEGER DEFAULT 1,
      used TEXT, cumulative INTEGER DEFAULT 0, turns INTEGER DEFAULT 0,
      PRIMARY KEY(room,agent)
    );
    CREATE TABLE IF NOT EXISTS connectors (
      id TEXT PRIMARY KEY, project TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
      enabled INTEGER NOT NULL, config TEXT NOT NULL, inspected TEXT,
      UNIQUE(project,name)
    );
    CREATE TABLE IF NOT EXISTS preferences (name TEXT PRIMARY KEY, value TEXT);
  `)
  if (!db.prepare("SELECT 1 FROM pragma_table_info('rooms') WHERE name='search'").get()) {
    db.exec("ALTER TABLE rooms ADD COLUMN search TEXT NOT NULL DEFAULT 'default'")
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('rooms') WHERE name='manual_codex_key'").get()) {
    db.exec("ALTER TABLE rooms ADD COLUMN manual_codex_key TEXT")
  }
  const columns = new Set(db.prepare("PRAGMA table_info(messages)").all().map(r => r.name))
  if (!columns.has('reply_to')) db.exec('ALTER TABLE messages ADD COLUMN reply_to INTEGER REFERENCES messages(id) ON DELETE SET NULL')
  if (!columns.has('trace')) db.exec('ALTER TABLE messages ADD COLUMN trace TEXT')
  const sql = {
    directory,
    get: (q, ...a) => db.prepare(q).get(...a),
    all: (q, ...a) => db.prepare(q).all(...a),
    run: (q, ...a) => db.prepare(q).run(...a),
    close: () => db.close(),
    atomic(fn) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const value = fn()
        db.exec('COMMIT')
        return value
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
    room(id) {
      const row = sql.get('SELECT * FROM rooms WHERE id=?', id)
      check(row, 'Chat not found.', 404)
      return row
    },
    members(id,includeInactive=false) {
      return sql.all('SELECT handle,engine,role,active FROM members WHERE room=?' +
        (includeInactive ? '' : ' AND active=1') + ' ORDER BY rowid',id)
    },
    participants(id) {
      const {mode}=sql.room(id)
      return mode==='both' ? [...agents,...sql.members(id).map(m=>m.handle)] : [mode]
    },
    engine(id,agent) {
      const {mode}=sql.room(id)
      if (agents.includes(agent) && (mode==='both' || mode===agent)) return agent
      if (mode===agent && sql.get('SELECT 1 FROM providers WHERE id=?',agent)) return agent
      const member=sql.get('SELECT engine FROM members WHERE room=? AND handle=? AND active=1',id,agent)
      check(mode==='both' && member,'This teammate is not active in this chat.',409)
      return member.engine
    },
    settings(id, agent) {
      return sql.get('SELECT model,effort FROM agent_settings WHERE room=? AND agent=?', id, agent) || { model: '', effort: '' }
    },
    connectors(path) {
      return sql.all('SELECT * FROM connectors WHERE project=? ORDER BY name', path).map(row => ({
        id: row.id, name: row.name, enabled: !!row.enabled, ...JSON.parse(row.config),
        inspected: row.inspected ? JSON.parse(row.inspected) : null
      }))
    },
    active() {
      return sql.get("SELECT value FROM preferences WHERE name='active'")?.value
    },
    select(id) {
      sql.run("INSERT OR REPLACE INTO preferences VALUES ('active',?)", id)
      return id
    },
    create(mode, title, path, example = false) {
      check([...agents, 'both'].includes(mode) || sql.get('SELECT 1 FROM providers WHERE id=?',mode), 'Choose a chat type.')
      const id = randomUUID()
      const project = path ? folder(path) : join(directory, 'chats', id)
      if (!path) mkdirSync(project, { recursive: true, mode: 0o700 })
      sql.run('INSERT OR IGNORE INTO projects(path) VALUES (?)', project)
      sql.run('INSERT INTO rooms(id,title,mode,project,updated,example) VALUES (?,?,?,?,?,?)',
        id, title, mode, project, Date.now(), Number(example))
      return sql.select(id)
    },
    message(room, sender, text, diff = null, client = null, example = false, time = Date.now()) {
      const { lastInsertRowid } = sql.run(
        'INSERT INTO messages(room,sender,text,code_diff,time,client_id,example) VALUES (?,?,?,?,?,?,?)',
        room, sender, text, diff, time, client, Number(example))
      sql.run('UPDATE rooms SET updated=? WHERE id=?', time, room)
      return lastInsertRowid
    },
    recent(id, limit = 50, before = Number.MAX_SAFE_INTEGER) {
      return sql.all(`SELECT m.id,m.sender,m.text,m.code_diff,m.time,m.example,m.trace,
        p.id reply_id,p.sender reply_sender,substr(p.text,1,240) reply_text
        FROM messages m LEFT JOIN messages p ON p.id=m.reply_to AND p.room=m.room
        WHERE m.room=? AND m.id<? ORDER BY m.id DESC LIMIT ?`, id, before, limit).reverse().map(row => {
          const { reply_id, reply_sender, reply_text, trace, ...message } = row
          const images = sql.all('SELECT id,name,mime FROM images WHERE message=? ORDER BY rowid',message.id)
          if (images.length) message.images = images
          if (reply_id) message.reply = { id: reply_id, sender: reply_sender, text: reply_text || 'Image' }
          if (trace) message.trace = JSON.parse(trace)
          return message
        })
    },
    tasks(id) {
      return sql.all('SELECT id,text,done FROM tasks WHERE room=? ORDER BY id', id)
    },
    task(id, action, text, status) {
      const existing = sql.get('SELECT * FROM tasks WHERE room=? AND text=?', id, text)
      if (action === 'add' && !existing) {
        check(sql.tasks(id).length < 250, 'This board is full. Remove a task first.')
        sql.run('INSERT INTO tasks(room,text,done) VALUES (?,?,?)', id, text, Number(status === 'done'))
      } else if (action !== 'add') {
        check(existing, 'Task not found.', 404)
        if (action === 'remove') sql.run('DELETE FROM tasks WHERE id=?', existing.id)
        else sql.run('UPDATE tasks SET done=? WHERE id=?', Number(action === 'complete' || (action === 'update' && status === 'done')), existing.id)
      }
      return sql.tasks(id)
    },
    isolated(path) {
      return !!sql.get('SELECT isolated FROM projects WHERE path=?', path)?.isolated
    }
  }
  if (!sql.active()) sql.atomic(() => {
    if (initial) sql.create('both', '', initial)
    else seed(sql)
  })
  return sql
}

// A clearly labelled, removable local example. No dispatch or usage is generated.
function seed(sql) {
  // Keep edits to the starter project out of the application checkout.
  const project = join(mkdtempSync(join(sql.directory, 'example-')), 'orbit-notes')
  mkdirSync(project, { mode: 0o700 })
  writeFileSync(join(project, 'search.js'), [
    'export function search(notes, query) {',
    '  return notes.filter(note => note.title.includes(query))',
    '}',
    ''
  ].join('\n'), { flag: 'wx' })
  const id = sql.create('both', 'Search improvements', project, true)
  const t = Date.now() - 120000
  sql.message(id, 'human', '@both Can we make note search ignore capitalization and extra spaces?', null, null, true, t)
  sql.message(id, 'claude', [
    'I’d use the same helper for the search term and each note title.',
    '', '```js', 'function normalize(text) {', '  return text.trim().toLowerCase()', '}', '```',
    '', 'That way, `"  Orbit "` and `"orbit"` match the same notes.'
  ].join('\n'), null, null, true, t + 60000)
  sql.message(id, 'codex', 'I’d also normalize the query once, before the filter runs. Here’s the change I’d make.', [
    'diff --git a/search.js b/search.js', '--- a/search.js', '+++ b/search.js',
    '@@ -1,3 +1,8 @@',
    '+function normalize(text) {',
    '+  return text.trim().toLowerCase()',
    '+}', '+',
    ' export function search(notes, query) {',
    '-  return notes.filter(note => note.title.includes(query))',
    '+  const term = normalize(query)',
    '+  return notes.filter(note => normalize(note.title).includes(term))',
    ' }'
  ].join('\n'), null, true, t + 120000)
  sql.task(id, 'add', 'Review the current search function', 'done')
  sql.task(id, 'add', 'Normalize the query and note titles')
  sql.task(id, 'add', 'Test mixed case and surrounding spaces')
}
