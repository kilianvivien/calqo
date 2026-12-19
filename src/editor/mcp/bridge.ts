import { checkChat, scopeRequest } from '../agents/access';
import { isTauri } from '@/lib/platform/runtime';
import {
  MCP_DEFAULT_PORT,
  mcpStore,
  type McpClientInfo,
} from '@/lib/state/mcpStore';
import { createProject } from '@/editor/commands/projectCommands';
import { projectStore } from '@/lib/state/projectStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import {
  createProjectInputSchema,
  McpOperationError,
  type McpErrorPayload,
} from './operationSchemas';
import {
  executeApplyOperations,
  executeValidateOperations,
  projectRevision,
} from './executor';
import {
  serializeAppStatus,
  serializeArtboardPresets,
  serializeProjectSummary,
} from './contextSerializers';
import { MCP_AGENT_GUIDE, MCP_AGENT_QUICK_GUIDE } from './guide';
import { currentWriteAccess, ensureWritePermission } from './permissions';
import { renderMcpPreview } from './preview';
import { executeInsertAgentImage } from './agentImage';
import { executeInsertAgentSvg } from './agentSvg';

/** Webview side of the Tauri MCP bridge. The embedded Rust server forwards
 * every tool/resource call here as a `calqo-mcp-request` event; this module
 * executes it against live editor state and answers via `mcp_bridge_respond`.
 * Rust owns transport + auth; all validation, permissions, and mutations stay
 * in TypeScript so agent edits share the user's command path. */

interface McpBridgeRequest {
  chatId?: string;
  id: string;
  method: string;
  args?: unknown;
  client?: McpClientInfo | null;
}

interface McpServerStatusEvent {
  running: boolean;
  port?: number | null;
  error?: string | null;
}

function toErrorPayload(error: unknown): McpErrorPayload {
  if (error instanceof McpOperationError) return error.payload;
  return {
    code: 'INTERNAL_ERROR',
    message: error instanceof Error ? error.message : String(error),
    recoverable: false,
  };
}

