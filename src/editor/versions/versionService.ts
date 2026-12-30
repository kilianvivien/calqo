import { versions, type VersionRecord } from '@/lib/adapters';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { createId } from '@/lib/utils/ids';
import { replaceProjectContent } from '@/editor/commands/projectCommands';
import { canonical } from '@/editor/figma/hash';
import { renderProjectThumbnail } from '@/editor/starters/starterService';

/** Named versions (1.4): the project as it was, to look at, compare and bring
 * back. */

export const MAX_VERSION_NAME = 80;

const cleanName = (name: string) => name.trim().slice(0, MAX_VERSION_NAME);

export async function saveVersion(
  projectId: string,
  name: string,
  options: { auto?: boolean } = {},
): Promise<VersionRecord | null> {
  // Read once: an edit made while the preview is drawn is not part of it.
  const project = projectStore.getState().projects[projectId];
  if (!project || !cleanName(name)) return null;
  const record: VersionRecord = {
    id: createId('version'),
    projectId,
    name: cleanName(name),
    createdAt: new Date().toISOString(),
    boards: project.artboards.length,
    thumbnail: await renderProjectThumbnail(project),
    ...(options.auto && { auto: true }),
  };
  await versions.save(record, project);
  return record;
}

export async function renameVersion(id: string, name: string): Promise<void> {
  if (cleanName(name)) await versions.rename(id, cleanName(name));
}

/** Bring a version back. What is there now is saved as a version first, and
 * undo works too. The project keeps its name. */
export async function restoreVersion(
  record: VersionRecord,
  nameForCurrent: string,
): Promise<boolean> {
  const { id, projectId } = record;
  const project = await versions.read(id);
  if (!project) return false;
  if (!(await saveVersion(projectId, nameForCurrent, { auto: true })))
    return false;
  replaceProjectContent(projectId, project);
  return true;
}

export type BoardChange = 'same' | 'changed' | 'added' | 'removed';

export interface BoardPair {
  id: string;
  name: string;
  /** Missing on the side that does not have it. */
  then?: CalqoArtboard;
  now?: CalqoArtboard;
  change: BoardChange;
}

/** The boards of both, in the order of today, then those that are gone. What
 * several boards share (components, variables, background) counts for each. */
export function compareBoards(
  then: CalqoProject,
  now: CalqoProject,
): BoardPair[] {
  const old = new Map(then.artboards.map((board) => [board.id, board]));
  const shared = (project: CalqoProject) =>
    canonical([project.components, project.variables]);
  const sharedSame = shared(then) === shared(now);
  const pairs = now.artboards.map((board): BoardPair => {
    const before = old.get(board.id);
    old.delete(board.id);
    return {
      id: board.id,
      name: board.name,
      then: before,
      now: board,
      change: !before
        ? 'added'
        : sharedSame && canonical(before) === canonical(board)
          ? 'same'
          : 'changed',
    };
  });
  for (const board of old.values())
    pairs.push({
      id: board.id,
      name: board.name,
      then: board,
      change: 'removed',
    });
  return pairs;
}
