/** Active adapter implementations. The rest of the app imports these
 * interface-typed singletons, so swapping in Tauri implementations later is a
 * one-line change here (plan §0.3). */
import { dexieStorageAdapter } from './storage/dexieStorageAdapter';
import { dexieAssetStorageAdapter } from './assets/dexieAssetStorageAdapter';
import { browserFileAdapter } from './file/browserFileAdapter';
import { tauriFileAdapter } from './file/tauriFileAdapter';
import { browserClipboardAdapter } from './clipboard/browserClipboardAdapter';
import { tauriClipboardAdapter } from './clipboard/tauriClipboardAdapter';
import { browserFontAdapter } from './fonts/browserFontAdapter';
import { tauriFontAdapter } from './fonts/tauriFontAdapter';
import { dexieSettingsAdapter } from './settings/dexieSettingsAdapter';
import { tauriSettingsAdapter } from './settings/tauriSettingsAdapter';
import { browserDialogAdapter } from './dialog/browserDialogAdapter';
import { tauriDialogAdapter } from './dialog/tauriDialogAdapter';
import { browserUpdaterAdapter } from './updater/browserUpdaterAdapter';
import { tauriUpdaterAdapter } from './updater/tauriUpdaterAdapter';
import { dexieStarterLibraryAdapter } from './starters/dexieStarterLibraryAdapter';
import { dexieBrandProfileAdapter } from './brand/dexieBrandProfileAdapter';
import { dexieLibraryAdapter } from './library/dexieLibraryAdapter';
import { dexieExportQueueAdapter } from './exports/dexieExportQueueAdapter';
import { dexieVersionAdapter } from './versions/dexieVersionAdapter';
import { webCodecsVideoExportAdapter } from './video/webCodecsVideoExportAdapter';
import { tauriVideoToolboxAdapter } from './video/tauriVideoToolboxAdapter';
import { createSelectingVideoExportAdapter } from './video/selectingVideoExportAdapter';
import { getVideoEncoderPreference } from './video/encoderPreference';
import { tauriAppleFmAdapter } from './appleFm/tauriAppleFmAdapter';
import { unavailableAppleFmAdapter } from './appleFm/unavailableAppleFmAdapter';
import { browserWindowAdapter } from './window/browserWindowAdapter';
import { tauriWindowAdapter } from './window/tauriWindowAdapter';
import {
  createWebComputeAdapter,
  type ComputeWorkerLike,
} from './compute/webComputeAdapter';
import { computeJobs } from '@/editor/compute/jobs';
import { lazyModelPackAdapter } from './models/lazyModelPackAdapter';
import { windowLink } from './window/windowLink';
import { isTauri } from '@/lib/platform/runtime';

import type { StorageAdapter } from './storage/StorageAdapter';
import type { AssetStorageAdapter } from './assets/AssetStorageAdapter';
import type { FileImportExportAdapter } from './file/FileImportExportAdapter';
import type { ClipboardAdapter } from './clipboard/ClipboardAdapter';
import type { FontAdapter } from './fonts/FontAdapter';
import type { SettingsAdapter } from './settings/SettingsAdapter';
import type { DialogAdapter } from './dialog/DialogAdapter';
import type { UpdaterAdapter } from './updater/UpdaterAdapter';
import type { StarterLibraryAdapter } from './starters/StarterLibraryAdapter';
import type { BrandProfileAdapter } from './brand/BrandProfileAdapter';
import type { LibraryAdapter } from './library/LibraryAdapter';
import type { ExportQueueAdapter } from './exports/ExportQueueAdapter';
import type { VersionAdapter } from './versions/VersionAdapter';
import type { VideoExportAdapter } from './video/VideoExportAdapter';
import type { WindowAdapter } from './window/WindowAdapter';
import type { ComputeAdapter } from './compute/ComputeAdapter';
import type { ModelPackAdapter } from './models/ModelPackAdapter';

export const storage: StorageAdapter = dexieStorageAdapter;
export const assetStorage: AssetStorageAdapter = dexieAssetStorageAdapter;
export const files: FileImportExportAdapter = isTauri
  ? tauriFileAdapter
  : browserFileAdapter;
export const clipboard: ClipboardAdapter = isTauri
  ? tauriClipboardAdapter
  : browserClipboardAdapter;
export const fonts: FontAdapter = isTauri ? tauriFontAdapter : browserFontAdapter;
const localSettings: SettingsAdapter = isTauri
  ? tauriSettingsAdapter
  : dexieSettingsAdapter;
/** Other windows read a setting again once it is saved. */
export const appSettings: SettingsAdapter = {
  ...localSettings,
  async set(key, value) {
    await localSettings.set(key, value);
    windowLink.send({ type: 'setting', key });
  },
};
export const dialog: DialogAdapter = isTauri
  ? tauriDialogAdapter
  : browserDialogAdapter;
// Auto-update is a desktop concern: the browser build refreshes through the
// service worker instead (`PwaUpdatePrompt`).
export const appUpdater: UpdaterAdapter = isTauri
  ? tauriUpdaterAdapter
  : browserUpdaterAdapter;
