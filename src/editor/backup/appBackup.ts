import { BRUSH_SETTINGS_KEY } from '@/editor/brushes/savedBrushes';
import { restoreStyles, STYLE_SETTINGS_KEY } from '@/editor/brand/layerStyles';
import { DOCUMENT_LIMITS, FILE_LIMIT_LABEL } from '@/lib/schema/budgets';
import {
  appSettings,
  assetStorage,
  brandProfiles,
  files,
  library,
  starterLibrary,
  storage,
  versions,
  BRAND_ASSET_SCOPE,
} from '@/lib/adapters';
import type {
  BrandProfileRecord,
  CalqoFile,
  LibraryItemRecord,
  StarterRecord,
} from '@/lib/adapters';
import { safeImportProject, type CalqoProject } from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { remapProjectAssetIds } from '@/editor/assets/assetRemap';
import { MAX_VERSION_NAME } from '@/editor/versions/versionService';
import { APP_VERSION } from '@/lib/appInfo';
import { normalizeAiSettings, type AiSettings } from '@/editor/ai/aiSettings';
import {
  buildCalqoFile,
  collectEnvelopeAssets,
  dataUrlToBlob,
  restoreEnvelope,
} from '@/editor/export/calqoFile';

/**
 * A single portable snapshot of the whole app: every stored project (with its
 * assets inlined), the app-level settings, and the UI preferences kept in
 * localStorage. One file the user can stash or carry to another machine.
 *
 * API keys are deliberately *not* included — secrets shouldn't ride along in a
 * plaintext file. The provider choice/model survive; the key is re-entered after
 * a restore.
 */
export interface CalqoBackup {
  kind: 'calqo.backup';
  formatVersion: 1;
  app: 'calqo';
  appVersion: string;
  createdAt: string;
  projects: BackupProject[];
  settings: Record<string, unknown>;
  localStorage: Record<string, string>;
  /** Brand Lite profiles with their logo blobs inlined (never API keys). */
  brandProfiles?: BackupBrandProfile[];
  /** The user's own saved starters. Their envelopes already inline every asset
   * as a data URL, so the records travel as-is. */
  starters?: StarterRecord[];
  /** The local component and asset library (1.2), assets inlined. */
  library?: LibraryItemRecord[];
}

/** A project with its named versions (1.4). `versionAssets` has the files that
 * only a version still uses. */
export interface BackupProject extends CalqoFile {
  versions?: {
    name: string;
    createdAt: string;
    auto?: boolean;
    thumbnail?: string;
    project: CalqoProject;
  }[];
  versionAssets?: CalqoFile['assets'];
}

export interface BackupBrandProfile {
  profile: BrandProfileRecord;
  logo?: { name: string; mimeType: string; dataUrl: string };
}

/** App-level settings persisted via the settings adapter (Dexie / Tauri). */
const SETTING_KEYS = [
  'ai.settings',
  'svg.saved',
  'photo.presets',
  BRUSH_SETTINGS_KEY,
  STYLE_SETTINGS_KEY,
] as const;

/** UI preferences kept in localStorage. The open-tabs list is intentionally
 * excluded: it references project ids that change on a merge restore. */
const LOCAL_STORAGE_KEYS = [
  'calqo-theme',
  'calqo-transparency',
  'calqo-language',
] as const;

const BACKUP_EXTENSION = 'calqobackup';

function safeLocalGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLocalSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore — sandboxed contexts */
  }
}

/** Remove API keys from a stored AI-settings value before it leaves the app. */
function scrubAiSettings(value: unknown): AiSettings {
  const normalized = normalizeAiSettings(value as Partial<AiSettings>);
  // Allow-list provider preferences. A custom endpoint can itself include
  // credentials in userinfo, query parameters or a fragment.
  for (const id of Object.keys(
    normalized.providers,
  ) as (keyof AiSettings['providers'])[]) {
    const { model, enabled, baseUrl } = normalized.providers[id];
    let endpoint = '';
    try {
      const url = new URL(baseUrl);
      if (url.protocol === 'https:' || url.protocol === 'http:')
        endpoint = url.origin + url.pathname;
    } catch {
      /* An empty or invalid endpoint is configured again on restore. */
    }
    normalized.providers[id] = {
      apiKey: '',
      baseUrl: endpoint,
      model: typeof model === 'string' ? model : '',
      ...(typeof enabled === 'boolean' ? { enabled } : {}),
    };
  }
  return normalized;
}

