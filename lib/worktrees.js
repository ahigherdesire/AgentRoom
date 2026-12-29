import { lstatSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agents, check, folder } from './database.js'
import { command, errorLine } from './process.js'

function same(a, b) {
  const key = p => process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p)
  return key(a) === key(b)
}

async function git(cwd, ...args) {
  try {
    return (await command('git', ['-c', 'core.quotepath=false', ...args], cwd, {
      timeout: 90000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    })).stdout.trimEnd()
  } catch (err) {
    check(false, errorLine(err.stderr || err.message) || 'Git command failed.')
  }
}

function safeDirectory(path) {
  const item = lstatSync(path, { throwIfNoEntry: false })
  if (item) check(item.isDirectory() && !item.isSymbolicLink() && same(realpathSync.native(path), path),
    'Worktree path is a link or a file. Choose a different project.')
  return !!item
}

async function validate(project, name) {
  const path = join(project, '.worktrees', name)
  check(safeDirectory(join(project, '.worktrees')) && safeDirectory(path),
    'An isolated worktree is missing. Recreate it in Project settings.')
  const repo = folder(await git(project, 'rev-parse', '--path-format=absolute', '--git-common-dir'))
  const common = folder(await git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir'))
  const top = folder(await git(path, 'rev-parse', '--show-toplevel'))
  const branch = await git(path, 'branch', '--show-current')
  check(same(top, path) && same(repo, common) && branch === 'agentroom/' + name,
    'Existing .worktrees/' + name + ' is not the expected AgentRoom branch. No files were replaced.')
  return path
}

export async function createWorktrees(project) {
  check(same(folder(await git(project, 'rev-parse', '--show-toplevel')), project),
    'Select the root folder of a Git repository.')
  await git(project, 'rev-parse', '--verify', 'HEAD')
  const parent = join(project, '.worktrees')
  if (!safeDirectory(parent)) mkdirSync(parent)
  for (const name of agents) {
    const path = join(parent, name)
    if (!safeDirectory(path)) {
      const ref = 'agentroom/' + name
      const existing = await git(project, 'branch', '--list', ref)
      await git(project, 'worktree', 'add', ...(existing ? [path, ref] : ['-b', ref, path, 'HEAD']))
    }
    await validate(project, name)
  }
}

export async function workDir(project, agent, isolated) {
  check(same(folder(project), project), 'Project has moved. Choose its new path.')
  return isolated ? validate(project, agent) : project
}
