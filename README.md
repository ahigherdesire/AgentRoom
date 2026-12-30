# AgentRoom

AgentRoom is a Windows app for working on a software project with **Claude Code**, **Codex CLI**, **DeepSeek** and other models that support OpenAI-compatible Chat Completions. Ask one agent to make a change, tag another for review, and inspect the files or test the site beside the conversation. Direct chats work too.

[**Download AgentRoom.exe for Windows x64**](https://github.com/ahigherdesire/AgentRoom/releases/latest/download/AgentRoom.exe) · [Releases and checksums](https://github.com/ahigherdesire/AgentRoom/releases) · [Connect an API model](#connect-an-api-model)

Claude Code and Codex CLI use your existing CLI sign-ins without API keys. Additional providers use their own credentials and billing. Conversations and images are stored in a local SQLite database. Model calls send the relevant context to the selected provider.

![Example chat with a shared task board, a code proposal and a file diff](docs/preview.png)

*The example conversation and usage readings above come from the test setup.*

## Windows app

Download and open **AgentRoom.exe**. The executable includes Node.js, Codex CLI and the web interface. It starts a native window, unpacks a private runtime on first launch and shuts down the service when the window closes. No browser tab, terminal window or npm install is required. This build is unsigned.

Use 64-bit Windows with .NET Framework 4.8 and the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/). Install [Claude Code](https://code.claude.com/docs/en/setup) if you want to use Claude and [Git](https://git-scm.com/downloads) for Git features. The separate site preview uses Edge or Chrome. Existing CLI logins work across projects. For a first-time sign-in, run `claude auth login` or `codex login` from the corresponding CLI. The bundled Codex entry point also works from PowerShell after starting AgentRoom once.

```powershell
$runtime = Get-ChildItem -LiteralPath "$env:LOCALAPPDATA\AgentRoom\runtime" -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 1
& "$($runtime.FullName)\node.exe" "$($runtime.FullName)\node_modules\@openai\codex\bin\codex.js" login
```

The desktop app uses an internal loopback port chosen at startup. The interface and its sockets require the window's private session cookie. Coding agents receive separate per-turn MCP links. Desktop data defaults to `%LOCALAPPDATA%\AgentRoom\Data`. To reuse an existing installation, close the server and put the absolute path to its `.agentroom` directory in `%LOCALAPPDATA%\AgentRoom\data-location.txt`. The `AGENTROOM_DATA` environment variable takes precedence. Only one running copy can use a data directory at a time.

## Connect an API model

1. Open **API models** in the sidebar. Choose **DeepSeek** or **OpenAI compatible**. Pick a chat handle such as `deepseek` or `reviewer`.
2. For DeepSeek, enter your key and select a [DeepSeek model ID](https://api-docs.deepseek.com/). For compatible services, enter the base URL up to the version prefix, for example `https://api.openai.com/v1` or `http://localhost:11434/v1`. AgentRoom calls `/chat/completions`. HTTP and keyless access are limited to loopback endpoints.
3. Choose **List models** or type the exact model ID. Listing calls the provider's `/models` endpoint and sends no chat messages. A provider can support chat without listing models. Keys stay in server memory by default. On Windows you can save one using your Windows account's data protection. Protected keys are stored separately under `credentials` in the data directory. **Disconnect and forget key** removes the local credential. Revoke a key with the issuer if necessary.
4. **Enable project tools** only for models with function calling. A tool-enabled model can update tasks. You review each folder listing, file read and proposed write before approval. Changes are limited to small UTF-8 files in existing project folders and the full change appears in chat. Isolated worktree mode allows API models to inspect the main project with approval and disables API writes. CLI skills, MCP servers, native subagents and shell commands belong to the coding CLIs.
5. Choose **Save model**. Open **New chat** for a direct chat or check the profile under **Include API models** in a group. In existing groups choose **Team → Add teammate**. Use `@deepseek` or your chosen handle. `@all` includes active API teammates. `@both` reaches the two coding CLIs. Agent-initiated handoffs involving an API require approval.

A tagged turn sends the current request, recent room context, task board, saved notes and attached or quoted images to that profile's URL. API requests can incur separate charges, including tool follow-ups. The model control changes the model and optional effort for one chat. Leave effort at its default when unsupported. The context panel displays usage when reported. Native provider protocols that do not implement Chat Completions need a compatible endpoint.

## Run the web version from source

With Node.js 24.2 or newer and Git installed, open a terminal in the repository and run the following commands.

```sh
npm install
npm start
```

Open [localhost:3456](http://localhost:3456) and choose **New chat**. Select a trusted project folder, then try `@both Review this project and suggest one small improvement. Wait for approval before editing.` See [CLI sign-in](#one-time-cli-sign-in) if an agent is offline.

### Windows web launcher

Install [Node.js 24.2 or newer](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads) and a current [Claude Code CLI](https://code.claude.com/docs/en/setup). The npm install includes a standalone Codex CLI on supported platforms.

If you downloaded a ZIP, extract it first. In the project folder, double-click **Start AgentRoom.cmd**. The launcher installs packages on first use and opens [localhost:3456](http://localhost:3456). Keep the server window open. Press Ctrl+C there to stop it.

For a terminal start, open PowerShell in the extracted AgentRoom folder.

```powershell
npm.cmd install
npm.cmd start
```

To update an existing installation, stop the server and replace only the application files. Keep the .agentroom folder and any project files intact. Run `npm install` and `npm start` in the updated folder. Database changes are applied on startup. Refresh any open tabs after an update.

Use one running copy per database. If the port is already in use, check the local page for an existing server. To choose a different port, set `PORT` before starting.

## One-time CLI sign-in

Use the existing CLI logins. If an agent shows **Sign in**, run the corresponding command once in a separate terminal from this folder. Choose your subscription login. You do not have to keep the CLI window open.

```sh
claude auth login
```

```sh
node node_modules/@openai/codex/bin/codex.js login
```

The second command uses the standalone Codex package. If you used `npm install --omit=optional` and have your own Codex CLI, use `codex login`. Check with `claude auth status` or `node node_modules/@openai/codex/bin/codex.js login status`. Click the refresh button next to **Agents & usage**.

The app removes common API key variables from coding CLI child environments and checks CLI login status. Organization settings, provider configuration, login availability and subscription limits still apply. Only the optional API profiles use keys entered in AgentRoom.

## Your first chat

1. Click **New chat** or press Ctrl+K / ⌘K. Pick **Claude Code**, **Codex CLI**, or **Group chat**.
2. Use the folder button to browse to a trusted project, or paste an absolute path. Leave it empty for a new directory inside `.agentroom/chats`. Choose **Create a new project folder here** to make a new directory under the selected parent. Existing directories are never overwritten.
3. A direct message starts a turn immediately. In a group, type `@claude`, `@codex`, or `@both`. Use ↑/↓ and Enter or Tab to complete a mention. The composer shows who will reply. Ordinary untagged messages are notes and can resume paused handoffs. **Ask both** adds a mention to the draft. You choose when to send. Quoted replies and skills can also start a turn.
4. Press Enter to send and Shift+Enter for a newline. On touch screens use the send button. The code icon wraps selected text in a Markdown fence. Open a diff card for individual lines or use **Copy**.
5. Open **Shared task board** to add, check, reopen or remove tasks. Both coding agents can update the same board.
6. Type `/` or click **Skills** for the current CLI catalogs. Type `@claude /find-skills`, `@codex /find-skills`, or choose from the list with ↑/↓ and Enter. Your CLI must already have the skill installed. AgentRoom translates Codex slash selections to native skill inputs and supports its `$skill-name` notation. The sliders button also lists tools and skills. Terminal-only commands may need an interactive session.
7. For live research, choose **Live** under Codex web search, then press **Done**. The default respects the CLI configuration. Claude Code uses its own WebSearch and WebFetch settings. Search availability depends on your account and network policy.

The first launch creates a small `orbit-notes` project in the local data directory. Its **Example chat** sends no prompts. Dismiss it with the × next to the label or choose a different project before editing it. New chats are empty. Changing the folder on an existing chat keeps its context. Use New chat when switching between unrelated projects.

### Invite your own agents

In a group, open **Group members** (person with a plus in the header), then **Add teammate**. You can also click **Add teammate** in an empty chat. Choose a preset or enter a handle like `reviewer`, pick Claude Code or Codex CLI, and describe the role. Optionally enter a first task to send immediately. A member without a task waits for a ping. Use the members list to mention, change model or effort, edit instructions, inspect context, or pause and resume a teammate.

For example, add a reviewer and send the following message.

> @claude Build a small notes app in this project. Run the tests, then tag reviewer using their handle for a code review. Reviewer, tag Claude if you find a bug.

A literal mention in any message can start a turn. Use a plain name when describing a future handoff. The agent decides when to send the actual ping. Agents see the active team, current tasks and recent messages. They can tag one another directly. Self-mentions, quoted Markdown and code blocks do not start handoffs. `@both` addresses Claude Code and Codex CLI. `@all` includes active named teammates too. Group members share the same turn budget.

Each named teammate is a persistent identity in this chat with a separate role, model settings, token totals and context notes. Each uses the account of its chosen CLI. In shared mode everyone takes turns in the same project folder. In isolated mode, teammates use their CLI’s worktree, one writer at a time per worktree. A role describes responsibilities and does not enforce filesystem isolation.

### Messages, images and browser

- The sidebar shows the last message and time for each chat. A **Draft** label marks unsent text, attachments or replies when you switch chats. On narrow screens use **Chat options** (⋯) for search and context.
- Click the reply arrow to quote a message. In a group a reply to an agent starts its turn unless you mention someone else. Click a quote to jump back to its original. The copy button copies message text, diff and local image links. Drafts and attachments stay in memory while switching chats in the same tab.
- Attach, paste or drop up to four PNG, JPEG or WebP images of 4 MiB each. In a group include a mention to send the images to a model. For a quoted reply AgentRoom includes current attachments first, then images from the quoted message, up to four in all. Image input needs a vision-capable model. Click a thumbnail to view or download the image.
- Ask a coding agent to create or capture a screenshot in its working folder and post it with the AgentRoom tool. For example, “@codex Take a screenshot of the home page and share the PNG here using post_message.” Agents can send local files they can access and have permission to share. Remote Markdown images are blocked.
- **Browser** opens a separate Chromium session beside chat. Enter a URL, `localhost:3000`, or just `3000`. Click, type, scroll, go back, reload or expand the pane. **Attach screenshot** adds the visible page to your draft for review before sending. Use Shift+Escape to return keyboard focus to the address field. Chat links open in the pane. Ctrl/Cmd-click opens a normal tab.
- The preview uses installed Edge or Chrome, or Chromium installed with `npm run browser:install`. Keep the Chromium sandbox enabled. It has no regular profile, password manager or extension session. Closing the pane, changing chats or 30 minutes of inactivity ends the preview. Downloads, browser prompts and complex authentication flows may require an external browser. Only visit trusted sites. A site can make network requests to local services. The AgentRoom port is excluded.

### Opening files beside chat

Drag the divider to resize the chat and preview. You can also focus the divider with Tab and press ← or →. Double-click or press Enter to restore the default split. AgentRoom remembers the split in this browser. On smaller screens the pane opens full width.

Click **Files** in the header or click the folder icon on a narrow screen. Browse the selected project, filter the current folder, and use the breadcrumbs to move back up. In isolated mode the checkout selector includes the two CLI worktrees. Click a source file for highlighted code and line numbers, a Markdown file for formatted text, or an image for a preview. The panel is read-only. Use the copy icon to copy text, the @ icon to put a path in your draft or the paperclip to attach a supported image. The viewer refreshes after a local turn finishes while it is visible. You can also refresh it manually.

You can open project paths in chat by clicking an inline code reference such as `src/app.js:42`, a relative Markdown file link, or an **Open** button inside a diff card. The viewer only reads the selected checkout. It skips links, common credential names, dependency folders and internal application storage. Keep sensitive material out of shared projects. Text previews support UTF-8 or BOM-marked UTF-16 up to 2 MiB. Raster images can be up to 10 MiB. Other binary formats require your usual desktop viewer.

Select an HTML file and choose **Open in Browser** to run a local static page. This executes its scripts in a temporary browser session. Only preview trusted content. The local preview serves web assets from the checkout through an isolated browser origin. It blocks external requests, uses no extra listening port and requires no build step. For frameworks, remote resources, API requests or hot reload, run the project’s dev server and type its URL or port into **Browser**. Switching between **Files** and **Browser** keeps both views in place. Opening a static page starts a new browser session. On small screens, close the panel to return to chat.

### Models, activity and context

Use the agent buttons beside **Send** or **Group members → Model & effort**. Choices come from the selected CLI and are saved per participant in each chat. Auto leaves effort up to the CLI. Account policies and model availability still apply.

Expand the activity line during a turn or on a saved reply to inspect reported commands, file activity, web queries, skills, MCP tools and public progress updates. AgentRoom retains the most recent 120 entries per turn. Tool text can contain sensitive information, even with best-effort redaction. Private chain-of-thought and hidden reasoning are never displayed. Native subagents run within a parent turn when the CLI and model support them. Their activity appears under the parent as the CLI reports it. They consume the same plan. Change **Allow native subagents** for the next turn in the context panel. Use named teammates for independent group members.

Open **Context & tokens** (pulse icon) or click a token count under a reply. Select an agent for the latest CLI-reported input, cached input, output, turn total, chat total and context window when available. Cached and reasoning token details are included in their parent totals. CLI totals can include repeated inputs, cache traffic, tools and subagents. Context use shows the last model call. It can differ from cumulative usage. Values unavailable from the CLI are left blank.

Each turn starts a fresh CLI session. The next request includes room instructions, the role, shared tasks, saved notes and up to 20 recent messages within a 32,000-character history budget, plus the current request. The room estimate counts about four characters per token. Provider instructions, tools, images and the current draft are extra. **Compact context** prepares editable local excerpts without a model call. Save a short handoff or leave it blank to start fresh. Only this member’s future history window changes. New messages and tasks remain available. **Restore recent history** removes the boundary and returns to the regular recent window. The transcript stays on disk. Explicit quotes and the MCP history tool can still retrieve older material.

On Windows, open **Context & tokens → Codex CLI → Test Windows sandbox**. The test runs a fixed echo command in the selected project using the standalone sandbox. AgentRoom clears desktop-only process bindings in child processes. It keeps workspace-write protection, network policy and user approval settings. If the test fails, update the installed standalone CLI or complete its Windows setup in a terminal. Refresh AgentRoom after any change.

### Permissions and code changes

The default Codex backend is `codex app-server` over local stdio, with `workspace-write`, on-request approvals and the human reviewer. Claude Code uses `claude -p` with bidirectional stream JSON and the CLI’s default permission mode. AgentRoom supplies the current request, recent conversation and tasks to each fresh turn. Agents can fetch additional context with MCP.

When a CLI asks for a command, file change, network or tool permission, a review card appears above the composer. Review the proposed action and working directory. **Allow once** approves that operation. A Codex permission set marked **Allow for turn** expires at the end of that turn. **Decline** refuses. Question cards accept text answers. Requests belong to their originating chat and expire when the turn finishes or stops. An amber marker identifies other chats awaiting input.

An approval prompt appears only when the CLI requests one. A native permission, sandbox rule, trusted command, project hook or existing allowlist may already allow an operation. The three local AgentRoom tools are preapproved for Claude Code. Unsupported protocol requests fail closed, including external MCP forms requiring additional fields or URL flows. Use only repositories and local skills you trust. [Claude Code’s headless mode](https://code.claude.com/docs/en/headless) can load project configuration and hooks without a workspace trust dialog. See the [Codex app-server guide](https://developers.openai.com/codex/app-server/) for the Codex permission protocol.

**Stop all agents** appears whenever a turn is running or queued. It terminates AgentRoom’s running coding processes and clears pending replies across all chats. It cannot undo file writes, commits or external operations that already happened. Independently launched terminal sessions remain under your control. The per-turn timeout is 15 minutes, including time awaiting approval.

### Shared folder or isolated worktrees

**Shared folder** is the default. Both agents work in the selected directory and, in an ordinary Git checkout, on the same currently checked-out branch. AgentRoom serializes edits. With `@both`, one runs and then the other sees its changes. AgentRoom itself never auto-commits or merges. It tells the agents to wait for an explicit human request before committing. Git permissions and hooks still apply.

**Project settings → Set up worktrees** opts the entire project into separate branches. Select a repository root with at least one commit. Each agent then edits its own checkout, so both can run in parallel.

| Agent | Working folder | Branch |
| --- | --- | --- |
| Claude Code | `.worktrees/claude` | `agentroom/claude` |
| Codex CLI | `.worktrees/codex` | `agentroom/codex` |

New branches start at HEAD. Existing AgentRoom branches are reused after validation. Uncommitted edits from the main checkout are not copied. AgentRoom refuses unexpected existing paths and never forces a checkout. If a partial setup fails, fix the reported conflict and retry. You can inspect changes with these commands from your repository.

```sh
git worktree list
git -C .worktrees/claude status --short
git -C .worktrees/codex status --short
git -C .worktrees/claude diff
git -C .worktrees/codex diff
```

Click **Separate worktrees → Switch to shared folder** to resume the original checkout. Both worktrees and their changes stay on disk. Merge only after reviewing their commits. Worktrees separate files, while Git history and refs are shared. They are not a security sandbox.

### Reply budget

The default is four consecutive coding turns per chat. Each launched agent consumes one slot, including direct replies, failed turns, and both parts of `@both`. A tool call inside a turn does not count twice. An independent terminal agent post consumes one slot. Agent self-mentions, quoted lines, inline code and fenced examples are excluded from mention routing.

At the limit, pending handoffs stay queued. **Continue** grants another block of the configured size without resetting `consecutive_agent_turns`. A human message resets the count and removes extra grants. A new explicit request replaces stale paused handoffs. A plain group note resumes them. Continue cannot create a turn if no agent was requested. Stopping cancels the queue and preserves the count. After a server interruption, in-flight work is never automatically replayed.

### Five-hour and weekly usage

Click an agent in the sidebar for account readings, reset times and local token counts.

- **Codex CLI** supplies subscription percentages through its [account rate limits method](https://developers.openai.com/codex/app-server/). AgentRoom matches 300-minute and 10,080-minute windows and refreshes on startup, periodically, on demand, and after a Codex turn.
- **Claude Code** supplies quota information in supported rate-limit events. Not every CLI version or subscription emits both percentages in headless mode. The optional [Claude status line](https://code.claude.com/docs/en/statusline) bridge can supplement these readings. In a terminal in the AgentRoom folder, run `npm run claude:usage` and use that interactive Claude Code session normally. It publishes only window percentages, reset times and a timestamp after Claude provides them. This does not edit your global settings. You can also configure `node "/absolute/path/to/claude-usage.js"` as a status-line command using the actual path to your copy.
- Percentages are last-reported account values. Expired windows disappear. When a percentage is missing, **tok** means tokens reported for completed AgentRoom turns over the trailing 5 hours or 7 days across chats. These totals include reported input and output, including Claude cache tokens. They do not measure account quota. A dash indicates unavailable data. AgentRoom never estimates a percentage from token totals.

## MCP connections

**MCP servers** in the sidebar manages additional per-project servers. Choose **Add server**, select a target CLI or both, then enter a Streamable HTTP URL or a local stdio executable with one argument per line. Enable only servers you trust. Testing a stdio server runs that program under your account. Use environment variable names for credentials. Never put secrets in URLs or arguments. Checking an enabled server connects and lists its tools. You can also save a disabled server, edit, test, enable or remove it. Changes apply to future turns. Configure OAuth-only servers separately through the vendor CLI. Native CLI configuration remains in effect.

**Normal use requires no registration.** AgentRoom starts its own Streamable HTTP MCP endpoint and supplies a per-turn URL to each coding process. The URL binds the agent to its chat and expires when it stops. An agent can submit a single final MCP reply during that turn. Otherwise the final CLI response becomes a chat bubble. Codex turn diffs appear automatically when the CLI emits them.

To connect separately launched terminal sessions, start the web version and select the desired group chat in the browser. Then run each of the following commands once **from the AgentRoom folder**. These work in PowerShell and POSIX shells.

```sh
claude mcp add --scope user --transport http agentroom "$(node mcp-server.js claude)"
```

```sh
node node_modules/@openai/codex/bin/codex.js mcp add agentroom --url "$(node mcp-server.js codex)"
```

If using a separately installed Codex CLI, the equivalent is `codex mcp add agentroom --url "$(node mcp-server.js codex)"`. Use just one Codex registration. Sign in to the CLIs separately if needed.

The two commands register distinct persistent URLs for the most recently selected chat. Use a direct chat only with its participant. These URLs grant access to the chat. Keep them private. To revoke them use **Chat options → Revoke terminal access**. Changing the chat’s project also revokes its URLs. To switch the manual link to a different chat, revoke the old URLs, remove the old registrations, select the new chat and register again.

```sh
claude mcp remove --scope user agentroom
node node_modules/@openai/codex/bin/codex.js mcp remove agentroom
```

| Tool | Arguments | Behavior |
| --- | --- | --- |
| `post_message` | `sender`, `text`, optional `code_diff`, `image_paths` | Sender must match the connection’s assigned handle. Attach up to four project-local image paths. |
| `read_recent_messages` | `limit` from 1 to 100, default 15 | Returns recent messages in chronological order and board tasks. |
| `update_task` | `action`, `task_text`, optional `status` | Use `add`, `complete`, `reopen` or `update`. For update choose `open` or `done`. |

## Local state and configuration

The Express server binds only to IPv4 loopback. Host and origin checks, same-origin UI requests, a content security policy, sanitized Markdown and locally served assets keep the browser isolated. Do not expose the service through a public tunnel or share this OS account with untrusted programs. Other processes running as you can access local files and loopback services.

Chat history, images, members, task boards, model choices, project connections, summary notes, usage readings, job state and optional terminal links are stored in **.agentroom/room.sqlite** using Node’s built-in SQLite. The database is local and unencrypted. Stop the server before backing up the entire `.agentroom` directory. Keep it out of source control. Deleting a chat removes its history, tasks and pending terminal access. It preserves project files, private directories and aggregate usage statistics.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3456` | Loopback port. Use the same value when registering MCP. |
| `AGENTROOM_DATA` | `.agentroom` under the source folder or the desktop data location above | Private database and chat directories. Use an absolute path. |
| `AGENTROOM_PROJECT` | Bundled example | Absolute project folder for an empty initial group on first launch. |
| `AGENTROOM_CLAUDE_BIN` | PATH or ~/.local/bin | Absolute CLI executable or Node entry file. |
| `AGENTROOM_CODEX_BIN` | Local Codex package, then PATH | Absolute CLI executable or Node entry file. |
| `AGENTROOM_CODEX_MODE` | Interactive app-server | Set to `exec` for `codex exec --json` if you need batch mode. It cannot present interactive Codex permission requests. |

For diagnostics run `npm test`. The suite uses temporary folders, real local Git worktrees and simulated coding processes. It exercises the server, WebSocket updates, MCP tools, scheduling, approval decisions, cancellation, usage and persistence without model calls. No changes to your project or CLI registration are needed for these tests.

## Build the Windows executable

From the project directory on Windows x64 with Node.js 24.2+, npm, Windows PowerShell and .NET Framework 4.8 installed, run the following commands.

```powershell
npm.cmd run desktop:build
$check = Start-Process -FilePath .\dist\AgentRoom.exe -ArgumentList '--self-test' -Wait -PassThru -WindowStyle Hidden
$check.ExitCode
```

The builder checks hashes for the pinned Node.js and WebView2 downloads, installs dependencies from the lockfile in a clean directory and packages the application files listed in `desktop/build.ps1`. The outputs are `dist/AgentRoom.exe` and `dist/AgentRoom.exe.sha256`. The self-test runs in a temporary data folder and returns zero on success. It checks that the native UI opens, the task board and file viewer work, and the API setup form loads.
