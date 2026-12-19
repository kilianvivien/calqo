import type { AnyMessage, Stream } from '@agentclientprotocol/sdk';
import { db } from '@/lib/db/dexie';
import { isTauri } from '@/lib/platform/runtime';

export type AgentId = 'vibe' | 'codex' | 'agy';
export type Installed = Record<AgentId | 'claude', boolean>;
export interface ChatLine {
  kind: 'user' | 'agent' | 'thought' | 'tool' | 'plan';
  text: string;
  id?: string;
  status?: string;
  preview?: string;
  edit?: {
    count: number;
    target?: string;
    changes: { type: string; count: number; labels: string[] }[];
    undone?: boolean;
  };
}
export interface AgentChat {
  id: string;
  projectId: string;
  agent: AgentId;
  updated: number;
  lines: ChatLine[];
  sessionId?: string;
}
export const agentHost = {
  available: isTauri && /Mac/.test(navigator.platform),
  async list() {
    if (!this.available) return null;
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<Installed>('agent_list');
  },
  history(projectId: string) {
    return db.agentChats
      .where('projectId')
      .equals(projectId)
      .reverse()
      .sortBy('updated');
  },
  save(chat: AgentChat) {
    // Previews and attachments only live for the current conversation.
    return db.transaction('rw', db.projects, db.agentChats, async () => {
      if (!(await db.projects.get(chat.projectId))) return;
      return db.agentChats.put({
        ...chat,
        lines: chat.lines.map((line) => ({ ...line, preview: undefined })),
      });
    });
  },
  remove(id: string) {
    return db.agentChats.delete(id);
  },
  async open(agent: AgentId, signal: AbortSignal) {
    if (!this.available) throw Error('unsupported');
    const id = crypto.randomUUID();
    const [{ invoke }, { listen }] = await Promise.all([
      import('@tauri-apps/api/core'),
      import('@tauri-apps/api/event'),
    ]);
    let controller: ReadableStreamDefaultController<AnyMessage>;
    const stream: Stream = {
      readable: new ReadableStream({
        start(c) {
          controller = c;
        },
      }),
      writable: new WritableStream({
        write(message) {
          return invoke<void>('agent_send', { id, message });
        },
      }),
    };
    const off = await listen<{ id: string; message: AnyMessage | null }>(
      'agent-frame',
      ({ payload }) => {
        if (payload.id !== id || signal.aborted) return;
        if (payload.message) controller.enqueue(payload.message);
        else controller.close();
      },
    );
    try {
      signal.throwIfAborted();
      const info = await invoke<{ cwd: string; token: string; port: number }>(
        'agent_start',
        { agent, id },
      );
      const stop = () => {
        window.removeEventListener('pagehide', stop);
        off();
        void invoke('agent_stop', { id }).catch(() => {});
      };
      if (signal.aborted) {
        stop();
        signal.throwIfAborted();
      }
      window.addEventListener('pagehide', stop, { once: true });
      signal.addEventListener('abort', stop, { once: true });
      return { ...info, stream, id };
    } catch (error) {
      off();
      throw error;
    }
  },
};
