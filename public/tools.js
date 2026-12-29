import { $, esc, names } from './render.js'
import { avatar, icon } from './icons.js'

export function approvals(cards) {
  return cards.map(card => {
    const ask = card.questions.length > 0
    const label = ask ? 'Answer' : card.scope === 'turn' ? 'Allow for turn' : 'Allow once'
    const questions = card.questions.map((q,n) => '<label>' + esc(q.text) +
      '<input name="answer" type="' + (q.secret ? 'password' : 'text') + '" required autocomplete="off" maxlength="4000"' +
      ' list="choices-' + card.id + '-' + n + '" placeholder="Your answer…"></label><datalist id="choices-' + card.id + '-' + n + '">' +
      q.options.map(a => '<option value="' + esc(a) + '"></option>').join('') + '</datalist>').join('')
    return '<form class="approval" data-approval="' + card.id + '"><header>' + avatar(card.agent, true) +
      '<div><b>' + names[card.agent] + (ask ? ' has a question' : ' requests permission') + '</b>' +
      '<div class="fine">' + esc(card.title) + '</div></div></header>' +
      (card.reason ? '<p>' + esc(card.reason) + '</p>' : '') +
      (card.details ? '<pre>' + esc(card.details) + '</pre>' : '') +
      '<div class="fine">' + esc(card.cwd) + '</div>' + questions +
      '<footer><button class="plain" type="submit" name="decision" value="deny" formnovalidate>Decline</button>' +
      '<button class="primary" type="submit" name="decision" value="allow">' + label + '</button></footer></form>'
  }).join('')
}

export function showTools({ getState, show, post, api, insert }) {
  const c = getState().chat
  const agents = c.mode === 'both' ? ['claude','codex'] : [c.mode]
  const buttons = agents.map(a => '<button type="button" class="plain" data-skill-agent="' + a + '">' + avatar(a, true) + names[a] + '</button>').join('')
  const search = ['default','live','cached','disabled'].map(s => '<option value="' + s + '"' +
    (s === c.search ? ' selected' : '') + '>' + ({ default: 'CLI default', live: 'Live', cached: 'Cached', disabled: 'Disabled' })[s] + '</option>').join('')
  show('Tools & skills', '<p>Agents can use their native coding tools. If a CLI asks for permission, review the request in this chat. Existing CLI rules still apply.</p>' +
    (c.mode !== 'claude' ? '<div><label for="web">Codex web search</label><select name="search" id="web">' + search + '</select></div>' : '') +
    (c.mode !== 'codex' ? '<p class="hint">Claude Code uses its own WebSearch and WebFetch permissions.</p>' : '') +
    '<div class="setting"><h3>Installed skills</h3><p class="hint">Choose an agent to load its skills in this folder.</p>' +
    '<div id="skill-agents">' + buttons + '</div><div id="skill-results"></div></div>', 'Done',
    async data => { if (data.search && data.search !== c.search) await post('search-mode', { room: c.id, search: data.search }) })
  const area = $('skill-results')
  let version = 0
  $('skill-agents').onclick = async e => {
    const who = e.target.closest('[data-skill-agent]')?.dataset.skillAgent
    if (!who) return
    const ticket = ++version
    for (const el of $('skill-agents').children) el.setAttribute('aria-pressed', String(el.dataset.skillAgent === who))
    area.innerHTML = '<p class="hint">Reading skills from ' + names[who] + '…</p>'
    try {
      const { skills } = await api('skills', { room: c.id, agent: who })
      if (version !== ticket || !area.isConnected) return
      const prefix = who === 'codex' ? '$' : '/'
      area.innerHTML = '<input type="search" id="skill-query" name="filter" autocomplete="off" aria-label="Find a skill" placeholder="Find a skill…"><div id="skills"></div>'
      function render() {
        const filter = $('skill-query').value.toLowerCase()
        $('skills').innerHTML = skills.filter(s => (s.name + ' ' + s.description).toLowerCase().includes(filter)).map(s =>
          '<button type="button" data-skill="' + esc(s.name) + '"><b>' + prefix + esc(s.name) +
          '</b><span>' + esc(s.description) + '</span>' + icon('plus', 16) + '</button>').join('') || '<p>No matching skills</p>'
      }
      render()
      $('skill-query').oninput = render
      $('skills').onclick = async event => {
        const skill = event.target.closest('[data-skill]')?.dataset.skill
        if (!skill || c.id !== getState().chat.id) return
        const mode = $('web')?.value
        if (mode && mode !== c.search) {
          try { await post('search-mode', { room: c.id, search: mode }) }
          catch (err) { area.textContent = err.message; return }
        }
        $('dialog').close()
        insert((c.mode === 'both' ? '@' + who + ' ' : '') + prefix + skill + ' ')
      }
    } catch (err) { area.textContent = err.message }
  }
}
