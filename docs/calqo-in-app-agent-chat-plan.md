# In-app agent chat: feasibility and plan

**Status (2026-12-19)** — Mistral Vibe preview implemented for macOS.
Phases 0–5 are partially complete. See §13 for the implemented scope, evidence
and remaining release checks. The original targets below describe the plan.
**Target agents:** Claude Code, Codex, Antigravity and Mistral Vibe (§5.2.1).
All four are required for the first release. Claude follows stricter rules,
set by Anthropic's terms (§5.2.2).
**Starting point:** `1.0.2`, with Agent drawing (the embedded MCP server) shipped
and opt-in on macOS.
**Related docs:** [`mcp-known-limitations.md`](mcp-known-limitations.md),
[`ai-providers.md`](ai-providers.md),
[`Old/calqo-tauri-agent-drawing-plan.md`](Old/calqo-tauri-agent-drawing-plan.md),
[`roadmap-1.0.md`](roadmap-1.0.md).

---

## 1. Question and short answer

**Question.** Today a user talks to their agent (Claude Code, Codex,
Antigravity, Mistral Vibe…) in that agent's own window, and the agent draws in
Calqo through MCP. Can the conversation move **inside Calqo**, as Kite does,
while staying *bring your own agent*: no Calqo AI account, no API key, the
user's own installed agent and subscription?

**Short answer: yes, and Calqo is well placed for it,** with one exception:
Anthropic's terms mean in-app Claude needs the user's own API key. Claude
subscribers keep using Claude Code in its own window (§5.2.2). It is a medium-sized
feature, roughly **4–6 weeks for one developer** for a solid first release
(§11). Most of the hard parts already exist:

- **The tool surface is done.** The embedded MCP server
  (`src-tauri/src/mcp/`) and its webview executor (`src/editor/mcp/`) already
  give an agent atomic, undoable, previewed edits. In-app chat reuses them
  unchanged. MCP stays the way the agent *acts*.
- **What is missing is a second channel for the conversation.** Calqo must
  start the user's agent as a child process, speak a chat protocol with it over
  stdio, and draw a chat panel. The **Agent Client Protocol (ACP)** is the
  natural fit: it is an open, editor-neutral protocol, and Zed, JetBrains and
  Qt Creator already use it for "bring your own agent".
- **Nothing blocks it.** The macOS app is not sandboxed, so it can start
  user-installed CLIs. It already manages long-lived child processes
  (`src-tauri/src/apple_fm.rs` runs `fm serve`) and already locates the
  `claude` binary (`find_claude` in `src-tauri/src/mcp/setup.rs`).

The real work is integration design, not raw capability:

- tie each chat to its own MCP session
- show one approval surface instead of two
- keep the agent from loading a second copy of the Calqo server
- bound what a coding agent can do on the machine
- start CLIs reliably from a GUI app

§6 settles each of these.

---

## 2. What "the way Kite works" means

There are several products called Kite. This document assumes the user means
**Kite (kite.new)**, the design tool with desktop apps for Mac and Windows.

### 2.1 What Kite's Agent tab does (from its public docs)

- **Where it lives.** An **Agent** tab in the right-hand panel of an editable
  file, next to Design and Skills. It is desktop-only, not in the browser.
- **Which agents.** Claude Code, Codex, Cursor, Copilot, Gemini CLI, Grok
  Build, Antigravity, OpenCode and Pi. A menu at the foot of the message box
  picks the agent and model; some models also expose a thinking-effort setting.
- **Bring your own agent.** The agent runs on the user's computer with their
  own account and settings, and its usage is billed by the agent's provider.
  Kite has no AI model of its own.
- **Readiness.** Kite checks whether each agent is installed and signed in. If
  not, the message box becomes one button: *Install*, *Authenticate* or
  *Reauthenticate*. On Mac that button opens Terminal or a browser. The chat
  then works without restarting Kite.
- **A clean toolset.** The chat agent loads only Kite's tools, none of the
  user's other connectors, so it starts fast.
- **Context.** Selected layers show as chips above the message box (up to 20),
  so "this" and "here" resolve. Up to four pictures can be attached.
- **Live work.** You can send a message during a turn, and **Stop** ends the
  turn. Edits land on the board as they happen, with the frame outlined in the
  agent's colour and a status pill.
- **Permissions.** *Auto* (the default) runs tools without asking; Claude Code
  and Codex are sandboxed to the chat's own folder. *Ask first* shows
  **Allow / Always / No** in the chat. A chat reaches only the file it was
  started in.
- **History.** Chats are kept per file, can be reopened, and notify when they
  finish or need input.
- **MCP still matters.** The same tools are also offered as an MCP server to
  external clients, with one-click setup.

### 2.2 What Kite does not document

Kite's docs do not say **how** the Agent tab starts an agent or which protocol
it speaks. Treat its transport as unknown. Copy its *experience*, not an
assumed implementation.

### 2.3 A useful reference architecture

A separate open-source project, `khmuhtadin/kite`, a macOS AI browser, uses
the design this plan recommends considering. It:

- detects installed agents
- drives Claude Code through its `stream-json` mode
- drives Codex through `codex app-server`
- drives everything else through ACP
- adds an MCP bridge to each agent's config with one click

This summary comes from the project's description in search results; its
code has not been reviewed. It is cited only as an example that pairs ACP
with per-agent drivers.

---

## 3. Where Calqo is today

