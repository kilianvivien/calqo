import { DOCUMENT_LIMITS, FILE_LIMIT_LABEL } from '@/lib/schema/budgets';
import type {
  FileImportExportAdapter,
  NativeBinaryFile,
  NativeSaveOptions,
} from './FileImportExportAdapter';
import { browserFileAdapter } from './browserFileAdapter';

type DialogModule = typeof import('@tauri-apps/plugin-dialog');
type FsModule = typeof import('@tauri-apps/plugin-fs');

const calqoFilter = [{ name: 'Calqo Project', extensions: ['calqo', 'json'] }];
const imageFilter = [
  { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg'] },
];

function filename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function mimeFromPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  return 'image/png';
}

async function dialog(): Promise<DialogModule> {
  return import('@tauri-apps/plugin-dialog');
}

async function fs(): Promise<FsModule> {
  return import('@tauri-apps/plugin-fs');
}

async function openPath(): Promise<string | null> {
  const { open } = await dialog();
  const selected = await open({
    title: 'Open Calqo Project',
    filters: calqoFilter,
    multiple: false,
    fileAccessMode: 'scoped',
  });
  return typeof selected === 'string' ? selected : null;
}

export const tauriFileAdapter: FileImportExportAdapter = {
  importProjectFromFile: browserFileAdapter.importProjectFromFile,

  async downloadBlob(blob, name) {
    const { save } = await dialog();
    const path = await save({
      title: 'Save File',
      defaultPath: name,
      filters: [{ name: 'File', extensions: [name.split('.').pop() ?? 'txt'] }],
    });
    if (!path) return { path: null, cancelled: true };
    const { writeFile } = await fs();
    // Streamed in chunks, so a large export is not copied whole.
    await writeFile(path, blob.stream());
    return { path, cancelled: false };
  },

  chooseProjectPath: openPath,

  async rememberDocuments(paths, updated) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('remember_documents', { paths, updated });
  },

  async restoreDocument(path) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('restore_document', { path });
  },

  async onOpenFiles(listener) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen('calqo-open-files', listener);
  },

  async takeOpenFiles() {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string[]>('take_open_files');
  },

  async saveTextFileToDisk(text: string, options: NativeSaveOptions) {
    const { save } = await dialog();
    const path = await save({
      title: options.title,
      defaultPath: options.defaultPath,
      filters: options.filters ?? calqoFilter,
      canCreateDirectories: true,
    });
    if (!path) return null;
    await this.writeTextFileToDisk?.(path, text);
    return path;
  },

  async readTextFileFromDisk(path) {
    const { readTextFile, stat } = await fs();
    if ((await stat(path)).size > DOCUMENT_LIMITS.fileBytes)
      throw new Error(`Project file exceeds the ${FILE_LIMIT_LABEL} limit.`);
    return readTextFile(path);
  },

  async writeTextFileToDisk(path, text) {
    const { writeTextFile } = await fs();
    await writeTextFile(path, text);
  },

  async readBinaryFileFromDisk(path) {
    const { readFile, stat } = await fs();
    if ((await stat(path)).size > DOCUMENT_LIMITS.assetBytes)
      throw new Error('Image exceeds the 32 MB limit.');
    return readFile(path);
  },

  async openImageFilesFromDisk(): Promise<NativeBinaryFile[]> {
    const { open } = await dialog();
    const selected = await open({
      title: 'Open Image',
      filters: imageFilter,
      multiple: true,
      fileAccessMode: 'scoped',
    });
    const paths = Array.isArray(selected)
      ? selected
      : selected
        ? [selected]
        : [];
    return Promise.all(
      paths.map(async (path) => ({
        path,
        name: filename(path),
        bytes: await this.readBinaryFileFromDisk!(path),
        mimeType: mimeFromPath(path),
      })),
    );
  },
};