export const appleFm = isTauri
  ? tauriAppleFmAdapter
  : unavailableAppleFmAdapter;
export const appWindow: WindowAdapter = isTauri
  ? tauriWindowAdapter
  : browserWindowAdapter;
export const starterLibrary: StarterLibraryAdapter = dexieStarterLibraryAdapter;
export const brandProfiles: BrandProfileAdapter = dexieBrandProfileAdapter;
export const library: LibraryAdapter = dexieLibraryAdapter;
export const exportQueueStorage: ExportQueueAdapter = dexieExportQueueAdapter;
export const versions: VersionAdapter = dexieVersionAdapter;
// On Tauri, prefer the native VideoToolbox (M-series hardware) encoder and fall
// back to WebCodecs when it is unavailable; the browser uses WebCodecs directly
// (plan §7 / AN-4.4).
export const videoExport: VideoExportAdapter = isTauri
  ? createSelectingVideoExportAdapter(
      tauriVideoToolboxAdapter,
      webCodecsVideoExportAdapter,
      getVideoEncoderPreference,
    )
  : webCodecsVideoExportAdapter;

// Heavy pixel/inference work (roadmap-1.0 §4.2). Desktop reuses the web path
// (WebGPU/WASM in a worker); a linked-in native path is optional and none ships
// yet. Without Worker support, jobs run inline on the main thread.
const createWorkerHost = () =>
  createWebComputeAdapter({
    createWorker: () =>
      typeof Worker === 'undefined'
        ? null
        : (new Worker(new URL('../../editor/compute/compute.worker.ts', import.meta.url), {
            type: 'module',
          }) as unknown as ComputeWorkerLike),
    inlineJobs: computeJobs,
  });
export const compute: ComputeAdapter = createWorkerHost();
/** Its own worker, so a picture never waits for a cutout or a retouch. */
export const imageDecoder: ComputeAdapter = createWorkerHost();

// Optional model packs (roadmap-1.0 §4.3): desktop installs through Rust into
// app data; the browser uses OPFS or IndexedDB. Weights only, verified by sha256.
export const modelPacks: ModelPackAdapter = lazyModelPackAdapter(() =>
  isTauri
    ? import('./models/tauriModelPackAdapter').then((m) => m.tauriModelPackAdapter)
    : import('./models/browserModelPackAdapter').then((m) => m.createBrowserModelPackAdapter()),
);

export type { StorageAdapter, ProjectSummary } from './storage/StorageAdapter';
export type { AssetStorageAdapter, AssetMeta } from './assets/AssetStorageAdapter';
export type {
  FileImportExportAdapter,
  CalqoFile,
  FileSink,
  SavedFile,
} from './file/FileImportExportAdapter';
export type {
  ClipboardAdapter,
  RichClipboard,
} from './clipboard/ClipboardAdapter';
export type { FontAdapter, FontDef, FontVariant } from './fonts/FontAdapter';
export type { SettingsAdapter } from './settings/SettingsAdapter';
export type { DialogAdapter } from './dialog/DialogAdapter';
export type { WindowAdapter } from './window/WindowAdapter';
export {
  windowLink,
  type ProjectHandoff,
  type WindowMessage,
} from './window/windowLink';
export type {
  UpdaterAdapter,
  AvailableUpdate,
  UpdateDownloadProgress,
  UpdaterUnavailableReason,
} from './updater/UpdaterAdapter';
export { UpdaterUnavailableError } from './updater/UpdaterAdapter';
export type {
  AppleFmAdapter,
  AppleFmChatRequest,
  AppleFmChatResponse,
  AppleFmModelState,
  AppleFmPreflight,
  AppleFmStatus,
} from './appleFm/AppleFmAdapter';
export type { StarterLibraryAdapter, StarterRecord } from './starters/StarterLibraryAdapter';
export type { BrandProfileAdapter, BrandProfileRecord } from './brand/BrandProfileAdapter';
export { BRAND_ASSET_SCOPE } from './brand/BrandProfileAdapter';
export type { VersionRecord } from './versions/VersionAdapter';
export type { LibraryAdapter, LibraryAsset, LibraryItemRecord } from './library/LibraryAdapter';
export type {
  VideoExportAdapter,
  VideoCapabilities,
  VideoCodecId,
  VideoExportBeginConfig,
  VideoExportSession,
  VideoExportResult,
  VideoSink,
} from './video/VideoExportAdapter';
export type {
  ComputeAdapter,
  ComputeBackend,
  ComputeCapabilities,
  ComputeJobOptions,
  ComputeJobProgress,
} from './compute/ComputeAdapter';
export type {
  ModelPackAdapter,
  ModelPackInstallOptions,
  StoredPackStatus,
} from './models/ModelPackAdapter';
export { agentHost, type AgentChat, type AgentId, type ChatLine, type Installed } from './agentHost';
export { workspaceSession } from './workspaceSession';
export {
  desktop,
  type PhotoSubjects,
  type SystemAppearance,
} from './desktop';