| Piece | Where | Role in an in-app chat |
| --- | --- | --- |
| Loopback MCP server (rmcp, Streamable HTTP, `127.0.0.1:22576`, Bearer token) | `src-tauri/src/mcp/server.rs` | **Reused.** The chat agent connects to it like any client. |
| Thin Rust↔webview bridge (`calqo-mcp-request` event, `mcp_bridge_respond` command) | `src-tauri/src/mcp/bridge.rs`, `src/editor/mcp/bridge.ts` | **Extended** to carry which chat a call belongs to. |
| Tools: `get_status`, `get_guide`, `request_control`, `create_project`, `apply_operations`, `apply_and_preview`, `insert_image`, `insert_svg`, `validate_operations`, `get_preview` | `src-tauri/src/mcp/tools.rs`, `src/editor/mcp/executor.ts` | `insert_svg` added after 1.1.0 from Codex feedback. |
| Write gate (`read` / `session` / `ask`), shown as a modal `dialog.confirm` | `src/editor/mcp/permissions.ts` | **Changed**: chat sessions answer inline in the chat. |
| One global token and one global `sessionWriteGranted` | `src/lib/state/mcpStore.ts` | **Changed**: chat sessions get their own token and grant (§6.1). |
| One-click client setup (Claude Code, Codex, Antigravity, OpenCode) | `src-tauri/src/mcp/setup.rs` | **Kept** for external use. It has no Mistral Vibe entry yet (§12). Its `calqo` entry can collide with the chat's (§6.3). |
| Settings ▸ Agent drawing (setup snippets, mode, activity log) | `src/app/shell/AgentDrawingPane.tsx` | **Kept.** Gains an "Agents" section for chat (§7). |
| Managed child process with readiness checks and cleanup on exit | `src-tauri/src/apple_fm.rs` | **Pattern to copy** for agent processes. |
| Bring-your-own-key providers and the single-shot *Edit with AI* | `src/editor/ai/`, `EditDesignDialog.tsx` | **Unrelated.** These stay as they are (§10). |
| Right inspector: Properties, Layers and Style in Design mode; Layers and Animation in Animate mode | `src/app/shell/Inspector.tsx` | **Host** for the new Agent tab (§7). |

What today's flow lacks, compared with Kite:

1. **Context switching.** The user leaves Calqo to type, and comes back to
   watch.
2. **No selection context.** The agent learns state only from
   `calqo_get_status`. "Make this bigger" has nothing to point at.
3. **No in-place approval.** A write approval is a modal that names a client
   the user may not see on screen.
4. **Setup friction.** The user has to edit configs, restart the agent, and
   keep Agent drawing enabled.
5. **No history.** Nothing ties a conversation to a project.

---

## 4. Target experience

A user with Claude Code, Codex, Antigravity or Mistral Vibe installed and signed
in, and nothing else configured (in-app Claude also needs an API key, §5.2.2):

1. Opens a project and clicks the **Agent** tab in the inspector.
2. Calqo has already detected their agents. They pick one and a model (if the
   agent exposes models) from the menu under the composer. An agent that is
   missing or signed out shows one **Install** or **Sign in** button, which
   opens Terminal with the right command.
