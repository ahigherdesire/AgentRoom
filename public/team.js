import { $,esc,names } from './render.js'
import { avatar,icon } from './icons.js'

export function groupMembers({getState,show,post,toast,preferences,contexts,mention}) {
  function team() {
    const {chat,members,jobs,settings}=getState()
    const people=[{handle:'claude',engine:'claude',active:1},{handle:'codex',engine:'codex',active:1},...(members||[])]
    const row=m=>{
      const who=m.handle
      const job=jobs.find(j=>j.room===chat.id && j.agent===who)
      const status=!m.active?'Paused':job?.waiting?'Needs approval':job?.running?'Working':job?'Queued':''
      const detail=[names[m.engine],settings[who]?.model,settings[who]?.effort].filter(Boolean).map(esc).join(' · ')
      const action=(key,label)=>'<button type="button" class="plain" data-who="'+who+'" data-action="'+key+'">'+label+'</button>'
      return '<section class="person-row"><header>'+avatar(who,true)+'<div class="ellipsis"><b>@'+who+'</b><div class="fine ellipsis">'+detail+'</div></div>'+
        (status?'<span class="status '+(job?'busy':'')+'">'+status+'</span>':'')+'</header>'+
        (m.role?'<p>'+esc(m.role)+'</p>':'')+'<div class="person-actions">'+
        (m.active?action('ping','Mention')+action('model','Model & effort')+action('context','Context'):'')+
        (m.role?action('edit','Edit role')+action('toggle',m.active?'Pause':'Resume'):'')+'</div></section>'
    }
    show('Group members','<p>Use <b>@all</b> for every active agent, or <b>@both</b> for Claude Code and Codex CLI. Each turn counts toward the room limit.</p>'+
      '<div class="people-list">'+people.map(row).join('')+'</div>', 'Add teammate',async()=>{ editor();return true })
    $('back').textContent='Done'
    $('fields').querySelectorAll('[data-action]').forEach(el=>el.onclick=async()=>{
      const {action,who}=el.dataset
      const member=people.find(m=>m.handle===who)
      if(action==='ping') {
        $('dialog').close()
        mention(who)
      }
      if(action==='model') preferences.model(who)
      if(action==='context') contexts.draw(who)
      if(action==='edit') editor(member)
      if(action==='toggle') {
        try {
          await post('member',{room:chat.id,...member,edit:true,active:!member.active})
          if($('dialog').open) team()
        }catch(e){error(e)}
      }
    })
  }
  function error(e) {
    const box=$('dialog').querySelector('.error')
    box.textContent=e.message
    box.hidden=false
  }
  function editor(member) {
    const chat=getState().chat
    const presets={
      reviewer:'Review the implementation, run relevant tests, and flag regressions with file references. Tag the implementer if a fix is needed.',
      designer:'Own interface design, layout, typography and accessibility. Check the work at desktop and phone sizes.',
      tester:'Run tests, reproduce bugs and report concrete failures. Tag the responsible teammate to fix each issue.'
    }
    const engine=member?.engine || 'codex'
    const engines=['claude','codex',...getState().providers.filter(p=>p.ready).map(p=>p.id)]
    const choices=engines.map(a=>'<label><input type="radio" name="engine" value="'+a+'" '+(a===engine?'checked':'')+'>'+avatar(a,true)+names[a]+'</label>').join('')
    show(member?'Edit teammate':'Add teammate',
      (member?'':'<div class="presets">'+Object.keys(presets).map(name=>'<button class="plain" type="button" data-preset="'+name+'">'+name+'</button>').join('')+'</div>')+
      '<div><label for="handle">Chat handle</label><div class="handle">'+icon('at',17)+'<input required id="handle" name="handle" maxlength="24" placeholder="reviewer" autocomplete="off" pattern="[A-Za-z][A-Za-z0-9_\\-]{0,23}" value="'+(member?.handle || '')+'" '+(member?'readonly':'')+'></div></div>'+
      (!member?'<fieldset><legend>Run with</legend><div class="modes engines">'+choices+'</div></fieldset>':'')+
      '<div><label for="role">Role and instructions</label><textarea name="role" id="role" required maxlength="1800" rows="4" placeholder="What should this teammate own?">'+esc(member?.role)+'</textarea></div>'+
      (!member?'<div><label for="first-task">First task <span class="fine">Optional</span></label><textarea name="assignment" id="first-task" rows="2" maxlength="8000" placeholder="Send a task now, or mention them later…"></textarea></div>':'')+
      '<p class="hint">Each teammate uses its selected account. API turns send chat context to the provider and may incur charges. You can set a separate model and effort in Group members.</p>',
      member?'Save role':'Add teammate',async data=>{
        const {handle}=await post('member',{room:chat.id,handle:data.handle,engine:member?.engine || data.engine,role:data.role,edit:!!member,active:member?!!member.active:true})
        if (data.assignment?.trim()) {
          const text='@'+handle+' '+data.assignment.trim()
          try {await post('send',{room:chat.id,client:crypto.randomUUID(),text})}
          catch(e){
            const input=$('message')
            input.value=text+(input.value?'\n'+input.value:'')
            input.dispatchEvent(new Event('input'))
            toast('Teammate added. '+e.message)
            return
          }
        }
        toast(member?'Role updated.':'@'+handle+' joined the group.')
      })
    for (const radio of $('fields').querySelectorAll('[name=engine]')) radio.onchange=()=>{
      if (['claude','codex'].includes(radio.value)) return
      if (!$('handle').value) $('handle').value=radio.value
      if (!$('role').value) $('role').value='Help with the project and review changes when asked.'
    }
    for (const b of $('fields').querySelectorAll('[data-preset]')) b.onclick=()=>{
      $('handle').value=b.dataset.preset
      $('role').value=presets[b.dataset.preset]
      $('first-task').focus()
    }
  }
  $('team').onclick=$('manage-team').onclick=team
  return {team,editor}
}