async function backupProject(project: CalqoProject): Promise<BackupProject> {
  const file: BackupProject = await buildCalqoFile(project);
  const records = await versions.list(project.id);
  if (!records.length) return file;
  file.versions = [];
  const refs = new Map<string, CalqoProject['assets'][number]>();
  for (const { id, name, createdAt, auto, thumbnail } of records) {
    // One damaged version must not stop the backup of everything else.
    const content = await versions.read(id).catch((error: unknown) => {
      console.error('[Calqo] a version was left out of the backup', error);
      return null;
    });
    if (!content) continue;
    file.versions.push({ name, createdAt, auto, thumbnail, project: content });
    for (const ref of content.assets) refs.set(ref.id, ref);
  }
  for (const { id } of project.assets) refs.delete(id);
  file.versionAssets = await collectEnvelopeAssets({
    assets: [...refs.values()],
  });
  return file;
}

/** Build a full backup of projects, settings, and UI preferences. */
export async function buildAppBackup(): Promise<CalqoBackup> {
  const summaries = await storage.listProjects();
  const projects: BackupProject[] = [];
  for (const summary of summaries) {
    const project = await storage.getProject(summary.id);
    if (project) projects.push(await backupProject(project));
  }

  const settings: Record<string, unknown> = {};
  for (const key of SETTING_KEYS) {
    const value = await appSettings.get<unknown>(key);
    if (value == null) continue;
    settings[key] = key === 'ai.settings' ? scrubAiSettings(value) : value;
  }

  const localPrefs: Record<string, string> = {};
  for (const key of LOCAL_STORAGE_KEYS) {
    const value = safeLocalGet(key);
    if (value != null) localPrefs[key] = value;
  }

  const profiles: BackupBrandProfile[] = [];
  for (const profile of await brandProfiles.listProfiles()) {
    let logo: BackupBrandProfile['logo'];
    if (profile.logoAssetId) {
      const blob = await assetStorage.getAssetBlob(profile.logoAssetId);
      const meta = await assetStorage.getAssetMeta(profile.logoAssetId);
      if (blob && meta) {
        logo = {
          name: meta.name,
          mimeType: meta.mimeType,
          dataUrl: await blobToDataUrlSafe(blob),
        };
      }
    }
    profiles.push({ profile, logo });
  }

  return {
    kind: 'calqo.backup',
    formatVersion: 1,
    app: 'calqo',
    appVersion: APP_VERSION,
    createdAt: new Date().toISOString(),
    projects,
    settings,
    localStorage: localPrefs,
    brandProfiles: profiles,
    starters: await starterLibrary.listStarters(),
    library: await library.listItems(),
  };
}

/** Encode a blob as a data URL. Prefers `arrayBuffer()` (accepts blobs from
 * any realm), falling back to FileReader where the Blob API is minimal. */
async function blobToDataUrlSafe(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function') {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read logo blob.'));
    reader.readAsDataURL(blob);
  });
}

const jsonBytes = (value: unknown) => new Blob([JSON.stringify(value)]).size;

/** Divide a backup into files that a restore accepts. Each one restores on its
 * own, and the first also holds everything besides projects. */
