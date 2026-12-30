import { $,names,esc } from './render.js'
import { avatar,icon } from './icons.js'
const n = value => value == null ? '—' : value.toLocaleString()
const percent = stats => stats?.window && stats.last ? Math.min(100,Math.round(1000*stats.last.total/stats.window)/10) : null
const line = (label,value) => '<div class="stat"><span>'+label+'</span><strong>'+value+'</strong></div>'
function metrics(stats,c) {
  const last=stats?.last
  const p=percent(stats)
  return '<section class="stats">' + (stats?.model?'<p class="hint">'+esc(stats.model)+'</p>':'')+line('Model context',last ? n(last.total) + ' / ' + n(stats.window) + ' tokens' : 'Awaiting usage data') +
    (p!=null ? '<progress max="100" value="'+p+'" aria-label="Context used"></progress><p class="hint">'+p+'% used at last model call · '+n(Math.max(0,stats.window-last.total))+' remaining</p>' :
    '<p class="hint">Context percentage needs both a reported token count and a model window size.</p>') +
    line('Turn input',n(stats?.input)) + line('Cached input included',n(stats?.cached)) +
    (stats?.written ? line('Cache writes included',n(stats.written)):'') + line('Turn output',n(stats?.output)) +
    (stats?.reasoning ? line('Reasoning tokens included',n(stats.reasoning)):'') +
    line('Turn total',n(stats?.total)) + line('Chat total · '+n(c.turns)+' recorded turns',n(c.cumulative)) + '</section>'
}
export function contextPanel({getState,api,post,show,toast}) {
  let current=''
  function draw(who) {
    const state=getState(), room=state.chat.id, c=state.contexts[who]
    if (!c) return
    current=who
    const b=c.breakdown
    const estimate=b.history+b.summary+b.tasks
    const engine=state.members?.find(m=>m.handle===who)?.engine || who
    const tabs=Object.keys(state.contexts).map(agent=>'<button type="button" class="plain" data-context="'+agent+'" aria-pressed="'+(agent===who)+'">'+avatar(agent,true)+names[agent]+'</button>').join('')
    show('Context & tokens','<div class="agent-tabs">'+tabs+'</div><div id="metrics"></div>'+
      '<div class="stats"><b>Next turn · ~'+n(estimate)+' room tokens</b>'+ line('Recent messages ('+c.count+')','~'+n(b.history))+
      line('Saved notes','~'+n(b.summary))+line('Shared tasks','~'+n(b.tasks))+
      '<p class="hint">About one token per four characters. The next request, images, instructions and tools are extra.</p>'+
      (c.compacted ? '<p class="hint">Compacted '+esc(new Date(c.compacted).toLocaleString())+'</p><button class="plain" type="button" id="restore">Restore recent history</button>':'')+
      '</div><div '+(['claude','codex'].includes(engine)?'':'hidden')+'><label class="box"><input id="delegation" type="checkbox" '+(c.delegation?'checked':'')+'>Allow native subagents</label>'+
      '<p class="hint">Applies on the next turn. Subagents share this account and may use more tokens.</p></div>'+
      (state.windows && engine==='codex' ? '<div><button type="button" class="plain" id="check-sandbox">Test Windows sandbox</button><p id="sandbox-result" class="hint" role="status"></p></div>':''),
      'Compact context',async()=>{
        const info=await api('context',{room,agent:who})
        if (!$('dialog').open || current!==who || !$('metrics')) return true
        show('Compact '+names[who],'<p>Review the local excerpts below. Only these notes and newer messages will be included with future requests to this agent. Tasks and original messages stay in the chat.</p>'+
          '<div><label for="summary">Notes to keep</label><textarea id="summary" name="summary" rows="9" maxlength="6000" placeholder="Decisions, files, remaining work…">'+esc(info.draft)+'</textarea>'+
          '<p class="hint" id="estimate"></p></div>','Save compact context',async data=>{
          await post('compact',{room,agent:who,latest:info.latest,summary:data.summary})
          toast(names[who]+' will use the new notes on its next turn.')
        })
        $('summary').oninput=()=>{ $('estimate').textContent='~'+n(Math.ceil([...$('summary').value].length/4))+' tokens in notes · Leave empty to start fresh.' }
        $('summary').oninput()
        return true
      })
    $('back').textContent='Done'
    $('fields').querySelectorAll('[data-context]').forEach(el=>el.onclick=()=>draw(el.dataset.context))
    $('delegation').onchange=async e=>{
      const el=e.target
      try { await post('delegation',{room,agent:who,enabled:el.checked}) }
      catch(err) {el.checked=!el.checked;toast(err.message)}
    }
    if ($('restore')) $('restore').onclick=async()=>{
      try {
        await post('compact',{room,agent:who,restore:true,latest:c.latest,summary:''})
        draw(who)
      } catch(err){toast(err.message)}
    }
    if ($('check-sandbox')) $('check-sandbox').onclick=async e=>{
      const el=e.target, result=$('sandbox-result')
      el.disabled=true
      result.textContent='Running an echo in the Codex sandbox…'
      try {
        const data=await api('sandbox',{room})
        result.textContent=data.ready?'Ready · Test command succeeded.':(data.error || 'Sandbox unavailable. Check Codex setup in a terminal.')
      } catch(err){ result.textContent=err.message }
      finally {el.disabled=false}
    }
    update()
  }
  function update() {
    const state=getState(), contexts=state.contexts
    const live=agent=>state.jobs.find(j=>j.agent===agent && j.room===state.chat.id && j.running)?.trace?.usage
    const usage=agent=>live(agent) || contexts[agent]?.used
    const labels=Object.keys(contexts).map(who=>{
      const p=percent(usage(who))
      return names[who]+' · '+(p==null?'Context unavailable':p+'% context used')+' · '+n(contexts[who].cumulative)+' tokens in this chat'
    })
    $('context').title=labels.join('\n')
    const totals=Object.keys(contexts).reduce((total,agent)=>total+contexts[agent].cumulative+(live(agent)?.total || 0),0)
    $('context-label').textContent=totals ? new Intl.NumberFormat(undefined,{notation:'compact',maximumFractionDigits:1}).format(totals)+' tokens' : 'Context'
    if ($('metrics') && contexts[current]) {
      const c=contexts[current], last=live(current)
      $('metrics').innerHTML=metrics(last || c.used,c)
    }
  }
  $('context').onclick=()=>draw(Object.keys(getState().contexts)[0])
  return {draw,update}
}