async function handleCreateProject(args: unknown): Promise<unknown> {
  const parsed = createProjectInputSchema.safeParse(args ?? {});
  if (!parsed.success) {
    throw new McpOperationError({
      code: 'VALIDATION_FAILED',
      message: 'Invalid create_project input.',
      recoverable: true,
      details: {
        issues: parsed.error.issues.map(
          (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
        ),
      },
    });
  }
  const projectId = await createProject(parsed.data);
  const project = projectStore.getState().projects[projectId];
  return {
    ok: true,
    projectId,
    revision: project ? projectRevision(project) : null,
    artboardId: project?.artboards[0]?.id ?? null,
    summary: project ? serializeProjectSummary(project) : null,
  };
}

function handleProjectSummary(args: unknown): unknown {
  const projectId =
    args && typeof args === 'object' && 'projectId' in args
      ? String((args as { projectId: unknown }).projectId)
      : (workspaceStore.getState().activeProjectId ?? undefined);
  const project = projectId
    ? projectStore.getState().projects[projectId]
    : null;
  if (!project) {
    throw new McpOperationError({
      code: 'PROJECT_NOT_FOUND',
      message: 'No project is open in Calqo.',
      recoverable: true,
    });
  }
  return serializeProjectSummary(project);
}

/** Writes run one at a time, in arrival order, so two agent batches can never
 * interleave inside the same undo step. */
let writeChain: Promise<void> = Promise.resolve();

function enqueueWrite<T>(work: () => Promise<T>): Promise<T> {
  const result = writeChain.then(work, work);
  writeChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function describeResult(method: string, result: unknown): string {
  if (
    (method === 'apply_operations' || method === 'apply_and_preview') &&
    result &&
    typeof result === 'object'
  ) {
    const apply =
      method === 'apply_and_preview'
        ? (result as { apply?: unknown }).apply
        : result;
    const changed =
      apply && typeof apply === 'object'
        ? (apply as { changedLayerIds?: string[] }).changedLayerIds
        : undefined;
    return changed ? `${changed.length} layer(s) changed` : 'applied';
  }
  if (method === 'create_project' && result && typeof result === 'object') {
    return `project ${(result as { projectId?: string }).projectId ?? ''}`.trim();
  }
  if (method === 'insert_image' && result && typeof result === 'object') {
    const insert = (result as { insert?: { asset?: { id?: string } } }).insert;
    return `image asset ${insert?.asset?.id ?? 'inserted'}`;
  }
  if (method === 'insert_svg' && result && typeof result === 'object') {
    const insert = (result as { insert?: { layerId?: string } }).insert;
    return `svg layer ${insert?.layerId ?? 'inserted'}`;
  }
  if (
    method === 'validate_operations' &&
    result &&
    typeof result === 'object'
  ) {
    return (result as { valid?: boolean }).valid ? 'valid' : 'invalid';
  }
  if (method === 'get_preview') return 'preview rendered';
  return 'ok';
}

export async function dispatch(request: McpBridgeRequest): Promise<unknown> {
  const client = request.client ?? null;
  const chat = scopeRequest(
    request.chatId,
    client?.name,
    request.method,
    request.args,
  );
  if (
    chat &&
    [
      'get_preview',
      'get_project_summary',
      'apply_operations',
      'apply_and_preview',
      'validate_operations',
      'insert_image',
      'insert_svg',
    ].includes(request.method)
  ) {
    request = {
      ...request,
      args: {
        artboardId: chat.boardId,
        ...(request.args as object),
        projectId: chat.projectId,
      },
    };
  }
  function applying(value: boolean) {
    mcpStore.getState().setApplying(
      value,
      value && chat
        ? {
            name:
              chat.agent === 'vibe'
                ? 'Mistral Vibe'
                : chat.agent === 'agy'
                  ? 'Antigravity'
                  : 'Codex',
            projectId: chat.projectId,
            boardId: (request.args as { artboardId?: string })?.artboardId,
          }
        : null,
    );
  }
  // Leave room for preview rendering before Vibe’s 60 second tool deadline.
  const received = Date.now();
  async function approve() {
    if (!chat) return ensureWritePermission(client);
    checkChat(chat);
    if (
      Date.now() - received > 10000 ||
      (!chat.granted && !(await chat.approve(request.method, request.args))) ||
      Date.now() - received > 55000
    )
      throw new McpOperationError({
        code: 'PERMISSION_DENIED',
        message: 'Edit declined or expired.',
        recoverable: true,
      });
    checkChat(chat);
  }
  switch (request.method) {
    case 'get_status':
      if (chat) {
        const status = serializeAppStatus(chat.boardId);
        return {
          ...status,
          openProjectIds: [chat.projectId],
          permissionMode: 'ask',
          writeAccess: chat.granted ? 'granted' : 'requires-approval',
          activeProject: status.activeProject && {
            ...status.activeProject,
            selectedLayerIds: chat.selected,
          },
        };
      }
      return serializeAppStatus();
    case 'get_guide':
      return {
        guide:
          request.args &&
          typeof request.args === 'object' &&
          'full' in request.args &&
          (request.args as { full?: unknown }).full === true
            ? MCP_AGENT_GUIDE
            : MCP_AGENT_QUICK_GUIDE,
      };
    case 'get_presets':
      return { presets: serializeArtboardPresets() };
    case 'get_project_summary':
      return handleProjectSummary(request.args);
    case 'request_control':
      await approve();
      return { ok: true, writeAccess: chat ? 'granted' : currentWriteAccess() };
    case 'create_project':
      return enqueueWrite(async () => {
        await approve();
        return handleCreateProject(request.args);
      });
    case 'apply_operations':
      return enqueueWrite(async () => {
        await approve();
        applying(true);
        try {
          const apply = executeApplyOperations(request.args);
          chat?.committed?.(request.method, request.args);
          return apply;
        } finally {
          applying(false);
        }
      });
    case 'apply_and_preview':
      return enqueueWrite(async () => {
        await approve();
        applying(true);
        try {
          const apply = executeApplyOperations(request.args);
          chat?.committed?.(request.method, request.args);
          try {
            const preview = await renderMcpPreview({
              projectId: apply.projectId,
              artboardId: apply.artboardId,
            });
            chat?.preview(preview.data, request.method);
            return { apply, preview };
          } catch (error) {
            // The edit is already committed. Report preview failure alongside
            // the new revision so agents do not retry and duplicate the batch.
            return {
              apply,
              preview: null,
              previewError: toErrorPayload(error),
            };
          }
        } finally {
          applying(false);
        }
      });
    case 'insert_image':
    case 'insert_svg':
      return enqueueWrite(async () => {
        await approve();
        applying(true);
        try {
          const run =
            request.method === 'insert_svg'
              ? executeInsertAgentSvg
              : executeInsertAgentImage;
          const insert = await run(request.args, () => chat && checkChat(chat));
          chat?.committed?.(request.method, request.args);
          try {
            const preview = await renderMcpPreview({
              projectId: insert.projectId,
              artboardId: insert.artboardId,
            });
            chat?.preview(preview.data, request.method);
            return { insert, preview };
          } catch (error) {
            return {
              insert,
              preview: null,
              previewError: toErrorPayload(error),
            };
          }
        } finally {
          applying(false);
        }
      });
    case 'validate_operations':
      return executeValidateOperations(request.args);
    case 'get_preview': {
      const preview = await renderMcpPreview(request.args);
      chat?.preview(preview.data, request.method);
      return preview;
    }
    default:
      throw new McpOperationError({
        code: 'UNSUPPORTED_OPERATION',
        message: `Unknown bridge method "${request.method}".`,
        recoverable: false,
      });
  }
}

async function handleBridgeRequest(request: McpBridgeRequest): Promise<void> {
  const store = mcpStore.getState();
  if (!request.chatId && request.client?.name)
    store.setConnectedClient(request.client);

  let response:
    { ok: true; result: unknown } | { ok: false; error: McpErrorPayload };
  try {
    const result = await dispatch(request);
    response = { ok: true, result };
    if (!request.chatId)
      store.logActivity({
        client: request.client?.name ?? 'agent',
        tool: request.method,
        ok: true,
        summary: describeResult(request.method, result),
      });
  } catch (error) {
    const payload = toErrorPayload(error);
    response = { ok: false, error: payload };
    if (!request.chatId)
      store.logActivity({
        client: request.client?.name ?? 'agent',
        tool: request.method,
        ok: false,
        summary: payload.code,
      });
    if (payload.code === 'INTERNAL_ERROR') {
      console.error('[Calqo] MCP bridge request failed', error);
    }
  }

  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('mcp_bridge_respond', { id: request.id, response });
  } catch (error) {
    console.error('[Calqo] failed to answer MCP bridge request', error);
  }
}

// --- Server lifecycle -------------------------------------------------------

export async function startMcpServer(): Promise<void> {
  if (!isTauri) return;
  const { settings, status } = mcpStore.getState();
  if (!settings.enabled || !settings.token) return;
  if (status === 'running' || status === 'starting') return;
  mcpStore.getState().setServerStatus('starting');
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const port = await invoke<number>('mcp_start_server', {
      token: settings.token,
      preferredPort: MCP_DEFAULT_PORT,
    });
    mcpStore.getState().setServerStatus('running', port);
  } catch (error) {
    console.error('[Calqo] failed to start the MCP server', error);
    mcpStore.getState().setServerStatus('error', null, String(error));
  }
}

