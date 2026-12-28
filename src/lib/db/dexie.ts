import type { AgentChat } from '@/lib/adapters/agentHost';
import Dexie, { type Table } from 'dexie';
import type {
  CalqoArtboard,
  CalqoProject,
  ComponentDefinition,
  GlossaryEntry,
  TypographyStyle,
} from '@/lib/schema';
import type { CalqoFile } from '@/lib/adapters/file/FileImportExportAdapter';

export interface ProjectRecord {
  id: string;
  name: string;
  schemaVersion: number;
  updatedAt: string;
  createdAt: string;
  /** The document. Its `artboards` are empty when `boards` lists them. */
  project: CalqoProject;
  /** Artboards in order, each stored in its own record since 1.3 so autosave
   * writes only those that changed. Older records keep them in `project`. */
  boards?: { id: string; revision: string }[];
}

export interface BoardRecord {
  projectId: string;
  id: string;
  revision: string;
  board: CalqoArtboard;
}

export interface AssetRecord {
  id: string;
  projectId: string;
  kind: 'raster' | 'svg';
  mimeType: string;
  name: string;
  blob: Blob | ArrayBuffer;
  width?: number;
  height?: number;
  createdAt: string;
}

export interface SettingRecord {
  key: string;
  value: unknown;
}

/** A user-saved starter: a full `.calqo` envelope snapshot plus a pre-rendered
 * thumbnail data URL for the gallery card. */
export interface StarterRecord {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  envelope: CalqoFile;
  /** PNG data URL rendered at save time. */
  thumbnail?: string;
}

/** A local brand profile (Brand Lite): app data, never part of a project
 * document. The optional logo blob lives in the shared asset store under the
 * app-brand scope and is copied into projects on insertion. */
export interface BrandProfileRecord {
  id: string;
  name: string;
  palette: string[];
  headingFont?: string;
  bodyFont?: string;
  logoAssetId?: string;
  styleIds?: string[];
  /** Its animation theme (1.4): one of Calqo's own, or a saved one. */
  motionThemeId?: string;
  glossary: GlossaryEntry[];
  /** Named variables a project can take on (1.2), matched by name. */
  variables?: {
    colors?: { name: string; value: string }[];
    spacing?: { name: string; value: number }[];
    typography?: { name: string; style: TypographyStyle['style'] }[];
  };
  createdAt: string;
  updatedAt: string;
}

/** An asset carried by a library item, inlined like `.calqo` assets. */
export interface LibraryAsset {
  id: string;
  name: string;
  mimeType: string;
  kind: 'raster' | 'svg';
  width?: number;
  height?: number;
  dataUrl: string;
}

/** A saved component or asset in the local cross-project library (1.2).
 * Projects copy what they insert and link back by id and version, so an
 * update reaches a project only when it accepts it. */
export interface LibraryItemRecord {
  id: string;
  kind: 'component' | 'asset' | 'theme' | 'motion';
  name: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** PNG data URL rendered at save time. */
  thumbnail?: string;
  /** Component content; its asset ids refer to `assets`. */
  component?: ComponentDefinition;
  /** A design theme (1.3) or an animation theme (1.4). Its shape belongs to `src/editor/themes/`, which
   * validates it on use. */
  theme?: unknown;
  assets: LibraryAsset[];
}

/** One file of the export queue (1.4). A file being drawn is stored as waiting,
 * so a restart begins it again. */
export interface ExportJobRecord {
  id: string;
  batchId: string;
  createdAt: number;
  format: 'mp4' | 'gif' | 'webp' | 'apng' | 'hevc' | 'prores';
  transparent: boolean;
  /** A board, or the whole clip. */
  artboardId: string | null;
  locale: string;
  /** File name with its extension. */
  name: string;
  /** What it shows: the board and project names. */
  title: string;
  projectName: string;
  status: 'waiting' | 'done' | 'failed';
  /** Why it failed (`exportQueue.errors.*`). */
  error?: 'asset' | 'unavailable' | 'failed';
  width?: number;
  height?: number;
  bytes?: number;
  savedAt?: number;
  savedPath?: string;
}

/** The project as it was when its exports were asked for. */
export interface ExportBatchRecord {
  id: string;
  project: CalqoProject;
  /** Files that were missing already, so their absence is not an error. */
  missing: string[];
}

/** A named version of a project (1.4). Its document is in a record of its own,
 * so a list stays quick to read. */
export interface VersionRecord {
  id: string;
  projectId: string;
  name: string;
  createdAt: string;
  /** How many artboards it has. */
  boards: number;
  /** Made by Calqo before another version came back. */
  auto?: boolean;
  /** PNG data URL rendered at save time. */
  thumbnail?: string;
}

export class CalqoDatabase extends Dexie {
  agentChats!: Table<AgentChat, string>;
  projects!: Table<ProjectRecord, string>;
  boards!: Table<BoardRecord, [string, string]>;
  assets!: Table<AssetRecord, string>;
  settings!: Table<SettingRecord, string>;
  starters!: Table<StarterRecord, string>;
  brandProfiles!: Table<BrandProfileRecord, string>;
  library!: Table<LibraryItemRecord, string>;
  exportJobs!: Table<ExportJobRecord, string>;
  exportBatches!: Table<ExportBatchRecord, string>;
  exportFiles!: Table<{ id: string; blob: Blob }, string>;
  versions!: Table<VersionRecord, string>;
  versionDocs!: Table<
    { id: string; projectId: string; project: CalqoProject },
    string
  >;

  constructor() {
    super('calqo');
    this.version(1).stores({
      projects: 'id, name, updatedAt, createdAt',
      assets: 'id, projectId, kind, createdAt',
      settings: 'key',
    });
    // v2: local starter library + brand profiles (Milestone D groundwork).
    this.version(2).stores({
      starters: 'id, name, updatedAt, createdAt',
      brandProfiles: 'id, name, updatedAt, createdAt',
    });
    this.version(3).stores({ agentChats: 'id, projectId, updated' });
    // v4: local component and asset library (1.2).
    this.version(4).stores({ library: 'id, kind, name, updatedAt' });
    // v5: artboards in their own records (1.3). Projects move over when saved.
    this.version(5).stores({ boards: '[projectId+id], projectId' });
    // v6: the export queue (1.4), with its finished files.
    this.version(6).stores({
      exportJobs: 'id, batchId',
      exportBatches: 'id',
      exportFiles: 'id',
    });
    // v7: named versions (1.4).
    this.version(7).stores({
      versions: 'id, projectId',
      versionDocs: 'id, projectId',
    });
  }
}

export const db = new CalqoDatabase();
