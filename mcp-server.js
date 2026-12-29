import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { projectImages } from './lib/images.js'
import { workDir } from './lib/worktrees.js'
import { check } from './lib/database.js'

const answer = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })
const taskText = z.string().trim().min(1).max(320)

export function mountMCP(app, db, dispatch, notify) {
  app.post(['/mcp/:token', '/mcp/:token/:agent'], async (req, res) => {
    const { token, agent } = req.params
    const access = () => dispatch.session(token, agent)
    access()
    const mcp = new McpServer({ name: 'agentroom', version: '1.0.0' })
    mcp.registerTool('post_message', {
      description: 'Publish a Markdown reply with optional image_paths (up to four PNG, JPEG or WebP files inside your working folder). Use a teammate’s @handle only to request another turn.',
      inputSchema: {
        sender: z.string().regex(/^[a-z][a-z0-9_-]{0,23}$/),
        text: z.string().trim().min(1).max(64000),
        code_diff: z.string().max(120000).optional(),
        image_paths: z.array(z.string().min(1).max(4096)).max(4).default([])
      }
    }, async ({ sender, text, code_diff, image_paths }) => {
      const session = access()
      check(session.agent === sender, 'Use your own sender name.', 403)
      const project = db.room(session.room).project
      const cwd = session.cwd || await workDir(project, db.engine(session.room,sender), db.isolated(project))
      const files = image_paths.length ? projectImages(cwd, image_paths) : []
      dispatch.agentPost(access(), text, code_diff, files)
      return answer({ posted: true })
    })
    mcp.registerTool('read_recent_messages', {
      description: 'Read messages in chronological order and the shared tasks in this chat.',
      inputSchema: { limit: z.number().int().min(1).max(100).default(15) },
      annotations: { readOnlyHint: true }
    }, ({ limit }) => {
      const { room } = access()
      return answer({ participants:db.participants(room), messages: db.recent(room, limit).map(({trace,...message}) => message), tasks: db.tasks(room) })
    })
    mcp.registerTool('update_task', {
      description: 'Add, complete or reopen a task by its exact text. For update, set status to open or done.',
      inputSchema: {
        action: z.enum(['add','complete','reopen','update']),
        task_text: taskText, status: z.enum(['open','done','completed','pending']).optional()
      }
    }, ({ action, task_text, status }) => {
      const { room } = access()
      check(action !== 'update' || status, 'Choose a task status.')
      const tasks = db.task(room, action, task_text, status === 'completed' ? 'done' : status)
      notify()
      return answer({ tasks })
    })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => { mcp.close().catch(() => {}) })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, req.body)
  })
  app.all(['/mcp/:token', '/mcp/:token/:agent'], (req, res) => res.sendStatus(405))
}

// Optional manual registration. The app supplies a temporary MCP connection automatically.
if (import.meta.main) {
  const [agent] = process.argv.slice(2)
  check(['claude','codex'].includes(agent), 'Specify claude or codex.')
  const origin = 'http://127.0.0.1:' + Number(process.env.PORT || 3456)
  const response = await fetch(origin + '/api/terminal', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AgentRoom': '1' },
    body: JSON.stringify({ agent })
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  process.stdout.write(result.url + '\n')
}
