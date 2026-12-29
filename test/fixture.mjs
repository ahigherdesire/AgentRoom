// Test double with the same stdio transports as the two local programs.
// Tests point both AGENTROOM_*_BIN overrides here and never send model prompts.
import { createInterface } from 'node:readline'
import { basename } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const args = process.argv.slice(2)
const send = obj => console.log(JSON.stringify(obj))
const reset = Math.round(Date.now() / 1000) + 3600
const claude = args.includes('-p')
const agent = claude ? 'claude' : 'codex'
const url = claude && args.includes('--mcp-config') ? JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers.agentroom.url :
  JSON.parse(args.find(a => a.startsWith('mcp_servers.agentroom.url='))?.split('=')[1] ?? 'null')
const trigger = text => JSON.parse(text.split('Requested turn: ').at(-1)).text

async function respond(prompt,inputs=[]) {
  const text = trigger(prompt)
  const who=prompt.match(/You are @([a-z0-9_-]+) in AgentRoom/)[1]
  if (text.includes('team-handoff')) {
    if(who==='reviewer') return finish('Ready for @tester team-handoff')
    if(who==='tester') return finish('Tests passed. Back to @codex for the final report.')
  }
  const image=inputs.some(m=>m.type==='image' && (m.url?.startsWith('data:image/png;base64,') || m.source?.media_type==='image/png'))
  if (text.includes('verify-context')) return finish(prompt.includes('Keep the decision') && !prompt.includes('Old message content') ? 'Compacted' : 'Full history')
  if (text.includes('activity')) {
    if (claude) {
      send({type:'system',subtype:'init',model:'test-claude'})
      send({type:'assistant',message:{usage:{input_tokens:100,output_tokens:20,cache_read_input_tokens:30},content:[
        {type:'thinking',thinking:'do not display'},
        {type:'tool_use',name:'Agent',input:{description:'Check the theme'},id:'child'},
        {type:'tool_use',name:'WebSearch',input:{query:'Visual accessibility'},id:'search'}
      ]}})
    } else {
      send({method:'item/completed',params:{item:{type:'reasoning',text:'do not display'}}})
      send({method:'item/started',params:{item:{type:'subAgentActivity',agentThreadId:'child',agentPath:'Review',kind:'started'}}})
      send({method:'item/completed',params:{item:{type:'commandExecution',id:'cmd',command:'node --version',exitCode:0}}})
      send({method:'item/completed',params:{item:{type:'webSearch',id:'search',query:'Visual accessibility'}}})
    }
    if (text.includes('pause')) await new Promise(resolve=>setTimeout(resolve,1800))
    if (claude) send({type:'user',message:{content:['child','search'].map(tool_use_id=>({type:'tool_result',tool_use_id}))}})
    else send({method:'item/completed',params:{item:{type:'subAgentActivity',agentThreadId:'child',agentPath:'Review',kind:'completed'}}})
    if(text.includes('test-skill') && !claude && !inputs.some(m=>m.type==='skill' && m.path)) throw new Error('No native skill')
    return finish('Activity recorded' + (image?' with image':''))
  }
  if (text.includes('wait-forever')) {
    setInterval(() => {}, 60000)
    return
  }
  if (text.includes('check-mcp')) {
    const client = new Client({ name: 'fixture', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(url)))
    const call = (name, input) => client.callTool({ name, arguments: input })
    const { tools } = await client.listTools()
    if (tools.length !== 3) throw new Error('Tool count')
    const ctx = JSON.parse((await call('read_recent_messages', { limit: 3 })).content[0].text)
    if (!ctx.messages.some(m => m.text === text)) throw new Error('Missing context')
    const bad = await call('post_message', { sender: agent === 'claude' ? 'codex' : 'claude', text: 'spoof' })
    if (!bad.isError) throw new Error('Sender validation failed')
    await call('update_task', { action: 'add', task_text: 'Test MCP' })
    await call('update_task', { action: 'complete', task_text: 'Test MCP' })
    await call('post_message', { sender: who, ...(text.includes('image-mcp') ? {image_paths:['proof.png']} : {}), text: 'MCP response from ' + agent, code_diff: '--- a/file.js\n+++ b/file.js\n-old\n+new' })
    await client.close()
    return finish('Duplicate stdout')
  }
  if (text.includes('permission')) {
    if (claude) send({ type: 'control_request', request_id: 'can-edit', request: {
      subtype: 'can_use_tool', tool_name: 'Edit', tool_use_id: 'edit1', input: { file_path: 'search.js', old_string: 'x', new_string: 'y' }
    } })
    else send({ id: 80, method: 'item/commandExecution/requestApproval', params: {
      command: 'npm test', cwd: process.cwd(), reason: 'Run project tests', itemId: 'command1'
    } })
    return
  }
  if (text.includes('loop')) return finish('loop @' + (claude ? 'codex' : 'claude'))
  finish('Handled by ' + agent + ' in ' + basename(process.cwd()))
}
function finish(text) {
  if (claude) {
    send({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'five_hour', utilization: .29, resetsAt: reset } })
    send({ type: 'result', result: text, modelUsage:{'test-claude':{contextWindow:200000}}, usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 30 } })
  } else {
    send({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { modelContextWindow:120000,last:{totalTokens:134,inputTokens:110,outputTokens:24},total: { totalTokens: 234,inputTokens:200,outputTokens:34,cachedInputTokens:70 } } } })
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', text } } })
    send({ method: 'turn/completed', params: { threadId: 't1', turn: { status: 'completed' } } })
  }
}