export function splitBackup(
  backup: CalqoBackup,
  limit: number = DOCUMENT_LIMITS.fileBytes,
): { parts: CalqoBackup[]; tooLarge: string[]; withoutVersions: string[] } {
  const empty: CalqoBackup = {
    kind: backup.kind,
    formatVersion: backup.formatVersion,
    app: backup.app,
    appVersion: backup.appVersion,
    createdAt: backup.createdAt,
    projects: [],
    settings: {},
    localStorage: {},
  };
  const parts: CalqoBackup[] = [{ ...backup, projects: [] }];
  const tooLarge: string[] = [];
  const withoutVersions: string[] = [];
  let size = jsonBytes(parts[0]);
  for (let file of backup.projects) {
    // One more byte for the comma.
    let added = jsonBytes(file) + 1;
    // The project itself matters more than its versions.
    if (jsonBytes(empty) + added > limit && file.versions) {
      const { versions: _, versionAssets: __, ...alone } = file;
      file = alone;
      added = jsonBytes(file) + 1;
      withoutVersions.push(file.project.name);
    }
    if (jsonBytes(empty) + added > limit) tooLarge.push(file.project.name);
    if (size + added > limit) {
      parts.push({ ...empty, projects: [] });
      size = jsonBytes(empty);
    }
    parts.at(-1)!.projects.push(file);
    size += added;
  }
  return { parts, tooLarge, withoutVersions };
}

/** Download everything as one `.calqobackup` file, or as several when one
 * would be too large to restore. */
export async function downloadAppBackup(): Promise<{
  projects: number;
  files: number;
  tooLarge: string[];
  withoutVersions: string[];
}> {
  const backup = await buildAppBackup();
  const { parts, tooLarge, withoutVersions } = splitBackup(backup);
  const date = backup.createdAt.slice(0, 10);
  for (const [index, part] of parts.entries()) {
    const number = parts.length > 1 ? `-${index + 1}-${parts.length}` : '';
    await files.downloadBlob(
      new Blob([JSON.stringify(part)], { type: 'application/json' }),
      `calqo-backup-${date}${number}.${BACKUP_EXTENSION}`,
    );
  }
  return {
    projects: backup.projects.length,
    files: parts.length,
    tooLarge,
    withoutVersions,
  };
}

function isBackup(value: unknown): value is CalqoBackup {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as CalqoBackup).kind === 'calqo.backup' &&
    Array.isArray((value as CalqoBackup).projects)
  );
}

/** Parse and validate a backup file's text, throwing a readable error. */
export function parseBackup(text: string): CalqoBackup {
  if (new Blob([text]).size > DOCUMENT_LIMITS.fileBytes)
    throw new Error(`Backup exceeds the ${FILE_LIMIT_LABEL} import limit.`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('File is not valid JSON.');
  }
  if (!isBackup(parsed)) {
    throw new Error('Not a Calqo backup file.');
  }
  return parsed;
}

/** Persist one project envelope to storage under a fresh id, cloning its assets
 * under fresh ids too. Does not open the project. */
async function restoreProject(file: BackupProject): Promise<void> {
  const ids = new Map<string, string>();
  const project = await restoreEnvelope(
    file.project,
    file,
    false,
    undefined,
    ids,
  );
  await storage.saveProject(project);
  await restoreVersions(project.id, file, ids);
}

/** Versions come back after their project, and use the copies of its files. */
async function restoreVersions(
  projectId: string,
  file: BackupProject,
  ids: Map<string, string>,
): Promise<void> {
  if (!Array.isArray(file.versions)) return;
  const inline = new Map(
    (Array.isArray(file.versionAssets) ? file.versionAssets : []).map(
      (asset) => [asset?.id, asset],
    ),
  );
  for (const saved of file.versions) {
    try {
      const result = safeImportProject(saved.project);
      if (!result.ok) throw new Error(result.error);
      for (const ref of result.project.assets) {
        if (ids.has(ref.id)) continue;
        const id = createId('asset');
        ids.set(ref.id, id);
        const asset = inline.get(ref.id);
        if (!asset) continue;
        const blob = await dataUrlToBlob(asset.dataUrl);
        if (blob.type !== ref.mimeType)
          throw new Error('Embedded asset type does not match its manifest.');
        await assetStorage.restoreAsset(
          projectId,
          { ...ref, id, storageKey: id },
          blob,
        );
      }
      const project = remapProjectAssetIds(result.project, ids);
      await versions.save(
        {
          id: createId('version'),
          projectId,
          name: String(saved.name).slice(0, MAX_VERSION_NAME),
          createdAt: Number.isNaN(Date.parse(saved.createdAt))
            ? new Date().toISOString()
            : saved.createdAt,
          boards: project.artboards.length,
          ...(saved.auto === true && { auto: true }),
          ...(/^data:image\/png;base64,/.test(saved.thumbnail ?? '') && {
            thumbnail: saved.thumbnail,
          }),
        },
        { ...project, id: projectId },
      );
    } catch (error) {
      // The project is back; one damaged version must not undo that.
      console.error('[Calqo] a version could not be restored', error);
    }
  }
}

