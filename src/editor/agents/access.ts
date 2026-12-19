import { workspaceStore } from '@/lib/state/workspaceStore';
import { McpOperationError } from '../mcp/operationSchemas';

export interface ChatAccess {
  id: string;
  projectId: string;
  boardId?: string;
  agent: string;
  granted: boolean;
  selected: string[];
  approve: (method: string, args: unknown) => Promise<boolean>;
  preview: (data: string, method: string) => void;
  committed?: (method: string, args: unknown) => void;
}
let active: ChatAccess | undefined;
export function bindChat(access: ChatAccess) {
  active = access;
  return () => {
    if (active === access) active = undefined;
  };
}
function deny(message: string): never {
  throw new McpOperationError({
    code: 'PERMISSION_DENIED',
    message,
    recoverable: false,
  });
}
export function checkChat(access: ChatAccess) {
  if (
    active !== access ||
    workspaceStore.getState().activeProjectId !== access.projectId
  )
    deny('This chat is no longer active. Return to the original project.');
}
export function scopeRequest(
  id: string | undefined,
  client: string | undefined,
  method: string,
  args: unknown,
) {
  if (id === undefined) {
    if (
      active &&
      client
        ?.toLowerCase()
        .includes(active.agent === 'agy' ? 'antigravity' : active.agent)
    )
      deny('Use the calqo_chat server for this turn.');
    return;
  }
  const access = active;
  if (!access || access.id !== id) deny('Chat session expired.');
  checkChat(access);
  if (
    method === 'create_project' ||
    (args &&
      typeof args === 'object' &&
      'projectId' in args &&
      args.projectId != null &&
      args.projectId !== access.projectId)
  )
    deny('This chat can only access its original project.');
  return access;
}
