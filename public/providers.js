import { $,esc,names } from './render.js'
import { avatar,icon } from './icons.js'

export function providerFor(state, who) {
  const engine=state.members.find(m=>m.handle===who)?.engine || who
  return state.providers?.find(p=>p.id===engine)
}

const tag=p=>p.type==='deepseek'?'DeepSeek':new URL(p.base).host
const defaults=['deepseek-flash','deepseek-v4-pro']
const ids=list=>list.map(m=>'<option value="'+esc(m)+'"></option>').join('')
export function apiModels({getState,api,post,show,toast}) {
  const button=$('providers')
  const list=()=>{
    const {providers}=getState()
    if (!providers?.length) return edit()
    const cards=providers.map(p=>'<button type="button" data-profile="'+p.id+'" class="profile">'+avatar(p.id,true)+
      '<span class="ellipsis"><b>@'+p.id+'</b><span class="fine ellipsis">'+esc(tag(p)+' · '+p.model)+'</span></span>'+
      '<span class="push fine">'+(p.ready?'Edit':'Reconnect')+'</span>'+icon('right',15)+'</button>').join('')
    show('API models','<div class="profiles">'+cards+'</div>'+
      '<p class="hint">Choose a model in New chat, or add one from Group members. API usage is billed by the provider.</p>',
      'Add model',async()=>{edit();return true})
    $('back').textContent='Done'
    for(const card of document.querySelectorAll('[data-profile]')) card.onclick=()=>edit(providers.find(p=>p.id===card.dataset.profile))
  }
  button.onclick=list
  $('dialog').addEventListener('close',()=>{ if ($('api-secret')) $('api-secret').value='' })

  function edit(p) {
    const windows=getState().windows
    const deep=!p || p.type==='deepseek'
    const existing=p?.ready && ['windows','session'].includes(p.auth)
    show(p?'Edit API model':'Add API model',
      '<div class="types"><button type="button" id="preset-deep" '+(p&&!deep?'disabled':'')+'><img src="/vendor/deepseek.svg" alt="">DeepSeek</button>'+
      '<button type="button" id="preset-api" '+(p&&deep?'disabled':'')+'>'+icon('globe',17)+'OpenAI compatible</button></div>'+
      '<div><label for="api-id">Chat handle</label><div class="handle">'+icon('at',17)+
      '<input id="api-id" maxlength="24" required pattern="[a-z][a-z0-9_\\-]{0,23}" autocomplete="off" placeholder="reviewer" '+(p?'readonly':'')+'></div></div>'+
      '<div><label for="base-url">Base URL</label><input id="base-url" type="url" required autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1">'+
      '<p class="hint" id="base-hint"></p></div>'+
      '<div><label for="api-secret">API key</label><input id="api-secret" type="password" autocomplete="new-password" autocapitalize="none" spellcheck="false" maxlength="4096" placeholder="'+
      (existing?'Leave blank to keep your current key':'Paste your provider key')+'">'+
      (windows?'<label class="box remember"><input id="remember-key" type="checkbox" '+(p?.auth==='windows'?'checked':'')+'>Protect and save this key for my Windows account</label>':'')+
      '<p class="hint">'+(existing?'Security changes apply when you enter a replacement key.':'Unsaved keys expire when AgentRoom closes.')+'</p></div>'+
      '<div><label for="api-model">Model ID</label><div class="input-row"><input id="api-model" required list="available-models" maxlength="180" autocomplete="off" spellcheck="false" placeholder="Enter a model ID">'+
      '<button type="button" id="fetch-models" class="plain">List models</button></div><datalist id="available-models"></datalist>'+
      '<div id="model-result" class="hint" role="status"></div></div>'+
      '<div><label class="box"><input type="checkbox" id="provider-tools">Enable project tools</label>'+
      '<p class="hint">Requires function calling. The model can update tasks and request approval for file reads and changes. No shell access.</p></div>'+
      '<p class="hint">A turn sends recent chat context, tasks and any included images to this endpoint. Provider charges may apply.</p>'+
      (p?'<button class="red" id="forget-key" type="button">Disconnect and forget key</button>':''),
      p?'Save changes':'Save model',async()=>{
        const body=values()
        const saved=await post('provider-save',{...body,edit:!!p,remember:!!$('remember-key')?.checked,
          tools:$('provider-tools').checked,model:$('api-model').value.trim()})
        toast('Saved @'+saved.id+' · Available in New chat and Add teammate.')
      })
    let type
    const values=()=>({type,base:$('base-url').value.trim(),id:$('api-id').value.trim(),key:$('api-secret').value.trim()})
    function preset(isDeep) {
      if (type || p) $('api-secret').value=''
      type=isDeep?'deepseek':'compatible'
      $('preset-deep').setAttribute('aria-pressed',String(isDeep))
      $('preset-api').setAttribute('aria-pressed',String(!isDeep))
      $('api-id').value=p?.id || (isDeep?'deepseek':'')
      $('base-url').readOnly=!!p || isDeep
      $('base-url').value=p?.base || (isDeep?'https://api.deepseek.com':'')
      $('base-hint').textContent=isDeep?'The official DeepSeek Chat Completions endpoint.':'Use the base URL before /chat/completions. Localhost servers can use HTTP without a key.'
      $('api-model').value=p?.model || (isDeep?defaults[0]:'')
      $('available-models').innerHTML=ids(isDeep?defaults:[])
      $('model-result').textContent=''
      $('provider-tools').checked=p?.tools ?? isDeep
    }
    preset(deep)
    $('preset-deep').onclick=()=>{if(!p && type!=='deepseek')preset(true)}
    $('preset-api').onclick=()=>{if(!p && type!=='compatible')preset(false)}
    $('base-url').oninput=()=>{ $('api-secret').value='';$('available-models').innerHTML='';$('model-result').textContent='' }
    $('fetch-models').onclick=async e=>{
      const trigger=e.currentTarget,result=$('model-result'),data=values()
      trigger.disabled=true
      result.textContent='Checking model access…'
      try {
        const {models}=await api('provider-models',data)
        if(!result.isConnected || data.base!==$('base-url').value.trim()) return
        $('available-models').innerHTML=ids(models)
        result.textContent=models.length+' models available. Select one or enter its ID.'
        if(!$('api-model').value && models.length) $('api-model').value=models[0]
        $('api-model').focus()
        $('api-model').select()
      }catch(err){result.textContent=err.message}
      finally{trigger.disabled=false}
    }
    if(p) $('forget-key').onclick=()=>{
      show('Disconnect @'+p.id+'?','<p>Existing chats stay on this device. This key will be removed from AgentRoom. Revoke it with the provider if needed.</p>',
        'Disconnect',async()=>{ await post('provider-remove',{id:p.id});toast('API key removed.') },true)
    }
    if (deep && !p) $('api-secret').focus()
  }

  function choose(who,p) {
    if(!p.ready) return edit(p)
    const {chat,settings}=getState(), current=settings[who]
    const levels=p.type==='deepseek'?['','off','low','high','max']:['','low','medium','high']
    show('API model for this chat','<div class="detail-title">'+avatar(who,true)+'<div><b>'+names[who]+'</b><span class="fine">'+esc(p.base)+'</span></div></div>'+
      '<div><label for="custom-model">Model ID</label><input id="custom-model" name="model" autocomplete="off" list="known-models" placeholder="'+esc(p.model)+'" value="'+esc(current.model)+'">'+
      '<datalist id="known-models">'+ids([...new Set([p.model,...(p.type==='deepseek'?defaults:[])])])+'</datalist>'+
      '<p class="hint">Leave blank for the profile default.</p></div>'+
      '<div><label for="custom-effort">Reasoning effort</label><select id="custom-effort" name="effort">'+
      levels.map(l=>'<option value="'+l+'" '+(l===current.effort?'selected':'')+'>'+(l?l[0].toUpperCase()+l.slice(1):'Provider default')+'</option>').join('')+
      '</select><p class="hint">Use the default if the model does not support effort.</p></div>'+
      '<button type="button" id="configure-api" class="plain">'+icon('settings',16)+'Edit profile</button>',
      'Save for chat',async data=>{await post('choice',{room:chat.id,agent:who,...data})})
    $('configure-api').onclick=()=>edit(p)
  }
  return {list,choose}
}
