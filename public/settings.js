import { $, esc, names } from './render.js'
import { icon, avatar } from './icons.js'
import { providerFor } from './providers.js'

const nice = name => ({ xhigh:'Extra high', max:'Max', '':'Auto' })[name] || name.charAt(0).toUpperCase()+name.slice(1)
const short = model => model.replace(/^gpt-/,'GPT-').replace(/^claude-/,'').replaceAll('_',' ')
export function choiceButtons(state) {
  const agents = state.chat.mode === 'both' ? ['claude','codex'] : [state.chat.mode]
  return agents.map(who => {
    const { effort } = state.settings[who]
    const model=state.settings[who].model || providerFor(state,who)?.model
    const label = [model ? nice(short(model)) : names[who], effort && nice(effort)].filter(Boolean).join(' · ')
    return '<button type="button" class="choice" data-model="' + who + '" aria-label="' + names[who] +
      ' model and effort" title="' + esc(label) + ' · Choose model and effort">' + avatar(who,true) + '<span class="ellipsis">' +
      esc(label) + '</span>' + icon('down',14) + '</button>'
  }).join('')
}

export function settings({ api,post,getState,show,toast,providers }) {
  async function model(who, fresh = false) {
    const state = getState(), room = state.chat.id
    const remote=providerFor(state,who)
    if(remote) return providers.choose(who,remote)
    const current = state.settings[who]
    const engine=state.members?.find(m=>m.handle===who)?.engine || who
    show('Model & effort','<div id="model-fields"><div class="detail-title">' + avatar(who) + '<b>' + names[who] +
      '</b><button type="button" id="reset-models" class="icon push" aria-label="Refresh models" title="Refresh models">' +
      icon('refresh',16) + '</button></div><div id="model-options"><p>Reading the CLI model list…</p></div></div>','Save for chat',async data=>{
      await post('choice',{room,agent:who,model:data.model || '',effort:data.effort || ''})
      toast('Saved for the next ' + names[who] + ' turn.')
    })
    const container = $('model-options')
    $('reset-models').onclick = () => model(who,true)
    $('submit').disabled = true
    try {
      const { models } = await api('models',{ room,agent:who,fresh })
      if (!container.isConnected || !models.length) throw new Error('No models reported. Check the CLI login and try again.')
      const base = models.find(m=>m.default)
      container.innerHTML = '<label for="model-select">Model</label><select id="model-select" name="model">' +
        '<option value="">CLI default' + (base ? ' · ' + esc(base.resolved || base.title) : '') + '</option>' +
        models.filter(m=>m.value).map(m=>'<option value="' + esc(m.value) + '">' + esc(m.title) +
        (engine==='claude' && m.resolved !== m.value ? ' · ' + esc(m.resolved) : '') + '</option>').join('') +
        '</select><div id="efforts"></div><p class="hint">Applies to this chat. Higher effort can take longer and use more of your plan.</p>'
      const select = $('model-select')
      if (models.some(m=>m.value===current.model)) select.value = current.model
      function refreshEfforts() {
        const m = select.value ? models.find(m=>m.value===select.value) : base
        const choices = ['',...(m?.efforts || [])]
        const value = choices.includes(current.effort) ? current.effort : ''
        $('efforts').innerHTML = '<fieldset><legend>Effort</legend><div class="levels">' + choices.map(e =>
          '<label><input type="radio" value="' + esc(e) + '" name="effort"' + (e === value ? ' checked' : '') + '>' +
            esc(nice(e)) + '</label>').join('') + '</div></fieldset>' + (m?.defaultEffort ?
              '<p class="hint">Model default · ' + esc(nice(m.defaultEffort)) + '</p>' : '')
      }
      select.onchange = refreshEfforts
      refreshEfforts()
      $('submit').disabled = false
    } catch(e) { container.textContent = e.message }
  }

  function servers() {
    const {chat,connectors} = getState()
    const controls = (s,action,label,style='')=>'<button type="button" class="plain ' + style + '" data-server="' + s.id + '" data-do="' + action + '">' + label + '</button>'
    const list = connectors.map(s=>'<section class="connector"><header>' + icon(s.type==='http'?'globe':'terminal',18) +
      '<b class="ellipsis">' + esc(s.name) + '</b><span class="status ' + (s.enabled?'online':'') + '">' +
      (s.enabled?'Enabled':'Disabled') + '</span></header><div class="fine">' + (s.target==='both'?'Both agents':names[s.target]) + ' · ' +
      (s.type==='http'?'HTTP':'Stdio') + (s.inspected ? ' · Last checked ' + esc(new Date(s.inspected.time).toLocaleTimeString()) : '') +
      '</div>' + (s.inspected ? '<details><summary>' + icon('right',14) + s.inspected.tools.length + ' tools</summary>' +
      s.inspected.tools.map(t=>'<p><code>' + esc(t.name) + '</code> ' + esc(t.description) + '</p>').join('') + '</details>' : '') +
      '<div>' + controls(s,'edit','Edit') + controls(s,'test','Test') + controls(s,s.enabled?'disable':'enable',s.enabled?'Disable':'Enable') +
      controls(s,'remove','Remove','remove') + '</div></section>').join('')
    show('MCP servers','<p>Connections for <strong>' + esc(chat.name) + '</strong> are shared by its chats. Each agent connects at the start of its turn.</p>' +
      '<section class="connector"><header>' + icon('mcp',19) + '<b>AgentRoom</b><span class="status online">Built in</span></header>' +
      '<details><summary>' + icon('right',14) + '3 tools</summary><p><code>post_message</code> · Share messages and images</p><p><code>read_recent_messages</code> · Read context</p><p><code>update_task</code> · Update the board</p></details></section>' +
      list + '<p class="hint">Servers already configured in a CLI keep their native settings. This panel manages project connections added through AgentRoom.</p>', 'Add server',async()=>{ editor(); return true })
    $('back').textContent = 'Done'
    for (const button of $('fields').querySelectorAll('[data-do]')) {
      button.onclick = async () => {
        const id = button.dataset.server, action = button.dataset.do
        const server = connectors.find(s=>s.id===id)
        if (action==='edit') return editor(server)
        if (action==='remove' && !confirm('Remove ' + server.name + ' from this project?')) return
        if (['enable','test'].includes(action) && server.type==='stdio' &&
          !confirm('Start this local server to check its tools?\n\n' + server.command + '\n' + JSON.stringify(server.args))) return
        button.disabled = true
        const previous = button.textContent
        button.textContent = 'Working…'
        try {
          await post('connector/action',{ room:chat.id,id,action })
          if (button.isConnected && $('dialog').open) servers()
        } catch(e) {
          const error = $('dialog').querySelector('.error')
          error.hidden = false
          error.textContent = e.message
        } finally { button.disabled=false;button.textContent=previous }
      }
    }
  }
  function editor(s={name:'',target:'both',type:'http',args:[],env:[],enabled:true}) {
    const room = getState().chat.id
    const fields = '<div><label for="server-name">Server name</label><input autocomplete="off" id="server-name" name="name" placeholder="docs…" value="' +
      esc(s.name) + '" required pattern="[A-Za-z][A-Za-z0-9_\\-]{0,45}"></div>' +
      '<div class="server-pair"><div><label for="transport">Transport</label><select id="transport" name="type"><option value="http">Streamable HTTP</option><option value="stdio">Local stdio</option></select></div>' +
      '<div><label for="target">Use with</label><select id="target" name="target"><option value="both">Both agents</option><option value="claude">Claude Code</option><option value="codex">Codex CLI</option></select></div></div>' +
      '<fieldset id="http-fields"><label for="endpoint">Server URL</label><input name="url" id="endpoint" type="url" placeholder="https://example.org/mcp" autocomplete="off" value="' + esc(s.url) + '" required>' +
      '<label for="token-var">Bearer token environment variable <span class="fine">Optional</span></label><input id="token-var" name="token" autocomplete="off" value="' + esc(s.token) +
      '" placeholder="DOCS_TOKEN…" spellcheck="false"><p class="hint">Use a variable name from the environment that started AgentRoom. Keep secrets out of the form.</p></fieldset>' +
      '<fieldset id="stdio-fields"><label for="executable">Command or absolute executable path</label><input id="executable" name="command" placeholder="npx…" autocomplete="off" value="' + esc(s.command) + '" required>' +
      '<label for="arguments">Arguments <span class="fine">One per line, no shell quoting</span></label><textarea id="arguments" name="args" spellcheck="false" rows="3" placeholder="-y&#10;@modelcontextprotocol/server-filesystem&#10;C:\\Projects\\notes">' + esc(s.args.join('\n')) +
      '</textarea><label for="server-env">Environment variable names</label><input id="server-env" name="env" autocomplete="off" value="' + esc(s.env.join(', ')) + '" placeholder="MY_TOKEN, MY_REGION…">' +
      '<p class="hint">Connecting starts this program with your OS permissions. Use only trusted commands.</p></fieldset>' +
      '<div><label class="box"><input type="checkbox" name="enabled"' + (s.enabled?' checked':'') + '>Test and enable this server</label>' +
      '<label class="box"><input type="checkbox" name="trusted" required>I trust this server with project data.</label></div>'
    show(s.id?'Edit MCP server':'Add MCP server',fields,'Save',async data=>{
      const config = { name:data.name,type:data.type,target:data.target,url:data.url,token:data.token,command:data.command,
        args:data.args ? data.args.split(/\r?\n/).filter(Boolean):[],env:(data.env || '').split(/[\s,]+/).filter(Boolean) }
      const button = $('submit')
      button.textContent = data.enabled ? 'Connecting…' : 'Saving…'
      try {
        await post('connector/save',{room,id:s.id,config,enabled:!!data.enabled,trusted:!!data.trusted})
        if (button.isConnected && $('dialog').open && $('server-name')) servers()
      } finally { if ($('server-name')) button.textContent='Save' }
      return true
    })
    $('transport').value=s.type
    $('target').value=s.target
    $('transport').onchange=()=>{
      for (const key of ['http','stdio']) {
        const group=$(key + '-fields')
        group.disabled=group.hidden=$('transport').value!==key
      }
    }
    $('transport').onchange()
  }
  return { model,servers }
}
