// Only retain displayable tool metadata and public agent comments. Never ingest
// reasoning items, tool payloads, raw output, file contents or hidden text blocks.
export function display(value, size = 720) {
  return String(value ?? '')
    .replace(/(Bearer\s+|(?:password|passwd|token|api[-_]?key|secret|authorization)\s*[:= ]\s*["']?)[^\s"']+/gi,'$1[redacted]')
    .replace(/sk-[\w-]{10,}|\/mcp\/[a-f\d]{40,}/gi,'[redacted]')
    .replace(/(https?:\/\/[^\s?#]+)[?#][^\s]+/gi, '$1')
    .trim().slice(0,size)
}

function activityForCodex(item) {
  if (!item) return
  switch (item.type) {
    case 'agentMessage':
      if (item.phase === 'commentary' && item.text) return ['note',item.text]
      break
    case 'commandExecution':
    case 'command_execution': {
      const action = item.commandActions?.length === 1 ? item.commandActions[0] : null
      if (action?.type === 'read') return ['read',action.name || action.path,item.command]
      return ['command',item.command,item.cwd]
    }
    case 'webSearch':
    case 'web_search': return ['search',item.query || item.action?.query || item.action?.url || item.action?.queries?.join(' · ') || 'Web search']
    case 'fileChange':
    case 'file_change': return ['edit',(item.changes || []).map(c => c.path).join(', ') || 'Project files']
    case 'imageView': return ['read',item.path]
    case 'mcpToolCall':
    case 'mcp_tool_call': return ['tool',[item.server,item.tool].filter(Boolean).join(' / ')]
    case 'dynamicToolCall': return ['tool',item.tool]
  }
}

function activityForClaude(block) {
  const input = block.input || {}
  switch (block.name) {
    case 'Agent':
    case 'Task': return ['child',input.description || input.subagent_type || 'Subagent',input.subagent_type]
    case 'Bash':
    case 'PowerShell': return ['command',input.command,input.description]
    case 'Read': return ['read',input.file_path]
    case 'Glob':
    case 'Grep': return ['find',input.pattern,input.path]
    case 'Edit':
    case 'Write':
    case 'MultiEdit':
    case 'NotebookEdit': return ['edit',input.file_path || input.notebook_path]
    case 'WebSearch': return ['search',input.query]
    case 'WebFetch': return ['web',input.url]
    case 'Skill': return ['skill',input.skill]
    default: return ['tool',block.name?.replace(/^mcp__/,'').replaceAll('__',' / ')]
  }
}

export class Activity {
  events = []
  open = new Map()
  constructor(choice, notify) {
    this.choice = choice
    this.notify = notify
  }
  snapshot() {
    return { ...this.choice, events: this.events }
  }
  begin(id, row) {
    if (!row || this.open.has(id)) return
    const [kind, label, detail] = row
    if (!label) return
    const entry = { kind, label: display(label,kind === 'command' ? 1600 : 600), detail: display(detail,400),
      time: Date.now(), status: kind === 'note' ? 'done' : 'running' }
    this.events.push(entry)
    if (this.events.length > 120) this.events.shift()
    if (entry.status === 'running') this.open.set(id,entry)
    this.notify()
  }
  complete(id, status = 'done', code, duration) {
    const entry = this.open.get(id)
    if (!entry) return
    entry.status = status
    entry.ms = Math.max(0,Number(duration) || Date.now() - entry.time)
    if (Number.isInteger(code)) entry.code = code
    this.open.delete(id)
    this.notify()
  }
  children = new Map()
  child(id,label='',state='running',detail='') {
    if (!id) return
    const key = 'child-' + id
    if (!this.children.has(key)) {
      const name = label || 'Subagent ' + (this.children.size + 1)
      this.begin(key,['child',name,detail])
      this.children.set(key,this.open.get(key))
    }
    const entry = this.children.get(key)
    if (entry && label) entry.label = display(label,160)
    if (state !== 'running') this.complete(key,state)
  }
  task(event) {
    const id = event.tool_use_id || event.task_id
    if (!id) return
    const finished = event.subtype === 'task_notification'
    const status = event.status === 'completed' ? 'done' : event.status === 'stopped' ? 'stopped' : 'failed'
    if (this.open.has(id)) {
      if (finished) this.complete(id,status)
    } else if (event.task_type === 'local_agent' || this.children.has('child-'+id)) {
      this.child(id,event.description,finished ? status : 'running')
    }
  }
  codex(item, finished) {
    if (item?.type === 'subAgentActivity') {
      const status = {completed:'done',interrupted:'stopped'}[item.kind]
      this.child(item.agentThreadId,item.agentPath,status,item.model)
      return
    }
    if (item?.type === 'collabAgentToolCall' || item?.type === 'collab_tool_call') {
      const states = item.agentsStates || item.agents_states || {}
      for (const id of new Set([...(item.receiverThreadIds || item.receiver_thread_ids || []),...Object.keys(states)])) {
        const state = states[id]?.status
        const status = {completed:'done',errored:'failed',interrupted:'stopped',shutdown:'stopped',notFound:'failed'}[state]
        this.child(id,'',status,item.model)
      }
      return
    }
    const row = activityForCodex(item)
    if (!row || (row[0] === 'note' && !finished)) return
    const id = item.id
    if (!this.open.has(id)) this.begin(id,row)
    if (finished) {
      const code = item.exitCode ?? item.exit_code
      const failed = item.status === 'failed' || item.status === 'declined' || item.success === false || !!item.error || !!code
      if (this.open.has(id) && row[1]) this.open.get(id).label = display(row[1],row[0] === 'command' ? 1600 : 600)
      this.complete(id,failed ? 'failed' : 'done',code,item.durationMs)
    }
  }
  claude(event) {
    const content = event.message?.content
    if (!Array.isArray(content)) return
    const withTool = content.some(b => b.type === 'tool_use')
    for (const b of content) {
      if (event.type === 'assistant' && b.type === 'text' && withTool && !event.parent_tool_use_id) {
        this.begin(null,['note',b.text])
      } else if (event.type === 'assistant' && b.type === 'tool_use') this.begin(b.id,activityForClaude(b))
      else if (event.type === 'user' && b.type === 'tool_result') this.complete(b.tool_use_id,b.is_error ? 'failed' : 'done')
    }
  }
  finish(state) {
    for (const id of this.open.keys()) this.complete(id,state)
    return this.snapshot()
  }
}
