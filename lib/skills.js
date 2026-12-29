import { createInterface } from 'node:readline'
import { startChild, terminate } from './process.js'
import { hello, claudeHello, claudeArgs } from './protocol.js'
import { check } from './database.js'

const cache = new Map()
const safeName = /^[a-zA-Z0-9][a-zA-Z0-9:/_+.@-]{0,149}$/

function normalizeModels(items, claude) {
  return items.filter(m => !m.hidden && safeName.test((claude ? m.value : m.model) || '')).map(m => {
    const efforts = claude ? (m.supportedEffortLevels ?? (m.supportsEffort ? ['low','medium','high'] : []))
      : (m.supportedReasoningEfforts || []).map(e => e.reasoningEffort)
    return {
      value: claude ? (m.value === 'default' ? '' : m.value) : m.model,
      title: m.displayName || m.value || m.model,
      resolved: m.resolvedModel || m.model || m.value,
      default: claude ? m.value === 'default' : !!m.isDefault,
      efforts: efforts.filter(e => typeof e === 'string' && /^[a-z0-9_-]+$/.test(e)),
      defaultEffort: m.defaultReasoningEffort || ''
    }
  })
}

function normalizeSkills(items) {
  const seen = new Set()
  return items.filter(i => {
    if (i.enabled === false || !i.name || !/^[a-z0-9_][a-z0-9:.@_-]{0,149}$/i.test(i.name) || seen.has(i.name)) return false
    seen.add(i.name)
    return true
  }).map(i => ({ name: i.name, description: (i.shortDescription || i.description || '').slice(0,240), path: i.path }))
    .sort((a,b) => a.name.localeCompare(b.name))
}

// Discover the CLI's actual inventory in the selected working directory. No model turn.
function inspect(agent, cwd, kind) {
  return new Promise((resolve, reject) => {
    const claude = agent === 'claude'
    const proc = startChild(agent, claude ? claudeArgs : ['app-server'], cwd)
    const timer = setTimeout(() => end(), 18000)
    const models = []
    let ended = false
    function end(result) {
      if (ended) return
      ended = true
      clearTimeout(timer)
      proc.stdin.end()
      terminate(proc)
      if (!result) return reject(Object.assign(new Error('Could not list ' + kind + '. Check the CLI installation and permissions.'), { status: 422 }))
      resolve(result)
    }
    function send(event) { proc.stdin.write(JSON.stringify(event) + '\n') }
    function request(cursor) {
      send(kind === 'models' ? { id: 2, method: 'model/list', params: { includeHidden: false, limit: 100, cursor } }
        : { id: 2, method: 'skills/list', params: { cwds: [cwd] } })
    }
    proc.once('error', () => end())
    proc.once('close', () => end())
    proc.stderr.resume()
    createInterface({ input: proc.stdout }).on('line', line => {
      if (ended) return
      let e
      try { e = JSON.parse(line) } catch { return }
      if (claude) {
        if (e.type === 'control_response' && e.response?.request_id === 'init') {
          const data = e.response.response
          if (!data) return end()
          end({ models: normalizeModels(data.models || [], true), skills: normalizeSkills(data.commands || []) })
        }
      } else if (e.error) end()
      else if (e.id === 1 && e.result) {
        send({ method: 'initialized', params: {} })
        request()
      } else if (e.id === 2 && kind === 'models') {
        models.push(...(e.result?.data || []))
        if (e.result?.nextCursor && models.length < 1000) request(e.result.nextCursor)
        else end({ models: normalizeModels(models, false) })
      } else if (e.id === 2) end({ skills: normalizeSkills(e.result?.data?.[0]?.skills || []) })
    })
    send(claude ? claudeHello : hello)
  })
}

export async function catalog(agent, cwd, kind, fresh = false) {
  const key = JSON.stringify([agent,cwd,agent === 'claude' ? 'init' : kind, process.env['AGENTROOM_' + agent.toUpperCase() + '_BIN']])
  let item = cache.get(key)
  if (fresh || !item || Date.now() - item.time > 180000) {
    if (cache.size > 64) cache.delete(cache.keys().next().value)
    item = { time: Date.now(), result: inspect(agent, cwd, kind) }
    cache.set(key, item)
  }
  try { return (await item.result)[kind] } catch (e) { cache.delete(key); throw e }
}

export function readSkills(agent, cwd, fresh) { return catalog(agent, cwd, 'skills', fresh) }

export async function validateChoice(agent, cwd, model, effort) {
  if (!model && !effort) return
  const list = await catalog(agent, cwd, 'models')
  const choice = model ? list.find(m => m.value === model) : list.find(m => m.default)
  check(choice, 'This model is not available. Refresh the model list.')
  check(!effort || choice.efforts.includes(effort), 'Choose an effort supported by this model.')
}
