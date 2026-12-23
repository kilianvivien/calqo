import type { CalqoProject } from '@/lib/schema';

/** The serialized `.calqo` envelope: the project document plus inlined assets
 * (data URLs) so a file is fully portable (plan §5.5). */
export interface CalqoFile {
  kind: 'calqo.project';
  formatVersion: 1;
  project: CalqoProject;
  assets: { id: string; name: string; mimeType: string; dataUrl: string }[];
}

export interface SavedFile {
  /** Path on disk, when the app chose where to save. */
  path: string | null;
  cancelled: boolean;
}

export interface FileImportExportAdapter {
  importProjectFromFile(file: File): Promise<CalqoProject>;
  /** Resolves to where the file went, when the app knows. */
  downloadBlob(blob: Blob, filename: string): Promise<SavedFile | void>;
  rememberDocuments?(paths: string[], updated: string | null): Promise<void>;
  restoreDocument?(path: string): Promise<boolean>;
  chooseProjectPath?(): Promise<string | null>;
  onOpenFiles?(listener: () => void): Promise<() => void>;
  takeOpenFiles?(): Promise<string[]>;
  saveTextFileToDisk?(text: string, options: NativeSaveOptions): Promise<string | null>;
  readTextFileFromDisk?(path: string): Promise<string>;
  writeTextFileToDisk?(path: string, text: string): Promise<void>;
  readBinaryFileFromDisk?(path: string): Promise<Uint8Array>;
  openImageFilesFromDisk?(): Promise<NativeBinaryFile[]>;
}

export interface NativeSaveOptions {
  defaultPath: string;
  title?: string;
  filters?: { name: string; extensions: string[] }[];
}

export interface NativeBinaryFile {
  path: string;
  name: string;
  bytes: Uint8Array;
  mimeType: string;
}
