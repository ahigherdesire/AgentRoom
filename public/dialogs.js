import { $, names, esc, title, agentList } from './render.js'
import { icon, avatar } from './icons.js'

export function dialogs({ getState, api, post, switchChat, toast }) {
  const modal = $('dialog'), form = $('dialog-form'), browser = $('browser')
  let save, target, folder, browsing = 0
  const showError = (parent, message) => {
    const el = parent.querySelector('.error')
    el.textContent = message
    el.hidden = !message
  }

  function show(heading, fields, submit, action, danger = false) {
    $('dialog-title').textContent = heading
    $('fields').innerHTML = fields
    $('submit').textContent = submit
    $('submit').className = danger ? 'destructive' : 'primary'
    $('submit').disabled = false
    $('back').textContent = submit === 'Refresh' ? 'Done' : 'Cancel'
    showError(modal, '')
    save = action
    if (!modal.open) modal.showModal()
    const first = $('fields').querySelector('input:not([type=radio])')
    if (first && matchMedia('(pointer:fine)').matches) first.focus()
    if ($('browse')) $('browse').onclick = () => {
      target = $('path')
      browser.showModal()
      load(target.value)
    }
    if ($('use-shared')) $('use-shared').onclick = () => {
      const c = getState().chat
      show('Use the shared folder?', '<p>All chats in this project will use the same checkout, one agent at a time. Both worktrees stay on disk. This does not merge their changes.</p>', 'Use shared folder', async () => {
        await post('shared', {room: c.id})
        toast('Shared folder enabled.')
      })
    }
    if ($('close-project')) $('close-project').onclick = () => worktrees()
  }

  $('back').onclick = $('cancel').onclick = () => modal.close()
  form.onsubmit = async event => {
    event.preventDefault()
    const action = save
    if ($('submit').disabled) return
    $('submit').disabled = true
    showError(modal, '')
    try {
      const keep = await action(Object.fromEntries(new FormData(form)))
      if (!keep && save === action) modal.close()
    } catch (e) { showError(modal, e.message) }
    finally { $('submit').disabled = false }
  }

  function projectField(value, optional = false) {
    const recents = [...new Set(getState().chats.map(c => c.project))].slice(0, 15)
    return '<div><label for="path">Project folder' + (optional ? ' <span class="fine">Optional</span>' : '') + '</label>' +
      '<div class="input-row"><input name="project" id="path" spellcheck="false" autocomplete="off" list="recent-paths" ' +
      (optional ? '' : 'required ') + 'value="' + esc(value) + '" placeholder="Use a private chat folder…">' +
      '<button type="button" id="browse" class="plain" title="Browse folders" aria-label="Browse folders">' + icon('folder', 19) + '</button></div>' +
      '<datalist id="recent-paths">' + recents.map(v => '<option value="' + esc(v) + '"></option>').join('') + '</datalist>' +
      '<p class="hint">Agents can edit files here. Choose a folder you trust.' + (optional ? ' Leave blank for a new private folder.' : '') + '</p></div>'
  }

  async function load(path = '') {
    const seq = ++browsing
    showError(browser, '')
    $('pick').disabled = true
    try {
      const result = await api('folders?' + new URLSearchParams({ path, hidden: $('hidden').checked }))
      if (seq !== browsing) return
      folder = result
      $('location').value = folder.path
      $('location').scrollLeft = $('location').scrollWidth
      $('directories').innerHTML = folder.children.map((name, n) =>
        '<button type="button" data-dir="' + n + '">' + icon('folder', 17) + '<span class="ellipsis">' + esc(name) + '</span></button>'
      ).join('') || '<p>No subfolders here</p>'
      $('directories').scrollTop = 0
      $('drives').innerHTML = folder.drives.map(drive => '<button class="plain" data-drive="' + esc(drive) + '">' + esc(drive) + '</button>').join('')
      $('pick').disabled = false
    } catch (e) {
      if (seq !== browsing) return
      if (!folder && path) return load('')
      showError(browser, e.message)
    }
  }
  $('location-form').onsubmit = event => { event.preventDefault(); load($('location').value) }
  $('parent').onclick = () => load(folder?.parent)
  $('home').onclick = () => load()
  $('hidden').onchange = () => load(folder?.path)
  $('drives').onclick = event => {
    const drive = event.target.closest('[data-drive]')?.dataset.drive
    if (drive) load(drive)
  }
  $('directories').onclick = event => {
    const n = event.target.closest('[data-dir]')?.dataset.dir
    if (n !== undefined) load(folder.path.replace(/[\\/]$/, '') + '/' + folder.children[n])
  }
  $('pick').onclick = async () => {
    if ($('location').value !== folder.path) await load($('location').value)
    if ($('pick').disabled) return
    target.value = folder.path
    browser.close()
    target.focus()
    target.setSelectionRange(target.value.length, target.value.length)
  }
  $('folder-close').onclick = () => browser.close()

  function newChat() {
    const room = getState().chat
    const profiles=(getState().providers||[]).filter(p=>p.ready)
    const choices = ['claude','codex','both',...profiles.map(p=>p.id)].map(agent =>
      '<label><input type="radio" name="mode" value="' + agent + '"' + (agent === 'both' ? ' checked' : '') + '>' +
      avatar(agent) + names[agent] + '</label>').join('')
    const reuse = !(room.example || /[\\/]chats[\\/][\da-f-]{36}$/.test(room.project))
    show('New chat', '<fieldset><legend>Chat with</legend><div class="modes">' + choices + '</div></fieldset>' +
      (profiles.length ? '<div id="invite-apis"><label>Include API models</label>'+
        profiles.map(p=>'<label class="box"><input type="checkbox" data-invite="'+p.id+'">@'+p.id+' · '+esc(p.model)+'</label>').join('')+
        '<p class="hint">Tagged turns send conversation context to each selected provider. Charges may apply.</p></div>' :
        '<button type="button" id="setup-apis" class="api-shortcut">'+icon('plus',16)+'Add DeepSeek or another API model</button>')+
      '<div><label for="chat-name">Chat name <span class="fine">Optional</span></label><input id="chat-name" name="title" maxlength="80" placeholder="Name from first message…" autocomplete="off"></div>' +
      projectField(reuse ? room.project : '', true) +
        '<div><label class="box"><input type="checkbox" id="make-folder">Create a new project folder here</label><div id="new-project" hidden><label for="folder-name">New folder name</label><input id="folder-name" name="newFolder" autocomplete="off" placeholder="my-project" maxlength="100" disabled><p class="hint">Choose the parent above. Existing folders are never overwritten.</p></div></div>', 'Create chat', async data => {
        if(data.mode==='both') data.providers=[...$('fields').querySelectorAll('[data-invite]:checked')].map(el=>el.dataset.invite)
        const { room } = await api('create', data)
        await switchChat(room)
      })
    if ($('setup-apis')) $('setup-apis').onclick=()=>$('providers').click()
    for(const radio of $('fields').querySelectorAll('[name=mode]')) radio.onchange=()=>{
      if($('invite-apis')) $('invite-apis').hidden=radio.value!=='both'
    }
    $('make-folder').onchange=()=>{
      const enabled=$('make-folder').checked
      $('folder-name').disabled=$('new-project').hidden=!enabled
      $('folder-name').required=$('path').required=enabled
      $('path').placeholder=enabled ? 'Choose a parent folder…' : 'Use a private chat folder…'
      $('path').closest('.input-row').previousElementSibling.textContent=enabled?'Parent folder':'Project folder (optional)'
      $('path').closest('.input-row').nextElementSibling.nextElementSibling.hidden=enabled
      if(enabled) ($('path').value?$('folder-name'):$('path')).focus()
    }
    if (reuse) $('path').scrollLeft = $('path').scrollWidth
  }

  function project() {
    const c = getState().chat
    show('Project settings', projectField(c.project) +
      '<div class="setting"><h3>Git worktrees</h3><p>' + (c.isolated ?
        'Claude Code and Codex CLI use separate worktrees. The original checkout stays separate.' :
        'Both agents use the same folder and checked-out branch, one at a time. Enable worktrees for separate branches and parallel edits.') +
      '</p><button class="plain" type="button" id="close-project">' + icon('branch', 16) + (c.isolated ? 'Verify worktrees' : 'Set up worktrees') + '</button></div>' +
      (c.example ? '<p class="hint">Switching folders clears the example chat and tasks.</p>' :
        '<p class="hint">Switching folders keeps this chat’s messages and tasks. Use New chat for separate context.</p>'),
      'Save project', async data => {
        if (data.project !== c.project) await post('project', { room: c.id, project: data.project })
      })
    $('path').setSelectionRange(c.project.length, c.project.length)
    $('path').scrollLeft = $('path').scrollWidth
  }

  function worktrees() {
    const c = getState().chat
    show('Git worktrees', (c.isolated ? '<button type="button" class="plain" id="use-shared">Switch to shared folder</button>' : '<p>Both agents currently edit the same folder and branch, one at a time.</p>') + '<p>Project folder<br><code>' + esc(c.project) + '</code></p>' +
      '<p>AgentRoom creates <code>.worktrees/claude</code> and <code>.worktrees/codex</code> on separate branches, starting at the latest commit. Existing AgentRoom branches are reused.</p>' +
      '<p>This applies to every chat using this folder. Uncommitted changes stay in the original checkout. You control when to merge.</p>' +
      '<p class="hint">Select the root of a Git repository with at least one commit.</p>',
      c.isolated ? 'Verify' : 'Create worktrees', async () => {
        await post('worktrees', { room: c.id })
        toast('Both worktrees are ready.')
      })
  }

  function accounts() {
    show('Agents & usage', agentList(getState(), true) +
      '<p class="hint">Percentages show account usage. Room tokens are counted separately across local chats over the last 5 hours and 7 days.</p>', 'Refresh',
    async () => {
      await post('refresh')
      $('submit').textContent = 'Refreshing…'
      for (let n = 0; n < 30 && getState().refreshing && modal.open; n++) await new Promise(r => setTimeout(r, 500))
      if (modal.open && $('dialog-title').textContent === 'Agents & usage') accounts()
      return true
    })
  }

  function rename() {
    const c = getState().chat
    show('Rename chat', '<label for="chat-name">Chat name</label><input id="chat-name" name="title" required maxlength="80" autocomplete="off" value="' + esc(title(c)) + '">',
      'Rename', async data => { await post('rename', { room: c.id, title: data.title }) })
    $('chat-name').select()
  }
  function remove() {
    const c = getState().chat
    show('Delete chat?', '<p>Delete “' + esc(title(c)) + '” and its messages and tasks? This cannot be undone. Files and worktrees stay on disk.</p>',
      'Delete chat', async () => { const result = await api('delete', { room: c.id }); await switchChat(result.room) }, true)
  }
  function dismiss() {
    const c = getState().chat
    show('Clear the example?', '<p>Start a blank group chat in the same folder. The example messages and sample tasks will be removed.</p>',
      'Clear example', async () => { await post('dismiss', { room: c.id }) })
  }
  return { show, newChat, project, worktrees, accounts, rename, remove, dismiss }
}
