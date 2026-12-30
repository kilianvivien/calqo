import { carouselView } from '@/editor/carousel';
import { files, starterLibrary, storage } from '@/lib/adapters';
import type { CalqoFile, StarterRecord } from '@/lib/adapters';
import { type CalqoProject } from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { projectStore } from '@/lib/state/projectStore';
import {
  buildCalqoFile,
  restoreEnvelope,
  slugifyFileName,
} from '@/editor/export/calqoFile';
import { adoptProject } from '@/editor/commands/projectCommands';
import { exportArtboardRaster } from '@/editor/export/rasterExport';
import { downscaleImageBlob } from '@/editor/assets/assetHealth';

/** One entry of `public/starters/index.json` — the bundled starter catalogue. */
export interface StarterIndexEntry {
  id: string;
  /** Display name (starters are authored in English; the project itself may be
   * multilingual). */
  name: string;
  /** `.calqo` filename inside `public/starters/`. */
  file: string;
  /** Preset tags for the gallery card (e.g. "ig-square", "multilingual"). */
  tags: string[];
  /** Gallery category id (e.g. "marketing", "editorial") for the filter chips. */
  category?: string;
  /** Pre-rendered local gallery thumbnail. */
  thumbnail: string;
  /** Primary artboard dimensions displayed on the card. */
  width: number;
  height: number;
  /** Presets represented by the starter (multi-artboard starters may list many). */
  presets: string[];
  /** The design theme it looks like, for the filter. */
  theme?: string;
  /** The animation theme it moves with, or `custom`. Absent when still. */
  motion?: string;
}

const STARTERS_BASE = '/starters';
const THUMBNAIL_EDGE = 320;

/** Fetch the bundled starter catalogue. Fails soft: an empty list when the
 * index is unreachable, so the gallery degrades instead of crashing. */
export async function fetchBundledStarterIndex(): Promise<StarterIndexEntry[]> {
  try {
    const response = await fetch(`${STARTERS_BASE}/index.json`);
    if (!response.ok) return [];
    const parsed = (await response.json()) as {
      starters?: StarterIndexEntry[];
    };
    return Array.isArray(parsed.starters) ? parsed.starters : [];
  } catch {
    return [];
  }
}

/** Fetch and parse one bundled starter envelope. Returns null when the file is
 * unreachable or not JSON — validation happens at instantiation. */
export async function loadBundledStarterEnvelope(
  entry: StarterIndexEntry,
): Promise<CalqoFile | null> {
  try {
    const response = await fetch(`${STARTERS_BASE}/${entry.file}`);
    if (!response.ok) return null;
    return (await response.json()) as CalqoFile;
  } catch {
    return null;
  }
}

/**
 * Clone a starter envelope into a fresh, independent project and open it:
 * validated through `safeImportProject`, asset blobs cloned under fresh ids,
 * every reference rewritten via `remapProjectAssetIds` (the same contract
 * project copies follow), and a new project id/timestamps. The source starter
 * is never mutated and never shares asset ids or blobs with the new project.
 */
export async function createProjectFromStarter(
  envelope: CalqoFile | { project: unknown },
  options: { name?: string } = {},
): Promise<string> {
  const project = await restoreEnvelope(envelope.project, 'assets' in envelope ? envelope : null);
  project.name = options.name ?? project.name;
  return adoptProject(project);
}

/** Render a small PNG thumbnail data URL of a project's first artboard. Fails
 * soft (undefined) where no canvas is available. */
export async function renderProjectThumbnail(
  project: CalqoProject,
): Promise<string | undefined> {
  const artboard = project.artboards[0];
  if (!artboard) return undefined;
  try {
    const png = await exportArtboardRaster({
      // Resolves carousel page numbers and the shared background.
      artboard: carouselView(project, artboard),
      locale: project.activeContentLocale,
      format: 'png',
      pixelRatio: 1,
      transparent: false,
    });
    const small = await downscaleImageBlob(png, THUMBNAIL_EDGE, 'image/png');
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Thumbnail encode failed.'));
      reader.readAsDataURL(small.blob);
    });
  } catch {
    return undefined;
  }
}

/** Snapshot a project (open or stored) into the local user-starter library via
 * the existing `.calqo` serialization, with a pre-rendered thumbnail. */
export async function saveProjectAsStarter(
  projectId: string,
  name?: string,
): Promise<StarterRecord | null> {
  const project =
    projectStore.getState().projects[projectId] ??
    (await storage.getProject(projectId));
  if (!project) return null;
  const envelope = await buildCalqoFile(project);
  const now = new Date().toISOString();
  const record: StarterRecord = {
    id: createId('starter'),
    name: (name ?? project.name).trim() || project.name,
    createdAt: now,
    updatedAt: now,
    envelope,
    thumbnail: await renderProjectThumbnail(project),
  };
  await starterLibrary.saveStarter(record);
  return record;
}

export async function listUserStarters(): Promise<StarterRecord[]> {
  return starterLibrary.listStarters();
}

export async function renameUserStarter(
  id: string,
  name: string,
): Promise<void> {
  await starterLibrary.renameStarter(id, name);
}

export async function deleteUserStarter(id: string): Promise<void> {
  await starterLibrary.deleteStarter(id);
}

/** Copy a saved starter under a fresh id so a variant can be edited without
 * losing the original. Assets stay inlined in the envelope, so the copy shares
 * nothing with its source. */
export async function duplicateUserStarter(
  id: string,
): Promise<StarterRecord | null> {
  const source = await starterLibrary.getStarter(id);
  if (!source) return null;
  const now = new Date().toISOString();
  const copy: StarterRecord = {
    ...structuredClone(source),
    id: createId('starter'),
    createdAt: now,
    updatedAt: now,
  };
  await starterLibrary.saveStarter(copy);
  return copy;
}

/** Download a saved starter as a portable `.calqo` file, so the library can be
 * backed up or shared outside the browser's local storage. */
export async function exportUserStarter(record: StarterRecord): Promise<void> {
  const blob = new Blob([JSON.stringify(record.envelope, null, 2)], {
    type: 'application/json',
  });
  await files.downloadBlob(blob, `${slugifyFileName(record.name)}.calqo`);
}
