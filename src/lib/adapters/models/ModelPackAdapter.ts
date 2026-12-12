import type {
  ModelPackManifest,
  ModelPackProgress,
} from '@/lib/models/modelPackManifest';

/** Installs, checks and removes optional model packs (roadmap-1.0 §4.3).
 * Desktop downloads into the app data directory through Rust; the browser
 * downloads into OPFS or IndexedDB. Both verify every size and sha256 before a pack counts
 * as installed, and neither ever runs downloaded code. */
export interface ModelPackInstallOptions {
  /** Must be true: the user saw size, licence and source and accepted. */
  licenseAccepted: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: ModelPackProgress) => void;
}

export type StoredPackStatus = 'installed' | 'not_installed' | 'unsupported';

export interface ModelPackAdapter {
  read?(manifest: ModelPackManifest): Promise<ArrayBuffer>;
  status(manifest: ModelPackManifest): Promise<StoredPackStatus>;
  install(
    manifest: ModelPackManifest,
    options: ModelPackInstallOptions,
  ): Promise<void>;
  remove(packId: string): Promise<void>;
  /** Free bytes available to packs, or null when the platform cannot tell. */
  freeBytes(): Promise<number | null>;
}

export class ModelPackError extends Error {
  constructor(
    readonly code:
      | 'license_not_accepted'
      | 'insufficient_space'
      | 'download_failed'
      | 'integrity'
      | 'unsupported'
      | 'invalid_manifest',
    message: string,
  ) {
    super(message);
    this.name = 'ModelPackError';
  }
}