3. They select two layers. Chips appear above the composer.
4. They type "make these feel more premium, and add a French version". The
   reply streams in. Each tool call shows as a compact row ("Applied 6
   operations · preview"), with the returned preview as a thumbnail. The canvas
   updates live, and each batch is one undo step.
5. The first write asks inline: **Allow for this chat / Allow once / Deny**. A
   shell command or file write *outside* Calqo's tools asks the same way, in
   the same place.
6. They can send a follow-up mid-turn (sent straight away where the agent
   supports it, otherwise queued until the turn ends), or press **Stop**.
7. The chat is saved with the project. Reopening the project lists its chats.

External agents keep working exactly as today through Settings ▸ Agent drawing.
The two modes coexist.

---

## 5. Architecture

### 5.1 Two channels

```
┌─────────────────────────── Calqo (Tauri) ───────────────────────────┐
│ Webview (React)                         Rust                        │
│  Agent tab ── chatStore ── ACP client ⇄ agent_host  ── spawn/stdio ─┼──► user's agent CLI
│                         (TS, SDK)       (process mgr,              │        (an ACP agent, or an
│                                          JSON-RPC lines)           │         adapter in front of
│                                                                    │         one — names in Phase 0)
│  executor / permissions ◄─ bridge.ts ◄─ mcp/bridge ◄─ MCP server ◄─┼──── HTTP MCP, per-chat token
└─────────────────────────────────────────────────────────────────────┘
```

- **Chat channel (new).** Calqo is the ACP *client*, and the agent is the ACP
  *agent*: JSON-RPC 2.0 over the child's stdin and stdout. It carries prompts,
  streamed message chunks, tool-call status, permission requests, cancellation
  and session load.
- **Tool channel (existing).** In `session/new`, Calqo passes the agent one MCP
  server: the embedded loopback server, with a **per-chat** Bearer token. The
  agent calls Calqo's tools exactly as an external client does.

This keeps the rule that already shapes Agent drawing: **Rust owns process and
transport; TypeScript owns protocol state, permissions and mutations.**

### 5.2 Choosing the chat protocol

| Option | What it is | Covers | Pros | Cons |
| --- | --- | --- | --- | --- |
| **A. ACP everywhere** | One client implementation. Agents that do not speak ACP natively run through their adapter. | All four targets: Antigravity and Mistral Vibe natively, Claude Code and Codex through adapters, plus whatever joins the ACP registry later. | One protocol, one UI mapping. Typed permission flow (`session/request_permission`). MCP servers passed per session. New agents for free. | Depends on adapter quality and release pace. One more install step for agents that need an adapter. |
| **B. Native per-agent drivers** | Claude Code via headless `stream-json` I/O; Codex via `codex app-server` JSON-RPC; one driver for each other agent. | Only the agents written for. | Full fidelity with each agent's latest features; no adapter install. | Several protocols to maintain, each changing on its vendor's schedule. Permissions handled differently per agent. |
| **C. ACP-first, native drivers by exception** *(recommended)* | Ship A. Add a native driver only where the spike (§9, Phase 0) shows an adapter is missing or clearly worse. | All, with a fallback. | Keeps one internal model (the ACP event model), with native drivers translating into it. | Some extra code if exceptions are needed. |

**Recommendation: C.** Calqo's chat store and UI consume **ACP's data model**
(message chunks, tool calls with status and content, plans, permission
requests). Any native driver translates its own events into that model, so the
UI never branches per agent.

For the TypeScript side, use the official ACP TypeScript SDK in the webview,
connected to a small stream that rides on Tauri events and commands (§5.3).
Calqo then does not hand-write JSON-RPC or schema types.

**Protocol version: start with ACP v1.** Antigravity documents v1, Vibe 3.2.4
answers `initialize` with v1, and the Claude adapter serves v1 by default. ACP
v2 is still a preview. Negotiate the version in `initialize`; Phase 0 confirms
v1 with the Codex adapter.

#### 5.2.1 Target agents

Checked on 2026-12-17 against vendor docs, adapter READMEs and the ACP
registry. Only Vibe's `initialize` reply was tested on a real install; no
prompt has been sent to any agent yet.

| Agent | ACP route | Launch | Known so far | Still to check |
| --- | --- | --- | --- | --- |
| **Claude** (shown as "Claude Agent") | Adapter, `@agentclientprotocol/claude-agent-acp` (npm, or a standalone binary that bundles the Claude CLI) | `claude-agent-acp`, API key only (§5.2.2) | Images, permission requests and client MCP servers | Whether a saved Claude login can be reliably ignored; strict MCP isolation; HTTP MCP with a Bearer header |
| **Codex** | Adapter, `@agentclientprotocol/codex-acp` (npm; bundles a compatible Codex) | `codex-acp`, with `CODEX_PATH` set to the user's own `codex` | HTTP MCP, images, ChatGPT or API-key sign-in, sandbox modes, mid-turn steering through an extension | Which Codex versions the adapter accepts; MCP isolation |
| **Antigravity** | Native, ACP v1 | `agy acp --process-per-session` | Images, load and resume, steering, `--sandbox`; reuses the CLI's cached sign-in; returns `-32000` when signed out | HTTP MCP passed in `session/new`; MCP isolation |
| **Mistral Vibe** | Native, ACP v1 | `vibe-acp`, installed with the `vibe` CLI | HTTP MCP, images, `loadSession`, browser sign-in (from `initialize` on 3.2.4) | Mid-turn messages; MCP isolation, since it also loads the servers in its `config.toml` |

- **Adapters.** Only Claude and Codex can reach `adapter-missing` (§6.6).
  Calqo points the Codex adapter at the user's installed CLI, so the chat uses
  that CLI's version and sign-in. The Claude adapter does **not** use the
  user's `claude` or its sign-in (§5.2.2).
- **Antigravity means the CLI.** The desktop app or IDE alone may not put `agy`
  on the machine, so detection looks for `agy` and offers the CLI install.
- **Gemini CLI is not a target.** Antigravity is the Google agent for this
  feature.
- **Vendor terms.**
  - *Antigravity:* its terms explicitly permit wrapping the unmodified harness
    in a third-party interface through ACP.
  - *Claude:* see §5.2.2.
  - *Codex and Mistral Vibe:* not reviewed yet.

#### 5.2.2 Claude: rules from Anthropic's terms

Read on 2026-12-17. This is our cautious reading, not legal advice. Re-read the
sources before building and again before release.

**What Anthropic says**

- Unless previously approved, third-party developers may not offer claude.ai
  login or rate limits for their products, including agents built on the Agent
  SDK. They should use API keys.
- Developers may not route requests through Free, Pro, Max or Ultra
  credentials on behalf of their users, or collect, store or intermediate
  claude.ai credentials or session tokens.
- Users may sign in to the **unmodified** Claude Code binary with their own
  subscription. A product that preinstalls or runs Claude Code must accept the
  Commercial Terms, leave the binary unmodified, and not remove or restrict any
  of its sign-in methods.
- Anthropic's docs describe `claude -p` as the Agent SDK used through the CLI.
  Replacing the adapter with a native `claude -p` driver therefore does not
  clearly avoid the first rule.
- A Help Center article says Agent SDK, `claude -p` and third-party app usage
  still draws from subscription limits. That describes billing; it is not
  permission to offer it.

**What Calqo does**

| Route | Sign-in | Status |
| --- | --- | --- |
| **A. Claude Code in its own window**, drawing through Calqo's MCP server | The user's own, inside Claude Code | Ships today; unchanged. The route for subscription users. |
| **B. Claude Agent in the Agent tab**, through the adapter and its bundled CLI | Anthropic API key from the Claude Console, billed to the user | In the first release. |
| **C. Claude in the Agent tab on a subscription** | The user's Claude plan | **Not built or offered** without Anthropic's written approval. |

**Rules for route B**

- Calqo never shows a Claude.ai sign-in, runs `claude auth login` or
  `claude setup-token` for the user, or reads, copies or forwards Claude's
  stored credentials or `CLAUDE_CODE_OAUTH_TOKEN`.
- With no API key, the composer offers two choices: **Add API key**, or **Use
  Claude Code in its own window** (route A). It never falls back to a saved
  Claude login.
- Phase 0 must prove this on a machine that is already signed in to Claude
  Code: without a key the chat refuses to start, and with one the usage lands
  on the key. If it cannot be proven, route B does not ship and Claude stays on
  route A.
- Route B uses the adapter's bundled CLI, unmodified. Calqo does not point it
  at the user's `claude`, because limiting that binary to API keys could
  conflict with the rule against restricting its sign-in methods.
- The key is the user's own, entered for this purpose and kept in Stronghold.
  It is given only to the Claude process, never to another agent. The first-run
  note says that usage is billed to that key.
- A chat turn starts only when the user sends a message. Calqo does not start
  Claude in the background.

**Naming.** The picker says **Claude Agent**, as Anthropic's branding rules
prefer. "Claude Code" appears only as plain text for the real product (route
A). No Anthropic or Claude Code logos, and nothing that suggests a partnership
or endorsement.

**Kite is not a precedent.** Its docs say it runs Claude Code with the user's
own account and shows an *Authenticate* button. They do not say how it connects
or whether Anthropic approved it.

**To unlock route C**, the project owner asks Anthropic, and the written answer
is recorded here. Draft question:

> Calqo is an open-source, local desktop design app. May it start the user's
> own installed, unmodified Claude Code, or the Claude Agent SDK through the
> Agent Client Protocol adapter, and show the conversation in its own panel,
> when the user has already signed in to Claude Code with their own Claude
> subscription? Calqo would not offer a Claude login, and would not read, store
> or proxy credentials. If this is allowed, are there conditions on naming,
> sign-in or distribution?

### 5.3 Rust: `agent_host`

Add a new module, `src-tauri/src/agents/`, separate from `mcp/`.

- **`registry.rs`: the agents Calqo knows.** A built-in table of agent id,
  display name, launch command and arguments, install hint, sign-in hint, docs
  URL, and whether an adapter is needed. A user-defined **Custom agent** entry
  (command + args) covers anything else that speaks ACP, the same way
  `ai-providers.md` offers a custom endpoint.
- **`detect.rs`: find the binaries.** Looks for each one in the user's real
  `PATH` (see §6.6), reports `installed`, and runs a cheap readiness probe. ACP
  `initialize` returns `authMethods`; an auth error on `session/new` means
  "needs sign-in".
- **`process.rs`: run the child.** Spawns it with piped stdin, stdout and
  stderr, a controlled working directory (§6.4) and a cleaned environment.
  - stdout is framed into lines and emitted as `calqo-agent-msg` events keyed
    by chat id.
  - An `agent_send(chatId, line)` command writes to stdin.
  - stderr goes to a rotating per-chat log, as `apple-fm.log` does.
  - It kills the process tree on chat close, app exit or a crash, and reports
    the exit to the webview.
- **`mod.rs`: Tauri commands.**
  - `agent_list` (registry + detection)
  - `agent_start(chatId, agentId, cwd)` → pid
  - `agent_send`, `agent_stop`
  - `agent_open_install(agentId)` / `agent_open_signin(agentId)`, which open
    Terminal with the documented command, mirroring Kite

Rust does **not** parse ACP. It only moves lines, so it stays as thin as
`mcp/bridge.rs`.

### 5.4 TypeScript: chat client, store, UI

- **`src/lib/adapters/agentHost.ts`** (with a browser stub). This is the
  native-ready seam CLAUDE.md asks for: it wraps the Tauri commands and events
  as a duplex stream.
- **`src/editor/agentChat/`**:
  - `acpClient.ts`: the ACP SDK client connection over the adapter stream. It
    implements the client callbacks: `requestPermission`, `sessionUpdate`, and
    no filesystem or terminal capabilities (§6.4).
  - `context.ts`: builds the per-prompt context block (§6.5).
  - `transcript.ts`: reduces ACP updates into a renderable transcript (messages,
    tool calls, plans, permission cards). This is pure and unit-tested.
  - `persistence.ts`: stores chats per project through the storage adapter
    (§6.7).
- **`src/lib/state/agentChatStore.ts`**: a new store holding chats, active
  chat, streaming state and pending permissions. It sits beside `mcpStore`; it
  is not `projectStore`, because chats are not project content.
- **`src/app/shell/agent/`**: `AgentPane.tsx` (the inspector tab),
  `AgentComposer.tsx` (chips, attachments, agent and model menu, permission
  mode, Stop), `AgentMessage.tsx`, `AgentToolCall.tsx`,
  `AgentPermissionCard.tsx` and `AgentReadiness.tsx`. Built from
  `src/components/glass/`.

---

## 6. Design decisions

### 6.1 Tie MCP calls to their chat

Today one global token authenticates every client, and one global
`sessionWriteGranted` grants writes. An embedded chat needs its own identity
so Calqo can:

- show each tool call in the right chat
- apply that chat's permission choice
- revoke access when the chat closes

The plan:

- **A token per chat.** `agent_start` mints a random per-chat token and
  registers it with the MCP server as `token → chatId`. `require_bearer`
  accepts:
  - the **global** token, only while external Agent drawing is enabled
    (today's behaviour)
  - a **chat** token, only while that chat's process is alive. Closing the
    chat removes it.
- **The chat id travels with each call.** The auth middleware puts the
  resolved `chatId` into the request extensions. `CalqoMcpServer` reads it,
  and `BridgeRequestPayload` gains `chatId: Option<String>`. `bridge.ts` routes
  activity and permissions by it.
- **The server starts on demand.** Opening the first chat starts the server
  even if external Agent drawing is off. In that state only chat tokens are
  accepted, so turning external access off stays meaningful.
- **Grants live per chat.** `ensureWritePermission(client, chatId)` reads that
  chat's grant instead of the global one.
- **Settings changes never restart a live chat's server.** Today
  `mcp_start_server` shuts the old server down before starting a new one, and
  `mcp_stop_server` stops it. That would cut every running chat's MCP session.
  Instead, toggling external access or regenerating the global token only
  changes which tokens `require_bearer` accepts, through shared state, with no
  restart. The server stops only when external access is off and no chat is
  open.
- **Each chat is pinned to its project.** Today tools without a `projectId`
  default to the *active* project (`handleProjectSummary` in `bridge.ts`).
  Chats are per project, so switching tabs mid-turn would send edits to the
  wrong file. For chat calls, the bridge fills in or checks `projectId` against
  the chat's project, and refuses a call aimed at any other project with a
  clear error. A chat whose project is closed pauses with a notice rather than
  failing silently.

### 6.2 One approval surface, not two

Two systems can each ask:

1. The **agent's own** permission system. For example, Claude Code asks before
   it calls an MCP tool or runs `Bash`. Over ACP this arrives as
   `session/request_permission` with options such as allow once, allow always
   and reject.
2. **Calqo's** write gate (`permissions.ts`), today a modal.

Rules:

- **Calqo's own tools are approved by Calqo only.** When the agent asks
  permission to call a tool on the embedded server, Calqo answers allow, so
  there is no double prompt. Calqo's gate then decides, inline. This
  auto-approval applies only when the request clearly identifies the embedded
  server *and* a `calqo_*` tool. How each adapter names the server in a
  permission request is a Phase 0 check. If the source cannot be identified,
  for example when the §6.3 fallback leaves the user's own `calqo` entry
  loaded, Calqo shows the card instead.
- **Calqo's gate renders inline for chats.** `permissions.ts` gains a chat
  path: when `chatId` is set, it pushes a permission card into that chat
  (**Allow for this chat / Allow once / Deny**) instead of `dialog.confirm`.
  External clients keep the modal.
- **Every other request the agent raises is shown to the user**: shell
  commands, file edits, web fetches. Each appears as an inline card with the
  agent's own options, mapped to the ACP option ids. Calqo never
  auto-approves these. Calqo can only show requests the agent actually raises:
  the agent runs with the user's own settings, so actions the user has already
  allowed in that agent may run without asking. The Agent tab's first-run note
  says so.
- **A permission-mode switch under the composer** (as in Kite):
  - **Calqo only** (default): Calqo writes follow the chat's grant; every
    other request the agent raises is shown.
  - **Ask for everything**: Calqo writes ask too.
  - There is no "auto-run shell" in v1 (§6.4).

Read-only mode (`permissionMode: 'read'`) still applies globally and wins.

### 6.3 No duplicate server, no stray connectors

Users who ran one-click setup already have a `calqo` entry in their agent's
config. If the chat agent loads both that entry and the server Calqo passes in
`session/new`, then:

- there are two copies of every tool
- calls on the global token are attributed to "external"
- if external access is off, they fail confusingly

The plan:

- **Isolate the session where the agent allows it.** Name the embedded server
  `calqo` and ask the adapter or agent to load **only** the session's MCP
  servers. Kite's chat agent loads none of the user's other connectors, so it
  starts faster and stays scoped. Claude Code has a strict MCP-config mode;
  whether its ACP adapter exposes it, and what Codex, Antigravity and Mistral
  Vibe offer, is a **Phase 0 check**.
- **Fallback where the agent cannot be isolated:**
  - name the embedded server `calqo_chat`
  - tell the agent in the session's first context block to use only
    `calqo_chat`
  - have the bridge refuse global-token calls that arrive while a chat from
    the same client is mid-turn, with an error that names the right server
- **Fallback for agents without HTTP MCP.** If an agent only supports stdio
  MCP servers, ship a tiny stdio→HTTP shim, `calqo-mcp-stdio`, as a Tauri
  sidecar. It forwards to the loopback server with the chat token, which it
  reads from an environment variable, never from argv.

### 6.4 What a coding agent can reach on the machine

Calqo is starting a coding agent with its own shell, file and web tools. That
is more power than Calqo needs. The plan:

- **A working directory per chat.** Each chat gets its own folder **outside
  Calqo's app-data folder**, for example
  `~/Library/Application Support/Calqo Agent Chats/<chatId>/`. App data holds
  the settings store (with the global pairing token) and the Stronghold file,
  so an agent working there would sit right next to them. The folder is empty
  apart from a short
  `CALQO.md`/`AGENTS.md` that explains the job: "you are designing in Calqo;
  use the `calqo` tools; save generated images here and pass their path to
  `calqo_insert_image`". This replaces the downloadable skill files for chat
  users and gives the agent a neutral place to start. It is **not** a
  sandbox: whether each agent reads or writes outside its working directory
  without asking is a Phase 0 check.
- **Images.** `calqo_insert_image` already prefers an absolute path to a local
  file. Images the agent generates or downloads go in the chat folder. That
  folder is deleted when the chat is deleted, after confirmation.
- **No client filesystem or terminal capabilities.** Calqo does **not**
  advertise ACP's `fs` or `terminal` capabilities. The agent therefore uses its
  own tools, which still raise permission requests that Calqo shows (§6.2).
  Calqo never runs commands for the agent.
- **No auto-run shell in v1.** Unlike Kite's *Auto* mode, Calqo itself never
  answers a non-Calqo request on the user's behalf in v1. A sandboxed *Auto* mode, using the agents' own
  sandbox settings where they exist, can come later once each agent's sandbox
  has been checked.
- **Prompt-injection warning.** Agents read web pages and pasted text. The
  Agent tab's first-run note says so, as Kite's docs do, and points to the
  permission switch.
- **A cleaned environment.** The child inherits `PATH`, `HOME`, the locale
  and the agent's own config variables. The one exception is the Anthropic key
  the user adds for Claude Agent, which goes only to that process (§5.2.2). It
  does **not** get Calqo's other provider keys; those stay in Stronghold and
  are never put into the environment.

### 6.5 Context sent with each prompt

Each user message becomes ACP prompt content made of:

1. **The user's text.**
2. **A short context block** (text or an ACP resource), built in
   `context.ts`:
   - project id and name
   - active artboard id, size and name
   - the current `revision`
   - the active content locale and the registered locales
   - the selected layers as `{id, name, type}` (the chips, capped at 20)

   This lets the agent skip a `calqo_get_status` round trip, and "this" means
   the selection.
3. **Attachments.** Up to four images (pasted, dropped or picked), sent as ACP
   image blocks only when the agent advertises image prompt support. Otherwise
   the attach button is disabled with a tooltip.
4. **Optionally, a preview** of the current artboard, which the user can turn
   on per chat. This reuses `renderMcpPreview`.

The session's **first** prompt also carries a one-time instruction block
generated from `MCP_AGENT_QUICK_GUIDE`, so `src/editor/mcp/guide.ts` stays the
single source of agent guidance.

### 6.6 Starting CLIs from a GUI app

macOS GUI apps do not inherit the shell's `PATH`, so tools installed through
nvm, bun, volta or `~/.local/bin` are invisible to them. `find_claude` already
works around this with a hard-coded candidate list. The plan:

- **Read the real `PATH` once** with the user's login shell, for example
  `$SHELL -lic 'printf %s "$PATH"'`, with a timeout and output sanitising.
  Cache it, and merge it with the known candidate folders.
  `setup.rs::find_claude` then uses the same resolver.
- **Binaries to find:** `claude-agent-acp` (plus `claude`, for route A only), `codex` and
  `codex-acp`, `agy`, and `vibe-acp`.
- **Detection states per agent:** `missing`, `adapter-missing`, `installed`,
  `needs-sign-in`, `ready`, `error`. These map to Kite-style single buttons.
- **Claude differs:** `needs-sign-in` means "no API key", and Calqo never opens
  a Claude login (§5.2.2).
- **Install and sign-in open Terminal** with the documented command
  pre-typed, and the user runs it there. Calqo never installs packages itself
  and never handles agent credentials. Each agent's own login flow writes its
  own credential store.
- **Re-check on focus.** When the Calqo window regains focus, it re-runs
  detection, so it notices once the user finishes in Terminal without a
  restart.
- **Platforms.** v1 is macOS only, like Agent drawing. Windows and Linux need
  their own Terminal launch and `PATH` logic. Track them as follow-ups.

### 6.7 Persistence and privacy

- **Where chats are stored.** Transcripts live per project in local storage,
  through a new adapter table (`agentChats`, keyed by project id and chat id).
  They are **not** stored in the `.calqo` file, not in exports, and **not** in
  backups by default. They can contain pasted text and agent output the user
  would not expect to travel with a design.
- **Resuming.** If the agent advertises `loadSession`, Calqo stores the agent's
  session id and resumes with `session/load`. Otherwise, reopening a chat shows
  the transcript read-only, with a "Continue in a new session" action that
  seeds a short summary.
- **Deletion.** Deleting a project or a chat removes its transcript and its
  working folder, after confirmation.
- **Disclosure.** Calqo sends nothing anywhere itself. The agent talks to its
  own provider under the user's account. A sentence in `ai-providers.md` and in
  the Agent tab's first-run note says this plainly.

### 6.8 Live feedback on the canvas

- **Status pill.** While a chat's tool call is applying, `mcpStore.applying`
  (already present) drives a pill in the status bar and an outline around the
  artboard being edited: "Claude is editing *Story 1*".
- **Undo.** Each batch remains one undo step. The chat's tool-call row offers
  **Undo this step** only while that batch is still the top of the undo stack.
  Calqo never rewrites history.
- **Notification.** When a turn ends or needs input while the window is
  unfocused, Calqo shows a notification and a dot on the Agent tab.

### 6.9 Browser build

The browser app cannot start processes. The Agent tab shows the same
explanation as today's Agent drawing pane and offers the downloadable skill
files. It does not offer a chat.

---

## 7. UI

- **Inspector tab.** A new **Agent** tab in `Inspector.tsx`, present in both
  modes (a fourth tab in Design, a third in Animate). A widen control lets the inspector
  grow for long conversations and remembers its width per user.
- **Chat list.** A header menu lists the project's chats, newest first, with a
  **New chat** button.
- **Composer, top to bottom:**
  - selection chips (each removable)
  - attachments
  - the text field
  - a footer row: agent and model menu, effort (if offered), permission mode,
    and Send/Stop
- **Transcript.** Message bubbles stream markdown. Tool calls show as rows:
  - Calqo tools get friendly labels ("Applied 6 operations", "Inserted image")
    and a preview thumbnail when the result has one
  - other tools show the agent's title and kind

  The agent's plan, if sent, shows as a checklist. Thinking, if the agent
  streams it, is collapsed by default.
- **Readiness.** If the selected agent is not ready, the composer is replaced
  by one button (Install, Sign in or Retry) with one line explaining why.
- **Settings ▸ Agent drawing.** A new **Agents** section lists detected
  agents, their state, and a Custom agent editor. The existing external-client
  setup stays below, retitled "Use Calqo from another app".
- **Strings.** Every string lands in `src/locales/en` and `src/locales/fr`.
- **Theming.** Light, dark and `data-transparency="solid"` are all checked.

---

## 8. Security review

| Risk | Mitigation |
| --- | --- |
| Another local process uses a chat token | Tokens are random, per chat, and live in memory only; they are never written to agent configs. The server stays loopback-only with its existing `Host` checks. |
| The agent is talked into running shell commands (prompt injection through web or pasted text) | Calqo never auto-approves non-Calqo requests and shows every request the agent raises (§6.2). Actions the user pre-allowed in their agent's own settings can still run, so the first-run note warns about it (§6.4). |
| The agent reads the user's files | The working directory is a chat folder outside Calqo's app data. Calqo does not advertise `fs` capabilities. Whether each agent asks before reaching outside its folder is checked in Phase 0 and documented per agent. |
| Calqo's provider keys leak to the agent | Keys are never put in the child's environment, the context or the transcript. Exception: Claude Agent receives the Anthropic key the user added for it (§5.2.2), so its shell commands could read that key; they always need approval in v1 unless the user pre-allowed them. |
| A runaway or hung process | One process per chat, killed on close, exit or crash. A stalled prompt gets a visible Stop, and `session/cancel` is followed by a kill after a grace period. |
| Approval fatigue leads to blind "Allow" | Per-chat grants for Calqo writes; inline cards say exactly what will run. |
| Transcripts leak through shared files | Not in `.calqo`, exports or backups (§6.7). |
| Vendor terms on subscription use | For Codex, Antigravity and Vibe, Calqo launches an agent that signs in by itself; Calqo never sees or proxies those credentials. Claude Agent uses an API key only (§5.2.2). Still, check each vendor's terms for third-party clients before naming an agent as supported (§12). |

---

## 9. Implementation plan

Each phase ends in something testable. Keep the status banner at the top
current as phases land, as the other plans do.

### Phase 0: Spike (2–3 days)

**Goal:** turn the "verify" notes into facts before writing production code.

- Starting from a throwaway Rust test binary, drive all four target agents
  (Claude Code, Codex, Antigravity, Mistral Vibe) through ACP: `initialize` →
  `session/new` (with `calqo` as an HTTP MCP server) → `session/prompt` →
  stream → `session/request_permission` → `session/cancel`.
- For each agent, record:
  - the tested agent and adapter versions, and the install command
  - HTTP MCP support, including the per-chat Bearer header
  - its MCP tool-call timeout. Vibe's default is 60 seconds for configured
    servers, and an inline approval (§6.2) can keep a call waiting longer
  - whether user-level MCP servers can be excluded (§6.3)
  - image prompt support
  - `loadSession` support
  - how it reports "not signed in"
  - its own sandbox options, and whether it asks before reading or writing
    outside its working directory
  - how its permission requests identify the MCP server and tool (§6.2)
  - its terms for third-party clients
  - for Claude, proof that a saved Claude login is never used (§5.2.2)
- Confirm two Calqo-side assumptions:
  - rmcp lets tool handlers read the HTTP request extensions set by the auth
    middleware (§6.1 depends on it)
  - the ACP TypeScript SDK runs in the webview over a custom stream
- Decide whether any agent needs a native driver (option C's exceptions).

**Done when:** a short results table is appended to this document as §13, and
§5.2's protocol version is confirmed for all four target agents.

### Phase 1: Process host and detection (≈ 1 week)

- `src-tauri/src/agents/`: registry, login-shell `PATH` resolver, detection,
  process lifecycle, stdio framing, logs, cleanup on exit. Switch
  `find_claude` to the shared resolver.
- Commands: `agent_list`, `agent_start`, `agent_send`, `agent_stop`,
  `agent_open_install`, `agent_open_signin`.
- `src/lib/adapters/agentHost.ts` (Tauri implementation + browser stub),
  exported from `src/lib/adapters/index.ts`.
- Rust tests:
  - framing over a fake child that echoes JSON lines
  - kill on stop
  - `PATH` parsing
  - registry serialisation

**Done when:** Settings shows all four target agents with correct states, and a
debug command can round-trip `initialize` with each of them.

### Phase 2: MCP session binding and approvals (≈ 3–4 days)

- Per-chat token registry in `McpShared`. Change `require_bearer` to accept the
  global token (only while external access is enabled) or a live chat token,
  and to put `chatId` into request extensions. Toggling external access or
  regenerating the global token updates the accepted tokens without
  restarting the server.
- Pin each chat to its project in `bridge.ts` (§6.1).
- `chatId` on `BridgeRequestPayload`. `bridge.ts` routes activity by chat.
- `permissions.ts`: per-chat grants and an inline approval path. Keep the
  modal for external clients.
- Start the server on demand for chats.
- Tests:
  - Rust: token acceptance matrix (external on or off × chat token live or
    dead)
  - TS: permission routing per chat; a global grant does not leak into chats
    and vice versa

**Done when:** an agent started from a debug command can draw through MCP with
its chat token while external Agent drawing is off; keeps drawing when external
access is toggled; refuses edits to another project; and gets 401 once the chat
is closed.

### Phase 3: ACP client and chat store (≈ 1 week)

- Add the ACP TypeScript SDK and wire `acpClient.ts` to the adapter stream.
- `agentChatStore.ts`, plus `transcript.ts` as a pure reducer from ACP updates
  to view state.
- Auto-allow agent-side permission requests for embedded `calqo` tools; queue
  every other request as a permission card.
- Cancellation, mid-turn messages where the agent supports them, crash
  reporting.
- `context.ts`: the per-prompt context block and first-prompt guide from
  `guide.ts`.
- Unit tests:
  - transcript reducer over recorded ACP sessions from Phase 0 (kept as
    fixtures)
  - context builder (selection cap, locales)

**Done when:** a minimal unstyled panel can hold a full conversation that
edits the canvas, with inline approvals and Stop.

### Phase 4: Agent tab UI (≈ 1 week)

- `src/app/shell/agent/*`: the Agent inspector tab, composer (chips,
  attachments, agent and model menu, permission mode, Send/Stop), transcript
  rendering, tool-call rows with preview thumbnails, readiness buttons.
- Status-bar pill and artboard outline while applying. Notifications.
- All strings in en and fr; light, dark and solid transparency checked.
- Component tests in the style of `agentDrawingPane.test.tsx`.

**Done when:** the §4 walkthrough works end to end with Claude Agent (API key), Codex,
Antigravity and Mistral Vibe.

### Phase 5: Persistence and polish (≈ 3–4 days)

- `agentChats` storage table and per-project chat list. `session/load` where
  supported; otherwise read-only history plus "Continue".
- Chat working folders: create, the `AGENTS.md` brief, delete with the chat.
- Exclude chats from `.calqo`, exports and backups, with tests.
- Docs:
  - a new "Agent chat" section in `ai-providers.md`
  - update `mcp-known-limitations.md`
  - add the feature to `roadmap-1.0.md` or its successor
  - update this plan's status banner

**Done when:** chats survive an app restart and none of their content appears
in an exported `.calqo` file or a backup.

### Phase 6 (optional): Native drivers and Auto mode

- A native driver only for an agent Phase 0 showed needs one. It translates
  into the ACP event model so the UI is unchanged.
- An *Auto* permission mode that relies on each agent's verified sandbox.
- Windows and Linux process and Terminal handling.

---

## 10. Alternatives considered

- **Keep chat outside Calqo (today).** No work, but it keeps every gap listed
  in §3.
- **Build an in-app agent loop on the existing provider layer**
  (`src/editor/ai/`, which already streams from Anthropic, OpenAI, Gemini,
  Ollama and others with the user's own key). Calqo would run the tool loop
  itself against the executor. This is feasible and would work in the browser
  too, but it is **bring your own key, not bring your own agent**:
  - it bills API usage rather than the user's subscription
  - it ignores the agent's own skills, memory and settings
  - it makes Calqo responsible for an agent loop, context management and model
    quirks that the agents already handle

  It remains a sensible *separate* idea: a multi-turn upgrade of *Edit with
  AI* for people without a coding agent. It is out of scope here.
- **Native drivers only (option B).** Higher fidelity for two agents, but
  several protocols to track. Rejected as the default, kept as Phase 6.
- **Embedding the agent's terminal UI** (a PTY in a panel). Simple to wire, but
  it gives no structured tool calls, no inline approvals and no selection
  context, so it would not feel native. Rejected.

---

## 11. Effort and risks

**Effort:** about **4–6 weeks** for one developer through Phase 5, spike
included. The phase estimates add up to roughly four and a half weeks before
review, fixes and release checks. The range depends mostly on Phase 0's findings: how many
adapters are solid, and whether server isolation (§6.3) works without
fallbacks.

| Risk | Likelihood | Impact | Response |
| --- | --- | --- | --- |
| An adapter lags its agent, or breaks on an agent update | Medium | Medium | Pin tested versions in the registry; show the agent version in Settings; option C's native-driver exception. |
| An agent cannot be stopped from loading the user's `calqo` entry | Medium | Low–medium | §6.3 fallback naming and routing. |
| An agent lacks HTTP MCP | Low–medium | Medium | stdio shim sidecar (§6.3). |
| `PATH` detection misses unusual setups | Medium | Low | Custom-path override per agent in Settings. |
| Vendor terms restrict third-party clients on subscriptions | Confirmed for Claude without approval; unknown for Codex and Vibe | High for that agent | Claude follows §5.2.2. For the others, check in Phase 0; mark an agent "supported" only after checking its terms. |
| Protocol churn (ACP v1 → v2) | Medium | Medium | Use the SDK; negotiate the version in `initialize`; keep recorded fixtures so regressions show up in tests. |

---

## 12. Open questions

1. **Decided (2026-12-17):** the supported agents at launch are Claude Code,
   Codex, Antigravity and Mistral Vibe. Anything else that speaks ACP,
   including OpenCode and Gemini CLI, goes through **Custom agent**, untested.
   In-app Claude uses an API key; subscription use stays in Claude Code's own
   window unless Anthropic approves route C in writing (§5.2.2).
2. Chats are pinned to their project (§6.1). Should `create_project` be
   allowed from a chat at all? The proposal is to allow it only when the user
   starts the chat from **New project with agent**, and to re-pin the chat to
   the new project.
3. Should chat transcripts be offered as an opt-in part of backups later?
4. Should *Edit with AI* eventually route to the selected agent when one is
   ready, so there is a single AI entry point?
5. Should the existing one-click setup for external clients (`setup.rs`) also
   gain Mistral Vibe? In-app chat does not need it.

---

## Sources

- Kite (kite.new) docs: [Working with agents](https://kite.new/docs/agents),
  [Kite for Mac and Windows](https://kite.new/docs/mac),
  [llms.txt](https://kite.new/llms.txt), checked 2026-12-17.
- [khmuhtadin/kite](https://github.com/khmuhtadin/kite): an unrelated macOS
  app, cited from its description only, as a reference architecture.
- Target agents, checked 2026-12-17:
  [ACP registry](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json);
  [claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp);
  [codex-acp](https://github.com/agentclientprotocol/codex-acp);
  [Antigravity ACP](https://antigravity.google/docs/ide/extensions/acp/) and
  [terms](https://antigravity.google/terms);
  [Vibe in other IDEs](https://docs.mistral.ai/vibe/code/use-vibe-in-other-ides)
  and [Vibe MCP servers](https://docs.mistral.ai/vibe/code/cli/mcp-servers);
  [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
  and [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview);
  [Claude Code headless mode](https://code.claude.com/docs/en/headless);
  [Agent SDK with a Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan).
- Agent Client Protocol: [agentclientprotocol.com](https://agentclientprotocol.com)
  (prompt turn, tool calls, session setup, MCP server configuration);
  [Zed external agents](https://zed.dev/docs/ai/external-agents);
  [JetBrains: bring your own AI agent](https://blog.jetbrains.com/ai/2025/12/bring-your-own-ai-agent-to-jetbrains-ides/).


## 13. Implementation and verification, 2026-12-19

| Agent | Evidence | Remaining work |
| --- | --- | --- |
| Mistral Vibe | A clean profile on 3.2.4 returned ACP v1, HTTP MCP, images, loadSession and browser-auth. Session creation returned −32000 when signed out. A second isolated run reported 3.2.7, offered mode, model and thinking, and sent the expected Bearer header for MCP initialization, initialized notification and tool discovery. | Test an authenticated prompt through the packaged app, browser sign-in, session reload, real permission metadata, image context and tool timeouts. Review terms before release. |
| Codex | Experimental launch path using codex-acp and CODEX_PATH. | Adapter absent on test machine. Verify CLI pairing, HTTP capability and credential handling. |
| Antigravity | Experimental launch path using agy acp --process-per-session. | CLI absent on test machine. Verify HTTP capability, sign-in and process cleanup. |
| Claude Code | Existing external setup remains available. | The API-key isolation proof in §5.2.2 remains open. In-app Claude is disabled. |

The editor uses the official TypeScript SDK v1 interface and one foreground
process. Each launch receives a private ephemeral loopback listener with a
fresh token, unique server alias and a scoped clone of the webview bridge.
This avoids sharing HTTP sessions with the external listener and avoids
depending on rmcp forwarding HTTP extensions. Only the current turn can call
into the project. Changing projects stops the process. Agent binaries are
resolved from absolute PATH entries and known install directories without
running login shell scripts. Install instructions are copyable. Vibe owns the
browser sign-in flow. The native host discards stderr.

The Agent tab works in both inspector modes. It queues follow-ups, renders
streaming replies and tool updates, and offers undo while both the project and
top history entry match the committed edit. The model and effort picker can start the handshake before the first
message. The shield menu controls edit approval independently of other tools.
The transcript groups repeated checks and shows committed edits with previews.
Vibe’s scoped MCP name is matched from tool metadata. Shell command requests
keep the exact command in a disclosure and always require a separate decision. Local history stores text and session identifiers in Dexie,
with short conversation context on failed or unavailable session load. Working
folders are temporary per process. Project creation is disabled for the private
listener. filePath imports accept only the chat folder and the agent's own
generated-image folder. The external tools retain their behavior.

Automated tests use the actual SDK with simulated stdio, the actual MCP editor
dispatcher, local database and undo path. The native suite covers framing and
Bearer separation. The live Vibe checks used an isolated home, with dummy
credentials for the local MCP test. Neither test sent a model prompt.
Inspector checks used a simulated desktop adapter in the in-app browser.

Remaining product work includes custom agents, system notifications,
automatic artboard attachments, complete Markdown rendering, and broader
installation discovery. Agent settings may enable other connectors or
pre-authorized actions. A temporary folder provides no OS sandbox.
