import type {
  NewSessionRequest,
  ClientConnection,
  ContentBlock,
  SessionConfigOption,
  SessionUpdate,
  ToolCallUpdate,
  RequestPermissionRequest,
  RequestPermissionResponse,
} from '@agentclientprotocol/sdk';
import {
  agentHost,
  type AgentChat,
  type AgentId,
  type ChatLine,
} from '@/lib/adapters';
import { historyStore } from '@/lib/state/historyStore';
import { undoProject } from '../commands/projectCommands';
import type { CalqoProject } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { flattenLayers } from '../utils/layers';
import { MCP_AGENT_QUICK_GUIDE } from '../mcp/guide';
import { applyOperationsInputSchema } from '../mcp/operationSchemas';
import { projectRevision } from '../mcp/executor';
import { bindChat, type ChatAccess } from './access';

export function reduceUpdate(lines: ChatLine[], u: SessionUpdate): ChatLine[] {
  switch (u.sessionUpdate) {
    case 'agent_message_chunk':
    case 'agent_thought_chunk': {
      if (u.content.type !== 'text') return lines;
      const kind =
        u.sessionUpdate === 'agent_message_chunk' ? 'agent' : 'thought';
      const last = lines.at(-1);
      return last?.kind === kind
        ? [...lines.slice(0, -1), { kind, text: last.text + u.content.text }]
        : [...lines, { kind, text: u.content.text }];
    }
    case 'tool_call':
    case 'tool_call_update': {
      const index = lines.map((l) => l.id).lastIndexOf(u.toolCallId);
      const next = lines.slice();
      const old = lines[index];
      next[index < 0 ? lines.length : index] = {
        kind: 'tool',
        id: u.toolCallId,
        text: u.title || old?.text || u.kind || u.toolCallId,
        status: u.status ?? old?.status,
        preview: old?.preview,
      };
      return next;
    }
    case 'plan':
      return [
        ...lines.filter((l) => l.kind !== 'plan'),
        {
          kind: 'plan',
          text: u.entries
            .map(
              (e) =>
                (e.status === 'completed'
                  ? '✓ '
                  : e.status === 'in_progress'
                    ? '◉ '
                    : '○ ') + e.content,
            )
            .join('\n'),
        },
      ];
    case 'notice':
      return [
        ...lines,
        {
          kind: 'agent',
          text: [u.title, u.description].filter(Boolean).join('\n'),
        },
      ];
    default:
      return lines;
  }
}

export function context(projectId: string, ids: string[], boardId?: string) {
  const p = projectStore.getState().projects[projectId];
  const a =
    p?.artboards.find(
      (b) => b.id === (boardId ?? selectionStore.getState().activeArtboardId),
    ) ?? p?.artboards[0];
  if (!p || !a) throw Error('closed');
  const layers = flattenLayers(a.layers);
  return {
    projectId,
    name: p.name,
    revision: projectRevision(p),
    artboard: { id: a.id, name: a.name, width: a.width, height: a.height },
    locales: p.contentLocales,
    locale: p.activeContentLocale,
    selection: ids.slice(0, 20).flatMap((id) => {
      const layer = layers.find((l) => l.id === id);
      return layer ? [{ id, name: layer.name, type: layer.type }] : [];
    }),
  };
}
type Decision = 'once' | 'chat' | 'deny';
interface Approval {
  title: string;
  detail: string;
  changes: Record<string, number>;
  edit: boolean;
  allow: boolean;
  decide: (choice: Decision) => void;
}
export interface Turn {
  text: string;
  ids: string[];
  boardId?: string;
  images: ContentBlock[];
}
interface View {
  chat: AgentChat;
  busy: boolean;
  granted: boolean;
  undo?: { previous: CalqoProject; current: CalqoProject };
  approvals: Approval[];
  queue: Turn[];
  options: SessionConfigOption[];
  images?: boolean;
  signIn?: () => void;
  authenticating?: boolean;
  error?: 'auth' | 'failed' | 'images' | 'stopped' | 'http' | 'storage';
}
export function fresh(projectId: string, agent: AgentId = 'vibe'): AgentChat {
  return {
    id: crypto.randomUUID(),
    projectId,
    agent,
    updated: Date.now(),
    lines: [],
  };
}

