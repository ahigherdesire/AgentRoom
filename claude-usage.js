import { mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { cliEnv, executable } from './lib/process.js'

const directory = resolve(process.env.AGENTROOM_DATA || join(import.meta.dirname, '.agentroom'))
if (process.argv[2] === '--launch') {
  // Only this interactive session gets the bridge. Preserve the user's settings file.
  const [bin, ...prefix] = executable('claude')
  const quote = path => process.platform === 'win32' ? '"' + path.replaceAll('\\', '/') + '"'
    : "'" + path.replaceAll("'", "'\\''") + "'"
  const command = [process.execPath, process.argv[1]].map(quote).join(' ')
  const settings = JSON.stringify({ statusLine: { type: 'command', command } })
  const proc = spawn(bin, [...prefix, '--settings', settings], {
    stdio: 'inherit', shell: false, env: { ...cliEnv(), AGENTROOM_DATA: directory }
  })
  proc.once('close', code => { process.exitCode = code ?? 1 })
} else {
  let input = ''
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk
  const data = JSON.parse(input)
  const rate_limits = {}
  const parts = []
  for (const [key, label] of [['five_hour','5h'],['seven_day','7d']]) {
    const item = data.rate_limits?.[key]
    if (!Number.isFinite(item?.used_percentage) || !Number.isFinite(item?.resets_at)) continue
    rate_limits[key] = { used_percentage: item.used_percentage, resets_at: item.resets_at }
    parts.push(label + ' ' + Math.round(item.used_percentage) + '%')
  }
  if (parts.length) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const file = join(directory, 'claude-usage.json')
    const temp = file + '.' + process.pid
    writeFileSync(temp, JSON.stringify({ time: Date.now(), rate_limits }), { mode: 0o600 })
    renameSync(temp, file)
  }
  console.log([data.model?.display_name || 'Claude', ...parts].join(' · '))
}