export async function stopMcpServer(): Promise<void> {
  if (!isTauri) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('mcp_stop_server');
  } catch (error) {
    console.error('[Calqo] failed to stop the MCP server', error);
  }
  mcpStore.getState().setServerStatus('stopped');
}

/** Restart with the current settings (token regeneration). */
export async function restartMcpServer(): Promise<void> {
  await stopMcpServer();
  await startMcpServer();
}

/** Reconcile the running server with the persisted toggle. */
export async function syncMcpServer(): Promise<void> {
  const { settings, status } = mcpStore.getState();
  if (settings.enabled && status !== 'running' && status !== 'starting') {
    await startMcpServer();
  } else if (
    !settings.enabled &&
    (status === 'running' || status === 'starting')
  ) {
    await stopMcpServer();
  }
}

/** Wire the bridge on app start (Tauri only): load persisted settings, listen
 * for forwarded MCP requests and server status, and auto-start when enabled.
 * Returns a cleanup that detaches listeners (the server itself is owned by the
 * Rust side and stops with the app or the settings toggle). */
export function initAgentDrawing(): () => void {
  if (!isTauri) return () => {};
  let disposed = false;
  const unlisteners: Array<() => void> = [];

  void (async () => {
    // Settings I/O and loading Tauri's event module are independent. Doing
    // both together shortens the persisted auto-start path without changing
    // when the server becomes reachable (listeners still attach first).
    const [, { listen }] = await Promise.all([
      mcpStore.getState().load(),
      import('@tauri-apps/api/event'),
    ]);
    const unlistenRequest = await listen<McpBridgeRequest>(
      'calqo-mcp-request',
      (event) => {
        void handleBridgeRequest(event.payload);
      },
    );
    const unlistenStatus = await listen<McpServerStatusEvent>(
      'calqo-mcp-status',
      (event) => {
        const { running, port, error } = event.payload;
        if (running)
          mcpStore.getState().setServerStatus('running', port ?? null);
        else
          mcpStore
            .getState()
            .setServerStatus(error ? 'error' : 'stopped', null, error ?? null);
      },
    );
    if (disposed) {
      unlistenRequest();
      unlistenStatus();
      return;
    }
    unlisteners.push(unlistenRequest, unlistenStatus);
    await syncMcpServer();
  })();

  return () => {
    disposed = true;
    unlisteners.forEach((unlisten) => unlisten());
  };
}