export interface RestoreResult {
  projects: number;
  starters: number;
}

/**
 * Restore a backup additively: every project is imported as a new copy (fresh
 * ids, so nothing already in the app is overwritten) and the settings / UI
 * preferences are applied. A reload afterward lets the settings take effect.
 */
/** Restore one brand profile additively under a fresh id, re-storing its logo
 * blob (if any) in the app-brand asset scope. */
async function restoreBrandProfile(entry: BackupBrandProfile): Promise<void> {
  let logoAssetId: string | undefined;
  if (entry.logo) {
    const blob = await dataUrlToBlob(entry.logo.dataUrl);
    const ref = await assetStorage.saveAsset(BRAND_ASSET_SCOPE, blob, {
      kind: entry.logo.mimeType === 'image/svg+xml' ? 'svg' : 'raster',
      name: entry.logo.name,
      mimeType: entry.logo.mimeType,
    });
    logoAssetId = ref.id;
  }
  const now = new Date().toISOString();
  await brandProfiles.saveProfile({
    ...entry.profile,
    id: createId('brand'),
    logoAssetId,
    createdAt: now,
    updatedAt: now,
  });
}

export async function restoreAppBackup(
  backup: CalqoBackup,
): Promise<RestoreResult> {
  for (const file of backup.projects) {
    await restoreProject(file);
  }

  const styleIds = await restoreStyles(backup.settings?.[STYLE_SETTINGS_KEY]);
  for (const entry of backup.brandProfiles ?? []) {
    const refs = entry.profile.styleIds;
    await restoreBrandProfile(
      Array.isArray(refs)
        ? {
            ...entry,
            profile: {
              ...entry.profile,
              styleIds: refs.flatMap((id) => styleIds.get(id) ?? []),
            },
          }
        : entry,
    );
  }

  // Additive like everything else: fresh ids so a restore never overwrites a
  // starter the user already has.
  const starters = backup.starters ?? [];
  for (const record of starters) {
    const now = new Date().toISOString();
    await starterLibrary.saveStarter({
      ...record,
      id: createId('starter'),
      createdAt: now,
      updatedAt: now,
    });
  }

  // Library items keep their ids: restored projects link to them by id and
  // version. A newer local version wins.
  for (const record of backup.library ?? []) {
    if (!record || typeof record.id !== 'string' || !Array.isArray(record.assets)) continue;
    const existing = await library.getItem(record.id);
    if (existing && existing.version >= record.version) continue;
    await library.saveItem(record);
  }

  for (const key of SETTING_KEYS) {
    if (
      key === STYLE_SETTINGS_KEY ||
      !Object.hasOwn(backup.settings ?? {}, key)
    )
      continue;
    const value = backup.settings[key];
    await appSettings.set(
      key,
      key === 'ai.settings' ? scrubAiSettings(value) : value,
    );
  }

  for (const key of LOCAL_STORAGE_KEYS) {
    const value = backup.localStorage?.[key];
    if (typeof value === 'string') safeLocalSet(key, value);
  }

  return { projects: backup.projects.length, starters: starters.length };
}
