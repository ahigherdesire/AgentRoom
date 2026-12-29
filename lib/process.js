import { spawn, execFile } from 'node:child_process'
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'
import { promisify } from 'node:util'

const windows = process.platform === 'win32'
const exec = promisify(execFile)

export function executable(name) {
  const override = process.env['AGENTROOM_' + name.toUpperCase() + '_BIN']
  const paths = [...(process.env.PATH || '').split(delimiter), join(homedir(), '.local', 'bin')]
  if (windows && process.env.APPDATA) paths.push(join(process.env.APPDATA, 'npm'))
  if (name === 'codex' && !override) {
    const modules = join(import.meta.dirname, '..', 'node_modules', '@openai')
    const entry = join(modules, 'codex', 'bin', 'codex.js')
    const platform = join(modules, 'codex-' + process.platform + '-' + process.arch)
    if (existsSync(entry) && existsSync(platform)) return [process.execPath, entry]
  }
  const candidates = override ? [override] : paths.filter(isAbsolute).flatMap(dir =>
    windows ? [join(dir, name + '.exe'), join(dir, name + '.cmd')] : [join(dir, name)])
  for (const file of candidates) {
    if (!isAbsolute(file)) continue
    try {
      accessSync(file, constants.X_OK)
      if (!statSync(file).isFile()) continue
      if (/\.m?js$/i.test(file)) return [process.execPath, file]
      if (windows && /\.(cmd|bat)$/i.test(file)) {
        // Resolve npm launchers without evaluating a .cmd, PowerShell or user input.
        const base = dirname(file).endsWith('.bin') ? dirname(dirname(file)) : join(dirname(file), 'node_modules')
        const target = name === 'codex' ? join(base, '@openai/codex/bin/codex.js')
          : join(base, '@anthropic-ai/claude-code/cli.js')
        if (existsSync(target)) return [process.execPath, target]
        continue
      }
      return [file]
    } catch {}
  }
  throw new Error('Cannot find ' + name + ' on PATH. Install the CLI and refresh the connection.')
}

export function cliEnv() {
  const env = { ...process.env, NO_COLOR: '1' }
  // Host-only session bindings can make the standalone Windows CLI try to
  // contact a desktop provisioning pipe it does not own. Keep CODEX_HOME,
  // permission profiles, network policy and the actual sandbox settings.
  for (const key of Object.keys(env)) {
    if (/^CODEX_(APP_|WINDOWS_|MCP_PARENT_|SESSION_ID$|TOOL_CALL_ID$|INTERNAL_ORIGINATOR_OVERRIDE$|TASK_)/i.test(key)) delete env[key]
    if (/^(?:ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|OPENAI_API_KEY|CODEX_API_KEY|CLAUDECODE|CODEX_THREAD_ID|CLAUDE_CODE_ENTRYPOINT|AGENTROOM_.*)$/i.test(key)) delete env[key]
  }
  return env
}

export async function command(name, args, cwd, options = {}) {
  const [file, ...prefix] = executable(name)
  return exec(file, [...prefix, ...args], {
    cwd, shell: false, windowsHide: true, encoding: 'utf8', timeout: 10000,
    maxBuffer: 512 * 1024, env: cliEnv(), ...options
  })
}

export function startChild(agent, args, cwd, extra = {}) {
  const [file, ...prefix] = executable(agent)
  const child = spawn(file, [...prefix, ...args], {
    shell: false, windowsHide: true, detached: !windows, cwd,
    stdio: ['pipe', 'pipe', 'pipe'], env: { ...cliEnv(), ...extra }
  })
  child.stdin.on('error', () => {}) // An early CLI exit can close stdin during a write.
  return child
}

export function terminate(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  if (windows) {
    const kill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
    execFile(kill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 6000 }, error => {
      if (error && child.exitCode === null) child.kill()
    })
  } else {
    try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
  }
}

export function errorLine(message) {
  return String(message || '').replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/(bearer\s+|(?:key|token|authorization)\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/sk-[\w-]{10,}|\/mcp\/[a-f\d]{40,}/gi, '[redacted]')
    .replace(/[\r\n]+/g, ' ').trim().slice(0, 450)
}