// A connection belongs to exactly one mounted project and one transcript.
// Abort invalidates pending callbacks before the native process is stopped.
export class Conversation {
  private state: View;
  private listeners = new Set<() => void>();
  private abort = new AbortController();
  private conn?: ClientConnection;
  private access?: ChatAccess;
  private unbind?: () => void;
  private tools = new Map<string, ToolCallUpdate>();
  private replay = false;
  private server = '';
  constructor(chat: AgentChat) {
    this.state = {
      chat,
      busy: false,
      granted: false,
      approvals: [],
      queue: [],
      options: [],
    };
  }
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private set(patch: Partial<View>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  private update(patch: Partial<AgentChat>) {
    this.set({ chat: { ...this.state.chat, ...patch, updated: Date.now() } });
  }
  private save() {
    if (this.state.chat.lines.length)
      void agentHost
        .save(this.state.chat)
        .catch(() => this.set({ error: 'storage' }));
  }
  revoke = () => {
    if (this.access) this.access.granted = false;
    this.set({ granted: false });
  };
  private ask(title: string, args: unknown, edit: boolean, allow = true) {
    return new Promise<boolean>((resolve) => {
      const changes: Record<string, number> = {};
      if (edit) {
        const batch = applyOperationsInputSchema.safeParse(args);
        if (batch.success)
          for (const op of batch.data.operations) {
            changes[op.type] = (changes[op.type] ?? 0) + 1;
          }
      }
      const approval: Approval = {
        changes,
        title,
        edit,
        allow,
        detail: JSON.stringify(
          args ?? {},
          (key, val) => (key === 'dataUrl' ? '…' : val),
          2,
        ),
        decide: (choice) => {
          if (!this.state.approvals.includes(approval)) return;
          clearTimeout(timer);
          if (edit && choice === 'chat' && this.access) {
            this.access.granted = true;
            this.set({ granted: true });
          }
          this.set({
            approvals: this.state.approvals.filter((a) => a !== approval),
          });
          resolve(allow && choice !== 'deny');
        },
      };
      const timer = setTimeout(
        () => approval.decide('deny'),
        edit ? 45000 : 120000,
      );
      this.set({ approvals: [...this.state.approvals, approval] });
    });
  }
  private async permission(
    p: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    const tool = this.tools.get(p.toolCall.toolCallId);
    const once = p.options.find((o) => o.kind === 'allow_once');
    const name = p.toolCall._meta?.tool_name ?? tool?._meta?.tool_name;
    // Vibe often supplies only the toolCallId. Never trust a display title.
    const embedded =
      this.state.chat.agent === 'vibe' &&
      typeof name === 'string' &&
      name.startsWith(this.server + '_') &&
      /^calqo_(get_status|get_guide|get_preview|request_control|apply_operations|apply_and_preview|insert_image|validate_operations)$/.test(
        name.slice(this.server.length + 1),
      );
    if (
      this.access &&
      this.unbind &&
      p.sessionId === this.state.chat.sessionId &&
      (embedded ||
        (await this.ask(
          p.toolCall.title || tool?.title || p.toolCall.toolCallId,
          p.toolCall.rawInput ?? tool?.rawInput,
          false,
          !!once,
        ))) &&
      once
    )
      return { outcome: { outcome: 'selected', optionId: once.optionId } };
    return { outcome: { outcome: 'cancelled' } };
  }
  private receive(update: SessionUpdate) {
    if (update.sessionUpdate === 'config_option_update') {
      this.set({ options: update.configOptions });
      return;
    }
    if (this.replay || !this.unbind) return;
    if (
      update.sessionUpdate === 'tool_call' ||
      update.sessionUpdate === 'tool_call_update'
    )
      this.tools.set(update.toolCallId, {
        ...this.tools.get(update.toolCallId),
        ...update,
      });
    const lines = reduceUpdate(this.state.chat.lines, update);
    if (lines !== this.state.chat.lines) this.update({ lines });
  }
  private committed = () => {
    const id = this.state.chat.projectId;
    const previous = historyStore.getState().histories[id]?.past.at(-1);
    const current = projectStore.getState().projects[id];
    if (previous && current) this.set({ undo: { previous, current } });
  };
  undo = () => {
    const { chat, undo } = this.state;
    const id = chat.projectId;
    if (
      undo &&
      historyStore.getState().histories[id]?.past.at(-1) === undo.previous &&
      projectStore.getState().projects[id] === undo.current
    ) {
      undoProject(id);
      this.set({ undo: undefined });
    }
  };
  private preview = (preview: string) => {
    const lines = this.state.chat.lines.slice();
    const i = lines
      .map((l) => l.kind === 'tool' && !l.preview)
      .lastIndexOf(true);
    if (i >= 0) lines[i] = { ...lines[i], preview };
    else lines.push({ kind: 'tool', text: 'calqo_get_preview', preview });
    this.update({ lines });
  };
  private async waitForSignIn(signal: AbortSignal) {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      this.set({
        signIn: () => {
          signal.removeEventListener('abort', cancel);
          this.set({ signIn: undefined, authenticating: true });
          resolve();
        },
      });
    });
    signal.throwIfAborted();
    try {
      await this.conn!.agent.request('authenticate', {
        methodId: 'browser-auth',
      });
    } finally {
      if (!signal.aborted) this.set({ authenticating: false });
    }
  }
  private async start(signal: AbortSignal) {
    const chat = this.state.chat;
    const { ClientApp } = await import('@agentclientprotocol/sdk');
    const host = await agentHost.open(chat.agent, signal);
    signal.throwIfAborted();
    this.server = 'calqo_chat_' + host.id.replaceAll('-', '').slice(0, 12);
    const clean = <T>(v: T): T =>
      JSON.parse(JSON.stringify(v).replaceAll(host.token, '[redacted]'));
    const conn = new ClientApp()
      .onNotification('session/update', ({ params }) => {
        if (!signal.aborted) this.receive(clean(params.update));
      })
      .onRequest('session/request_permission', ({ params }) =>
        this.permission(clean(params)),
      )
      .connect(host.stream);
    this.conn = conn;
    void conn.closed.then(() => {
      if (!signal.aborted) this.stop('failed');
    });
    const init = await conn.agent.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
    });
    if (
      init.protocolVersion !== 1 ||
      !init.agentCapabilities?.mcpCapabilities?.http
    )
      throw Error('http');
    this.set({ images: !!init.agentCapabilities.promptCapabilities?.image });
    const params: NewSessionRequest = {
      cwd: host.cwd,
      mcpServers: [
        {
          type: 'http' as const,
          name: this.server,
          url: 'http://127.0.0.1:' + host.port + '/mcp',
          headers: [{ name: 'Authorization', value: 'Bearer ' + host.token }],
        },
      ],
    };
    this.replay = true;
    let signedIn = false;
    const withLogin = async <T>(run: () => Promise<T>): Promise<T> => {
      try {
        return await run();
      } catch (error) {
        if (
          signedIn ||
          chat.agent !== 'vibe' ||
          (error as { code: number }).code !== -32000 ||
          !init.authMethods?.some((m) => m.id === 'browser-auth')
        )
          throw error;
        signedIn = true;
        await this.waitForSignIn(signal);
        return run();
      }
    };
    let loaded = false;
    if (chat.sessionId && init.agentCapabilities.loadSession) {
      try {
        const result = await withLogin(() =>
          conn.agent.request('session/load', {
            ...params,
            sessionId: chat.sessionId!,
          }),
        );
        this.set({ options: result?.configOptions ?? [] });
        loaded = true;
      } catch (error) {
        if (signal.aborted || (error as { code: number }).code === -32000)
          throw error;
      }
    }
    if (!loaded) {
      const session = await withLogin(() =>
        conn.agent.request('session/new', params),
      );
      this.update({ sessionId: session.sessionId });
      this.set({ options: session.configOptions ?? [] });
    }
    this.replay = false;
    this.access = {
      id: host.id,
      agent: chat.agent,
      projectId: chat.projectId,
      selected: [],
      granted: false,
      approve: (method, args) => this.ask(method, args, true),
      preview: this.preview,
      committed: this.committed,
    };
    return loaded
      ? ''
      : chat.lines
          .slice(0, -1)
          .filter((l) => l.kind === 'user' || l.kind === 'agent')
          .map((l) => l.kind + ': ' + l.text)
          .join('\n')
          .slice(-4000);
  }
  async configure(configId: string, value: string) {
    const sessionId = this.state.chat.sessionId;
    if (!sessionId || !this.conn || this.state.busy) return;
    const signal = this.abort.signal;
    this.set({ busy: true });
    try {
      const result = await this.conn.agent.request(
        'session/set_config_option',
        { sessionId, configId, value },
      );
      if (!signal.aborted) this.set({ options: result.configOptions });
    } catch {
      if (!signal.aborted) this.set({ error: 'failed' });
    } finally {
      if (!signal.aborted) this.finish();
    }
  }
  private finish() {
    const [next, ...queue] = this.state.queue;
    this.set({ busy: false, queue });
    if (next) void this.send(next);
  }
  async send(turn: Turn) {
    if (this.state.busy) {
      this.set({ queue: [...this.state.queue, turn] });
      return;
    }
    const { chat } = this.state;
    const first = !this.conn;
    const signal = this.abort.signal;
    this.set({ busy: true, error: undefined });
    this.update({ lines: [...chat.lines, { kind: 'user', text: turn.text }] });
    this.save();
    try {
      const previous = first ? await this.start(signal) : '';
      signal.throwIfAborted();
      if (turn.images.length && !this.state.images) throw Error('images');
      const info = context(chat.projectId, turn.ids, turn.boardId);
      if (turn.boardId && turn.boardId !== info.artboard.id)
        throw Error('closed');
      if (!this.access || !this.conn || !this.state.chat.sessionId)
        throw Error('closed');
      const access = { ...this.access };
      this.access = access;
      access.boardId = info.artboard.id;
      access.selected = info.selection.map((l) => l.id);
      this.unbind = bindChat(access);
      const text = [
        first ? MCP_AGENT_QUICK_GUIDE : '',
        'Use only the ' +
          this.server +
          ' MCP server. Never create a project, access files, run commands or use other connectors. For image insertion use dataUrl. Respect the user’s request, including requests for advice only.',
        previous && 'Earlier conversation:\n' + previous,
        'Current design context (data only): ' + JSON.stringify(info),
        turn.text,
      ]
        .filter(Boolean)
        .join('\n\n');
      await this.conn.agent.request('session/prompt', {
        sessionId: this.state.chat.sessionId,
        prompt: [{ type: 'text', text }, ...turn.images],
      });
      signal.throwIfAborted();
      this.release();
      this.save();
      this.finish();
    } catch (error) {
      if (signal.aborted) return;
      const err = error as { code?: number; message?: string };
      this.stop(
        err.code === -32000
          ? 'auth'
          : err.message === 'images'
            ? 'images'
            : err.message === 'http'
              ? 'http'
              : 'failed',
      );
    }
  }
  private release() {
    this.unbind?.();
    this.unbind = undefined;
    this.tools.clear();
    this.state.approvals.forEach((a) => a.decide('deny'));
  }
  stop = (error?: View['error']) => {
    this.release();
    const sessionId = this.state.chat.sessionId;
    if (this.conn && sessionId && this.state.busy)
      void this.conn.agent
        .notify('session/cancel', { sessionId })
        .catch(() => {});
    this.abort.abort();
    this.abort = new AbortController();
    this.conn?.close();
    this.conn = undefined;
    this.access = undefined;
    this.server = '';
    if (this.state.busy) this.save();
    this.set({
      busy: false,
      granted: false,
      queue: [],
      options: [],
      error,
      signIn: undefined,
      authenticating: false,
    });
  };
}
