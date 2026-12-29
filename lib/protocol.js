import { observe, tokenStats } from './context.js'
import { codexLimits, claudeLimits } from './usage.js'

export const hello = { method: 'initialize', id: 1, params: {
  clientInfo: { name: 'agentroom', title: 'AgentRoom', version: '1.0.0' }, capabilities: {}
} }
export const claudeHello = { type: 'control_request', request_id: 'init', request: { subtype: 'initialize', hooks: {} } }
export const claudeArgs = ['-p','--output-format','stream-json','--input-format','stream-json','--verbose',
  '--permission-mode','default','--permission-prompt-tool','stdio']

function questions(list) {
  return (list || []).map(q => ({
    id: q.id || q.question, text: q.question, options: (q.options || []).map(o => o.label), secret: !!q.isSecret
  }))
}

function claudeProtocol(ctx) {
  const { job, send, finish, prompt, db, cwd } = ctx
  let started = false, last
  send(claudeHello)
  return e => {
    if (e.type === 'assistant' || e.type === 'user') job.log.claude(e)
    if (e.type === 'assistant' && !e.parent_tool_use_id && e.message?.usage) {
      last = tokenStats(e.message.usage,true)
      observe(job,last,last)
    }
    if (e.type === 'system' && ['task_started','task_notification','task_progress'].includes(e.subtype)) job.log.task(e)
    if (e.type === 'system' && e.subtype === 'init' && e.model) job.log.choice.actual = e.model
    if (e.type === 'control_response' && e.response?.request_id === 'init' && !started) {
      if (e.response.subtype !== 'success') return finish({ error: e.response.error || 'Claude initialization failed.' })
      started = true
      const content = ctx.images.length ? [{ type:'text', text:prompt },...ctx.images.map(file=>({
        type:'image', source:{ type:'base64',media_type:file.mime,data:file.data }
      }))] : prompt
      send({ type: 'user', session_id: '', parent_tool_use_id: null, message: { role: 'user', content } })
    } else if (e.type === 'control_cancel_request') {
      job.clear(e.request_id)
    } else if (e.type === 'control_request') {
      const r = e.request
      const respond = response => send({ type: 'control_response', response: { request_id: e.request_id, ...response } })
      if (r?.subtype !== 'can_use_tool') {
        respond({ subtype: 'error', error: 'Unsupported control request.' })
        return
      }
      const input = r.input || {}
      const qs = r.tool_name === 'AskUserQuestion' ? questions(input.questions) : []
      job.ask(e.request_id, {
        title: r.tool_name, cwd, reason: r.description || r.decision_reason || '',
        details: qs.length ? '' : JSON.stringify(input, null, 2), questions: qs
      }, (allow, answers) => {
        const updatedInput = qs.length ? { ...input, answers: Object.fromEntries(qs.map((q,i) => [q.text, answers[i]])) } : input
        respond({ subtype: 'success', response: allow
          ? { behavior: 'allow', updatedInput, toolUseID: r.tool_use_id }
          : { behavior: 'deny', message: 'The human declined this request.', toolUseID: r.tool_use_id } })
      })
    } else if (e.type === 'assistant') {
      const tool = e.message?.content?.find(c => c.type === 'tool_use')
      if (tool) job.progress('Using ' + (tool.name === 'Skill' ? tool.input?.skill || 'a skill' : tool.name))
    } else if (e.type === 'user') job.progress('')
    else if (e.type === 'rate_limit_event' || e.rate_limits) claudeLimits(db, e)
    if (e.type === 'result') {
      const stats = tokenStats(e.usage,true) || last
      const modelUsage = e.modelUsage || {}
      const usage = modelUsage[job.log.choice.actual] || Object.values(modelUsage)[0]
      observe(job,stats,last,usage?.contextWindow)
      const tokens = stats?.total || 0
      finish(e.is_error
        ? { error: e.result || e.errors?.join(' ') || 'Claude Code could not complete this turn.' }
        : { text: e.result, tokens })
    }
  }
}

