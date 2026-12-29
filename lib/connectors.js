import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { join, dirname } from 'node:path'
import { existsSync } from 'node:fs'
import { check } from './database.js'
import { cliEnv } from './process.js'

const envName = z.string().regex(/^[A-Za-z_][A-Za-z_0-9]{0,100}$/)
const serverSchema = z.object({
  name: z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,45}$/,'Use letters, numbers, hyphens or underscores. Start with a letter.'),
  target: z.enum(['claude','codex','both']), type: z.enum(['http','stdio']),
  url: z.string().trim().max(2048).default(''), token: envName.or(z.literal('')).default(''),
  command: z.string().trim().max(500).default(''),
  args: z.array(z.string().max(1024)).max(48).default([]), env: z.array(envName).max(30).default([])
})

function validate(input) {
  const item = serverSchema.parse(input)
  check(!['agentroom','constructor','prototype'].includes(item.name.toLowerCase()),'That server name is reserved.')
  if (item.type === 'http') {
    let parsed
    try { parsed = new URL(item.url) } catch {}
    check(parsed && ['http:','https:'].includes(parsed.protocol) && !parsed.username && !parsed.password &&
      !parsed.hash && !parsed.search, 'Enter an HTTP or HTTPS URL without credentials, query string or fragment.')
    check(!item.token || parsed.protocol === 'https:' || ['localhost','127.0.0.1','[::1]'].includes(parsed.hostname),
      'Bearer authentication requires HTTPS or loopback.')
    item.command = ''
    item.args = item.env = []
  } else {
    check(item.command && !/[\r\n\0]/.test(item.command) && !item.args.some(a=>a.includes('\0')), 'Enter an executable and separate arguments.')
    item.url = item.token = ''
  }
  return item
}

function executableSpec(s) {
  if (s.command === 'node') return { command:process.execPath, args:s.args }
  if (process.platform === 'win32' && /^npx(?:\.cmd)?$/i.test(s.command)) {
    const file = join(dirname(process.execPath),'node_modules','npm','bin','npx-cli.js')
    if (existsSync(file)) return { command:process.execPath, args:[file,...s.args] }
  }
  return { command:s.command, args:s.args }
}

function values(names) {
  const env = cliEnv()
  return Object.fromEntries(names.map(name => {
    check(Object.hasOwn(env,name) && env[name], 'Set ' + name + ' in the server environment, then restart AgentRoom.')
    return [name,env[name]]
  }))
}

// Connections are short lived for discovery. The native CLI reconnects for each turn.
async function inspect(s, cwd) {
  const client = new Client({ name:'agentroom-check',version:'2.0.0' })
  const transport = s.type === 'http' ? new StreamableHTTPClientTransport(new URL(s.url), {
    requestInit:{ redirect:'error', headers:s.token ? { Authorization:'Bearer ' + values([s.token])[s.token] } : {} }
  }) : new StdioClientTransport({ ...executableSpec(s), env:values(s.env), cwd, stderr:'ignore' })
  let timer
  try {
    const run = async () => {
      await client.connect(transport)
      const tools = []
      if (client.getServerCapabilities()?.tools) {
        let cursor
        for (let page=0; page<10; page++) {
          const result = await client.listTools({ cursor })
          for (const t of result.tools) tools.push({ name:String(t.name).slice(0,140), description:(t.description || '').slice(0,240) })
          cursor = result.nextCursor
          if (!cursor || tools.length >= 250) break
        }
      }
      return { time:Date.now(), tools:tools.slice(0,250) }
    }
    return await Promise.race([run(), new Promise((_,reject) => {
      timer = setTimeout(()=>reject(new Error('timeout')),16000)
    })])
  } catch (err) {
    const auth = /401|unauthorized|403/i.test(err.message)
    check(false, auth ? 'Authentication failed. Check the bearer token environment variable or CLI login.'
      : 'Connection failed. Check the server address, command, arguments and permissions.', 422)
  } finally {
    clearTimeout(timer)
    await client.close().catch(()=>{})
  }
}

export function connectorRoutes(post, db) {
  const room = z.string().uuid()
  post('connector/save', { room, id:z.string().uuid().optional(), config:serverSchema,
    enabled:z.boolean(), trusted:z.literal(true) }, async body => {
    const project = db.room(body.room).project
    const settings = validate(body.config)
    const id = body.id || randomUUID()
    const original = db.get('SELECT * FROM connectors WHERE id=? AND project=?', id, project)
    check(!body.id || original,'Server no longer available.',404)
    check(!db.get('SELECT 1 FROM connectors WHERE project=? AND name=? AND id<>?',project,settings.name,id),
      'Another server in this project already uses this name.')
    const info = body.enabled ? await inspect(settings,project) : null
    check(project === db.room(body.room).project, 'The project changed. Reopen server settings.',409)
    if (body.id) check(db.get('SELECT 1 FROM connectors WHERE id=? AND project=?',id,project), 'Server has been removed.',409)
    db.run(`INSERT INTO connectors(id,project,name,config,enabled,inspected) VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,config=excluded.config,enabled=excluded.enabled,inspected=excluded.inspected`,
      id,project,settings.name,JSON.stringify(settings),Number(body.enabled),info ? JSON.stringify(info) : null)
    return { id }
  })
  post('connector/action',{ room,id:z.string().uuid(),action:z.enum(['test','enable','disable','remove']) },async body=>{
    const project = db.room(body.room).project
    const row = db.get('SELECT * FROM connectors WHERE id=? AND project=?',body.id,project)
    check(row,'Server not found.',404)
    if (body.action === 'remove') db.run('DELETE FROM connectors WHERE id=?',row.id)
    else if (body.action === 'disable') db.run('UPDATE connectors SET enabled=0 WHERE id=?',row.id)
    else {
      const info = await inspect(validate(JSON.parse(row.config)),project)
      db.run('UPDATE connectors SET inspected=?,enabled=? WHERE id=? AND config=?',
        JSON.stringify(info),body.action === 'enable' ? 1 : row.enabled,row.id,row.config)
    }
  })
}

// Native config is per invocation. Secret values are looked up by the CLIs,
// never interpolated into command-line arguments or written to chat storage.
export function connectorConfig(servers,agent) {
  const claude = {}, codex = []
  for (const s of servers.filter(s=>s.enabled && (s.target === 'both' || s.target === agent))) {
    const prefix = 'mcp_servers.' + s.name + '.'
    const add = (name,value) => codex.push('-c', prefix + name + '=' + JSON.stringify(value))
    add('enabled',true)
    if (s.type === 'http') {
      claude[s.name] = { type:'http',url:s.url }
      add('url',s.url)
      if (s.token) {
        values([s.token])
        claude[s.name].headers = { Authorization:'Bearer ${' + s.token + '}' }
        add('bearer_token_env_var',s.token)
      }
    } else {
      const {command,args} = executableSpec(s)
      values(s.env)
      claude[s.name] = { type:'stdio',command,args, env:Object.fromEntries(s.env.map(k=>[k,'${'+k+'}'])) }
      add('command',command)
      add('args',args)
      if (s.env.length) add('env_vars',s.env)
    }
  }
  return { claude,codex }
}
