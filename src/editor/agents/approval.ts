import type { ToolCallUpdate, ToolKind } from '@agentclientprotocol/sdk';
import type { CalqoProject } from '@/lib/schema';
import { flattenLayers } from '../utils/layers';
import { applyOperationsInputSchema } from '../mcp/operationSchemas';

// Vibe publishes mcp_<server>.<tool> and older versions use <server>_<tool>.
// Match only the randomized alias sent to this process, never the display title.
export function embeddedTool(server: string, name: unknown) {
  if (!server || typeof name !== 'string') return;
  const prefix = ['mcp_' + server + '.', server + '_'].find((p) =>
    name.startsWith(p),
  );
  if (!prefix) return;
  const tool = name.slice(prefix.length);
  if (
    /^calqo_(get_status|get_guide|get_preview|request_control|apply_operations|apply_and_preview|insert_image|insert_svg|validate_operations)$/.test(
      tool,
    )
  )
    return tool;
}

export type Approval = {
  title: string;
  detail: string;
  edit: boolean;
  allow: boolean;
  kind: ToolKind;
  command?: string;
  target?: string;
  changes: { type: string; count: number; labels: string[] }[];
  decide: (choice: 'once' | 'chat' | 'deny') => void;
};

export function describeRequest(
  project: CalqoProject,
  edit: boolean,
  args: unknown,
  tool?: ToolCallUpdate,
) {
  const input =
    args && typeof args === 'object' ? (args as Record<string, unknown>) : {};
  const command = typeof input.command === 'string' ? input.command : undefined;
  const changes: Approval['changes'] = [];
  if (!edit) {
    const path = [input.path, input.file_path, input.filePath, input.url].find(
      (v) => typeof v === 'string',
    );
    const target =
      typeof path === 'string'
        ? path
        : tool?.locations?.map((l) => l.path).join(', ');
    return {
      changes,
      target,
      command,
      kind: command ? ('execute' as const) : (tool?.kind ?? 'other'),
    };
  }
  const board = project.artboards.find((b) => b.id === input.artboardId);
  const names = new Map(
    project.artboards
      .flatMap((b) => flattenLayers(b.layers))
      .map((l) => [l.id, l.name]),
  );
  const boards = new Map(project.artboards.map((b) => [b.id, b.name]));
  const target = [
    project.name,
    board?.name,
    typeof input.name === 'string' ? input.name : undefined,
  ]
    .filter(Boolean)
    .join(' › ');
  const batch = applyOperationsInputSchema.safeParse(args);
  if (batch.success)
    for (const op of batch.data.operations) {
      let group = changes.find((g) => g.type === op.type);
      if (!group) {
        group = { type: op.type, count: 0, labels: [] };
        changes.push(group);
      }
      group.count++;
      if ('layerIds' in op)
        group.labels.push(...op.layerIds.map((id) => names.get(id) ?? id));
      else if ('layerId' in op)
        group.labels.push(names.get(op.layerId) ?? op.layerId);
      else if (op.type === 'addLayer') group.labels.push(op.layer.name);
      else if ('locale' in op) group.labels.push(op.locale);
      else if (op.type === 'addArtboard')
        group.labels.push(op.name ?? op.preset);
      else if ('artboardId' in op && op.artboardId)
        group.labels.push(boards.get(op.artboardId) ?? op.artboardId);
    }
  return { target, changes, kind: 'edit' as const };
}

// These labels are presentation only. Authorization uses the exact server alias.
export function toolAction(text: string) {
  if (
    /searching for relevant tools|calqo_(get_status|get_guide|validate_operations)|tool_search/i.test(
      text,
    )
  )
    return 'check';
  if (/calqo_get_preview/.test(text)) return 'preview';
  if (
    /calqo_(apply_operations|apply_and_preview|insert_image|insert_svg|request_control)/.test(
      text,
    )
  )
    return 'edit';
  if (/^(bash|shell|terminal)\b/i.test(text)) return 'command';
  return 'other';
}

export function commandPurpose(command: string) {
  if (/\/\.vibe\/logs\/session\/[^\n]*\/tool-results\//.test(command)) {
    return /activeArtboard|activeProject/.test(command) &&
      /layers/.test(command) &&
      /text/.test(command)
      ? 'inspectText'
      : 'savedResult';
  }
  return 'unknownCommand';
}