function codexRequest(job, e, items, send, cwd) {
  const { method, params: p, id } = e
  const item = items.get(p?.itemId) || {}
  const respond = result => send({ id, result })
  const ask = (title, details, callback, qs = [], scope = 'once') => job.ask(id, {
    title, details, reason: p.reason || '', cwd: p.cwd || cwd, questions: qs, scope
  }, callback)
  const decide = allowed => respond({ decision: allowed ? 'accept' : 'decline' })
  switch (method) {
    case 'item/commandExecution/requestApproval': {
      if (p.availableDecisions?.length && !p.availableDecisions.includes('accept')) {
        respond({ decision: p.availableDecisions.includes('decline') ? 'decline' : 'cancel' })
        return
      }
      const net = p.networkApprovalContext
      const command = p.command || item.command
      const details = [net && JSON.stringify(net, null, 2), command,
        p.additionalPermissions && JSON.stringify(p.additionalPermissions, null, 2)].filter(Boolean).join('\n')
      if (!details) return decide(false)
      return ask(net ? 'Network access' : 'Run command', details, decide)
    }
    case 'item/fileChange/requestApproval':
      return ask('File changes', JSON.stringify({ changes: item.changes, grantRoot: p.grantRoot }, null, 2), decide)
    case 'item/permissions/requestApproval':
      return ask('Additional permissions', JSON.stringify(p.permissions, null, 2),
        allow => respond({ permissions: allow ? p.permissions : {}, scope: 'turn' }), [], 'turn')
    case 'item/tool/requestUserInput':
    case 'tool/requestUserInput': {
      const qs = questions(p.questions)
      return ask('Question', '', (allow, answers) => respond({
        answers: Object.fromEntries(qs.map((q,i) => [q.id, { answers: allow ? [answers[i]] : [] }]))
      }), qs)
    }
    case 'mcpServer/elicitation/request': {
      if (p.mode === 'url' || Object.keys(p.requestedSchema?.properties || {}).length) {
        respond({ action: 'decline', content: null })
        return
      }
      return ask('Confirm ' + p.serverName, p.message, allow =>
        respond({ action: allow ? 'accept' : 'decline', content: allow ? {} : null }))
    }
    default: send({ id, error: { code: -32601, message: 'Unsupported request. No permissions granted.' } })
  }
}

function codexProtocol(ctx) {
  const { job, send, finish, prompt, db, cwd, search } = ctx
  const items = new Map()
  let threadId, text = '', diff = '', tokens = 0
  send(hello)
  return e => {
    const { method, params: p, result, error, id } = e
    if (method && id != null) return codexRequest(job, e, items, send, cwd)
    if (error) return finish({ error: error.message || 'Codex request failed.' })
    if (id === 1 && result) {
      send({ method: 'initialized', params: {} })
      send({ id: 2, method: 'thread/start', params: {
        ...(ctx.choice.model ? {model:ctx.choice.model} : {}),
        cwd, ephemeral: true, approvalPolicy: 'on-request', approvalsReviewer: 'user',
        sandbox: 'workspace-write', config: search === 'default' ? {} : { web_search: search }
      } })
    } else if (id === 2 && result) {
      threadId = result.thread.id
      if (result.model) job.log.choice.actual = result.model
      const input = [{ type:'text', text:prompt, text_elements:[] }]
      if (ctx.skill?.path) input.push({ type:'skill', name:ctx.skill.name, path:ctx.skill.path })
      for (const file of ctx.images) input.push({ type:'image',url:'data:' + file.mime + ';base64,' + file.data })
      send({ id: 3, method: 'turn/start', params: {
        ...(ctx.choice.model ? {model:ctx.choice.model} : {}),
        ...(ctx.choice.effort ? {effort:ctx.choice.effort} : {}),
        threadId, input
      } })
    } else if (method === 'serverRequest/resolved') job.clear(p.requestId)
    else if (method === 'account/rateLimits/updated') codexLimits(db, p)
    else if (method === 'thread/tokenUsage/updated' && (!p.threadId || p.threadId === threadId)) {
      const u = p.tokenUsage
      tokens = u?.total?.totalTokens ?? tokens
      observe(job,tokenStats(u?.total),tokenStats(u?.last),u?.modelContextWindow)
    }
    else if (p?.threadId && p.threadId !== threadId) {
      if (method === 'turn/completed') job.log.child(p.threadId,'',p.turn.status === 'completed' ? 'done' : 'failed')
      else if (method === 'turn/started') job.log.child(p.threadId)
    }
    else if (method === 'turn/diff/updated') diff = p.diff || ''
    else if (method === 'item/started') {
      const item = p.item
      job.log.codex(item,false)
      items.set(item.id, item)
      const label = {
        webSearch: 'Searching the web', fileChange: 'Editing files',
        commandExecution: 'Running a command', mcpToolCall: 'Using ' + item.tool,
        imageView: 'Reading an image'
      }[item.type]
      if (label) job.progress(label)
    } else if (method === 'item/completed') {
      const item = p.item
      job.log.codex(item,true)
      items.delete(item.id)
      if (item.type === 'agentMessage' && item.phase !== 'commentary' && item.text) text = item.text
      job.progress('')
    } else if (method === 'turn/completed' && p.threadId === threadId) {
      if (p.turn.status !== 'completed') finish({ error: p.turn.error?.message || 'Codex turn ' + p.turn.status })
      else finish({ text, tokens, diff: diff.length <= 120000 ? diff : '' })
    }
  }
}

export function protocol(context) {
  return context.job.engine === 'claude' ? claudeProtocol(context) : codexProtocol(context)
}