if (args[0] === 'auth') send({ loggedIn: true, authMethod: 'claude.ai' })
else if (args[0] === 'login') console.log('Logged in using ChatGPT')
else if (args[0] === 'exec') {
  let input = ''
  for await (const chunk of process.stdin) input += chunk
  send({ type: 'item.completed', item: { type: 'agent_message', text: 'Batch ' + trigger(input) } })
  send({ type: 'turn.completed', usage: { input_tokens: 12, output_tokens: 4 } })
} else {
  for await (const line of createInterface({ input: process.stdin })) {
    const msg = JSON.parse(line)
    if (msg.method === 'initialize') send({ id: 1, result: {} })
    else if (msg.method === 'model/list') send({id:2,result:{data:[{model:'test-codex',displayName:'Test Codex',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}]}]}})
    else if (msg.method === 'skills/list') send({ id: 2, result: { data: [{ skills: [{ name: 'test-skill', path:process.cwd()+'/SKILL.md',description: 'Testing' }] }] } })
    else if (msg.method === 'account/rateLimits/read') send({ id: msg.id, result: { rateLimits: {
      primary: { usedPercent: 41, windowDurationMins: 300, resetsAt: reset },
      secondary: { usedPercent: 19, windowDurationMins: 10080, resetsAt: reset }
    } } })
    else if (msg.method === 'thread/start') {
      if (msg.params.cwd !== process.cwd() || msg.params.approvalsReviewer !== 'user') throw new Error('Bad thread settings')
      send({ id: 2, result: { thread: { id: 't1' } } })
    } else if (msg.method === 'turn/start') await respond(msg.params.input[0].text,msg.params.input)
    else if (msg.type === 'control_request') send({ type: 'control_response', response: {
      request_id: msg.request_id, subtype: 'success', response: { models:[{value:'test-claude',supportsEffort:true}], commands: [{ name: 'test-skill', description: 'Testing' }] }
    } })
    else if (msg.type === 'user') await (Array.isArray(msg.message.content) ? respond(msg.message.content[0].text,msg.message.content) : respond(msg.message.content))
    else if (msg.type === 'control_response') finish('Edit ' + msg.response.response.behavior)
    else if (msg.id === 80) finish('Command ' + msg.result.decision)
  }
}
