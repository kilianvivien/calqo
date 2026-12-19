import { afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ApprovalCard } from '@/app/shell/agent/Approvals';
import { groupActivity } from '@/app/shell/agent/groupActivity';
import { embeddedTool, describeRequest } from '@/editor/agents/approval';
import { AgentPane } from '@/app/shell/agent/AgentPane';
import { Conversation, fresh, reduceUpdate } from '@/editor/agents/chat';
import { bindChat } from '@/editor/agents/access';
import { dispatch } from '@/editor/mcp/bridge';
import { agentHost, storage } from '@/lib/adapters';
import { createDefaultProject } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import { mcpStore } from '@/lib/state/mcpStore';

function open() {
  const project = createDefaultProject({ name: 'Chat test' });
  projectStore.getState().upsertProject(project);
  workspaceStore.getState().openTab(project.id, true);
  return project;
}
const edit = {
  chatId: 'test',
  method: 'apply_operations',
  args: {
    operations: [
      {
        type: 'addLayer',
        layer: {
          id: 'heading',
          type: 'text',
          name: 'Headline',
          x: 10,
          y: 10,
          w: 400,
          h: 100,
          text: { en: 'Hello' },
          style: {},
        },
      },
    ],
  },
};
const available = agentHost.available;
afterEach(() => {
  vi.restoreAllMocks();
  agentHost.available = available;
  workspaceStore.setState({ activeProjectId: null, openTabIds: [] });
  mcpStore.setState({ sessionWriteGranted: false });
});
describe('Agent chat', () => {
  it('runs the SDK handshake, streams, gates a real undoable batch and revokes access', async () => {
    const p = open();
    const chat = new Conversation(fresh(p.id));
    const frames: Array<{ id?: string | number | null; method?: string }> = [];
    let reply: (message: object) => void;
    vi.spyOn(agentHost, 'save').mockResolvedValue('test');
    vi.spyOn(agentHost, 'open').mockResolvedValue({
      cwd: '/tmp/mock',
      port: 1234,
      id: 'test',
      token: 'fake-token',
      stream: {
        readable: new ReadableStream({
          start(controller) {
            reply = (message) =>
              controller.enqueue({ jsonrpc: '2.0', ...message });
          },
        }),
        writable: new WritableStream({
          write(msg) {
            frames.push(msg);
            if (msg.method === 'initialize')
              reply({
                id: msg.id,
                result: {
                  protocolVersion: 1,
                  agentCapabilities: { mcpCapabilities: { http: true } },
                },
              });
            if (msg.method === 'session/new')
              reply({ id: msg.id, result: { sessionId: 'session' } });
            if (msg.method === 'session/prompt') {
              for (const text of ['Draft', ' ready'])
                reply({
                  method: 'session/update',
                  params: {
                    sessionId: 'session',
                    update: {
                      sessionUpdate: 'agent_message_chunk',
                      content: { type: 'text', text },
                    },
                  },
                });
            }
          },
        }),
      },
    });
    try {
      await chat.connect();
      expect(chat.snapshot().connected).toBe(true);
      expect(frames.map((f) => f.method)).toEqual([
        'initialize',
        'session/new',
      ]);
      const pending = chat.send({ text: 'Add a heading', images: [], ids: [] });
      await vi.waitFor(() =>
        expect(chat.snapshot().chat.lines.at(-1)?.text).toBe('Draft ready'),
      );
      expect(frames[1]).toMatchObject({
        params: {
          mcpServers: [
            {
              name: 'calqo_chat_test',
              headers: [{ value: 'Bearer fake-token' }],
            },
          ],
        },
      });
      expect(JSON.stringify(frames[2])).not.toContain('fake-token');
      expect(JSON.stringify(frames[2])).toContain('Calqo MCP quick start');
      const name = 'mcp_calqo_chat_test.calqo_get_guide';
      reply!({
        method: 'session/update',
        params: {
          sessionId: 'session',
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: 'guide',
            title: name,
            _meta: { tool_name: name },
            rawInput: {},
          },
        },
      });
      reply!({
        id: 42,
        method: 'session/request_permission',
        params: {
          sessionId: 'session',
          toolCall: { toolCallId: 'guide' },
          options: [
            { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
          ],
        },
      });
      await vi.waitFor(() =>
        expect(frames).toContainEqual(
          expect.objectContaining({
            id: 42,
            result: { outcome: { outcome: 'selected', optionId: 'allow' } },
          }),
        ),
      );
      expect(chat.snapshot().approvals).toHaveLength(0);
      const result = dispatch(edit);
      await vi.waitFor(() => expect(chat.snapshot().approvals).toHaveLength(1));
      expect(chat.snapshot().approvals[0].changes[0].labels).toEqual([
        'Headline',
      ]);
      chat.snapshot().approvals[0].decide('chat');
      await result;
      expect(
        projectStore.getState().projects[p.id].artboards[0].layers.at(-1)?.id,
      ).toBe('heading');
      expect(mcpStore.getState().sessionWriteGranted).toBe(false);
      expect(chat.snapshot().chat.lines.at(-1)?.edit?.count).toBe(1);
      chat.undo();
      expect(chat.snapshot().chat.lines.at(-1)?.edit?.undone).toBe(true);
      expect(
        projectStore.getState().projects[p.id].artboards[0].layers,
      ).toEqual(p.artboards[0].layers);
      reply!({ id: frames[2].id, result: { stopReason: 'end_turn' } });
      await pending;
      await expect(dispatch(edit)).rejects.toThrow();
    } finally {
      chat.stop();
    }
  });
  it('asks before Vibe browser sign-in, queues the next message and cancels outstanding permissions', async () => {
    const p = open();
    const chat = new Conversation(fresh(p.id));
    let signedIn = false;
    const methods: string[] = [];
    let reply!: (message: object) => void;
    let promptId: unknown;
    vi.spyOn(agentHost, 'save').mockResolvedValue('test');
    vi.spyOn(agentHost, 'open').mockResolvedValue({
      cwd: '/tmp/mock',
      port: 1234,
      id: 'test',
      token: 'fake-token',
      stream: {
        readable: new ReadableStream({
          start(controller) {
            reply = (message) =>
              controller.enqueue({ jsonrpc: '2.0', ...message });
          },
        }),
        writable: new WritableStream({
          write(msg) {
            if (!('method' in msg)) return;
            methods.push(msg.method);
            const id = 'id' in msg ? msg.id : null;
            if (msg.method === 'initialize')
              reply({
                id,
                result: {
                  protocolVersion: 1,
                  agentCapabilities: { mcpCapabilities: { http: true } },
                  authMethods: [{ id: 'browser-auth', name: 'Sign in' }],
                },
              });
            if (msg.method === 'session/new')
              reply(
                signedIn
                  ? { id, result: { sessionId: 'session' } }
                  : {
                      id,
                      error: {
                        code: -32000,
                        message: 'Sign in to Mistral to continue.',
                        data: null,
                      },
                    },
              );
            if (msg.method === 'authenticate') {
              signedIn = true;
              reply({ id, result: {} });
            }
            if (msg.method === 'session/prompt') promptId = id;
          },
        }),
      },
    });
    try {
      const pending = chat.send({ text: 'First', ids: [], images: [] });
      await vi.waitFor(() => expect(chat.snapshot().signIn).toBeDefined());
      expect(methods).toEqual(['initialize', 'session/new']);
      chat.snapshot().signIn!();
      await vi.waitFor(() => expect(promptId).toBeDefined());
      await chat.send({ text: 'Second', ids: [], images: [] });
      expect(chat.snapshot().queue).toHaveLength(1);
      reply({ id: promptId, result: { stopReason: 'end_turn' } });
      await pending;
      await vi.waitFor(() =>
        expect(methods.filter((m) => m === 'session/prompt')).toHaveLength(2),
      );
      reply({
        id: 200,
        method: 'session/request_permission',
        params: {
          sessionId: 'session',
          toolCall: {
            toolCallId: 'outside',
            title: 'calqo_get_status',
            rawInput: { command: 'example' },
          },
          options: [
            { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
          ],
        },
      });
      await vi.waitFor(() =>
        expect(chat.snapshot().approvals[0]?.edit).toBe(false),
      );
      chat.stop('stopped');
      expect(chat.snapshot().approvals).toHaveLength(0);
      expect(chat.snapshot().busy).toBe(false);
      await expect(dispatch(edit)).rejects.toThrow();
    } finally {
      chat.stop();
    }
  });
  it('isolates chat reads and rechecks the project after awaiting a decision', async () => {
    const project = open();
    mcpStore.setState({ sessionWriteGranted: true });
    const approve = vi.fn(async () => {
      open();
      return true;
    });
    const release = bindChat({
      id: 'test',
      projectId: project.id,
      agent: 'vibe',
      selected: [],
      granted: false,
      approve,
      preview: vi.fn(),
    });
    try {
      await expect(
        dispatch({ chatId: 'test', method: 'get_status' }),
      ).resolves.toMatchObject({
        openProjectIds: [project.id],
        writeAccess: 'requires-approval',
      });
      await expect(
        dispatch({
          chatId: 'test',
          method: 'get_preview',
          args: { projectId: 'elsewhere' },
        }),
      ).rejects.toThrow();
      await expect(
        dispatch({ chatId: 'test', method: 'create_project' }),
      ).rejects.toThrow();
      await expect(dispatch(edit)).rejects.toThrow();
      expect(approve).toHaveBeenCalledOnce();
    } finally {
      release();
    }
  });
  it('merges tool progress without losing its label', () => {
    const lines = reduceUpdate([], {
      sessionUpdate: 'tool_call',
      toolCallId: 'x',
      title: 'Preview',
    });
    expect(
      reduceUpdate(lines, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'x',
        status: 'completed',
      }),
    ).toEqual([
      expect.objectContaining({ text: 'Preview', status: 'completed' }),
    ]);
  });
  it('keeps history outside project data and deletes it with the project', async () => {
    const p = open();
    await storage.saveProject(p);
    const chat = fresh(p.id);
    chat.lines = [{ kind: 'user', text: 'private note', preview: 'preview' }];
    await agentHost.save(chat);
    expect(JSON.stringify(await storage.getProject(p.id))).not.toContain(
      'private note',
    );
    expect((await agentHost.history(p.id))[0].lines[0].preview).toBeUndefined();
    await storage.deleteProject(p.id);
    expect(await agentHost.history(p.id)).toEqual([]);
  });
  it('only recognizes approved tools belonging to this exact private listener', () => {
    const alias = 'calqo_chat_7010988e586c';
    expect(embeddedTool(alias, 'mcp_' + alias + '.calqo_get_guide')).toBe(
      'calqo_get_guide',
    );
    expect(
      embeddedTool(alias, 'mcp_calqo_chat_other.calqo_get_guide'),
    ).toBeUndefined();
    expect(embeddedTool(alias, 'mcp_' + alias + '.bash')).toBeUndefined();
    expect(
      embeddedTool(alias, 'mcp_' + alias + '.calqo_get_guide.more'),
    ).toBeUndefined();
  });
  it('groups routine Vibe chatter and shows the command only once on demand', () => {
    const lines = [
      'Searching for relevant tools',
      'Searching for relevant tools',
      'calqo_get_status',
      'bash: example',
    ].map((text) => ({ kind: 'tool' as const, text }));
    expect(groupActivity(lines).map((g) => g.length)).toEqual([3, 1]);
    const command =
      'cat /Users/example/.vibe/logs/session/sample/tool-results/text.json | python3 -c "print(activeArtboard, layers, text)"';
    const approve = vi.fn();
    render(
      <ApprovalCard
        agent="Mistral Vibe"
        approval={{
          ...describeRequest(open(), false, { command }),
          title: 'bash: ' + command,
          edit: false,
          detail: JSON.stringify({ command }),
          allow: true,
          decide: approve,
        }}
      />,
    );
    expect(screen.getByText(/position and style of text/)).toBeVisible();
    expect(screen.getAllByText(command)).toHaveLength(1);
    expect(screen.getByText(command).closest('details')).not.toHaveAttribute(
      'open',
    );
    expect(screen.queryByText('Allow edits for this chat')).toBeNull();
    fireEvent.click(screen.getByText('Deny'));
    expect(approve).toHaveBeenCalledWith('deny');
  });
  it('defaults to Vibe and fills a draft without launching the CLI', async () => {
    agentHost.available = true;
    vi.spyOn(agentHost, 'list').mockResolvedValue({
      vibe: true,
      agy: false,
      codex: false,
      claude: false,
    });
    const launch = vi.spyOn(agentHost, 'open');
    render(
      <AgentPane
        projectId={open().id}
        visible
        wide={false}
        toggle={vi.fn()}
        attention={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByText('Refresh the color palette'));
    expect(
      (screen.getByRole('textbox') as HTMLTextAreaElement).value,
    ).toContain('cohesive');
    fireEvent.click(screen.getByRole('button', { name: 'Ask first' }));
    fireEvent.click(screen.getByRole('button', { name: /Auto-edit/ }));
    expect(screen.getByRole('button', { name: 'Auto-edit' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(launch).not.toHaveBeenCalled();
  });
});
