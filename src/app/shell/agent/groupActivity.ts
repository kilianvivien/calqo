import type { ChatLine } from '@/lib/adapters';
import { toolAction } from '@/editor/agents/approval';

export function groupActivity(lines: ChatLine[]) {
  const groups: ChatLine[][] = [];
  for (const line of lines) {
    const prev = groups.at(-1)?.at(-1);
    if (
      prev?.kind === 'tool' &&
      line.kind === 'tool' &&
      !prev.edit &&
      !line.edit &&
      !prev.preview &&
      !line.preview &&
      prev.status !== 'failed' &&
      line.status !== 'failed' &&
      toolAction(prev.text) === 'check' &&
      toolAction(line.text) === 'check'
    ) {
      groups.at(-1)!.push(line);
    } else groups.push([line]);
  }
  return groups;
}
