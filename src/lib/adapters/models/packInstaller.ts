import {
  modelPackManifestSchema,
  packDownloadBytes,
  type ModelPackManifest,
} from '@/lib/models/modelPackManifest';
import { Sha256 } from '@/lib/models/sha256';
import {
  ModelPackError,
  type ModelPackAdapter,
  type ModelPackInstallOptions,
} from './ModelPackAdapter';

/** Storage-agnostic pack installer (roadmap-1.0 §4.3), used by the browser
 * adapter and mirrored by the Rust installer:
 *
 * 1. validate the manifest, check the licence was accepted and space is free;
 * 2. stream each artifact into a staging directory, hashing as it arrives;
 * 3. refuse any size or sha256 mismatch and discard the staging area;
 * 4. write the installed marker last — the single atomic step that flips the
 *    pack to installed. A crash before it leaves the pack not installed. */

export interface InstalledMarker {
  packId: string;
  revision: string;
  installedAt: string;
  artifacts: { path: string; size: number; sha256: string }[];
}

export interface PackWriter {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

export interface PackStaging {
  openWriter(path: string): Promise<PackWriter>;
  /** Make the staged revision the installed one (writes the marker). */
  commit(marker: InstalledMarker): Promise<void>;
  discard(): Promise<void>;
}

export interface PackFileSystem {
  supported(): boolean;
  beginStaging(packId: string, revision: string): Promise<PackStaging>;
  readMarker(packId: string): Promise<InstalledMarker | null>;
  removePack(packId: string): Promise<void>;
  freeBytes(): Promise<number | null>;
}

type FetchLike = (
  url: string,
  init: { signal?: AbortSignal },
) => Promise<Response>;

function abortError(): DOMException {
  return new DOMException('The download was cancelled.', 'AbortError');
}

export async function installPack(
  manifestInput: ModelPackManifest,
  fs: PackFileSystem,
  fetchFn: FetchLike,
  { licenseAccepted, signal, onProgress }: ModelPackInstallOptions,
): Promise<void> {
  const parsed = modelPackManifestSchema.safeParse(manifestInput);
  if (!parsed.success) {
    throw new ModelPackError(
      'invalid_manifest',
      'The model pack manifest is invalid.',
    );
  }
  const manifest = parsed.data;
  if (!licenseAccepted) {
    throw new ModelPackError(
      'license_not_accepted',
      'The model licence was not accepted.',
    );
  }
  if (!fs.supported()) {
    throw new ModelPackError(
      'unsupported',
      'This browser cannot store model packs.',
    );
  }
  const totalBytes = packDownloadBytes(manifest);
  const free = await fs.freeBytes();
  if (free !== null && free < Math.max(manifest.minimumFreeBytes, totalBytes)) {
    throw new ModelPackError(
      'insufficient_space',
      'Not enough free space for this model.',
    );
  }
  if (signal?.aborted) throw abortError();

  const staging = await fs.beginStaging(
    manifest.id,
    manifest.upstream.revision,
  );
  let receivedBytes = 0;
  try {
    for (const artifact of manifest.artifacts) {
      const response = await fetchFn(artifact.url, { signal });
      if (!response.ok || !response.body) {
        throw new ModelPackError(
          'download_failed',
          `Download failed for ${artifact.path} (HTTP ${response.status}).`,
        );
      }
      const writer = await staging.openWriter(artifact.path);
      const hash = new Sha256();
      const reader = response.body.getReader();
      let artifactBytes = 0;
      try {
        for (;;) {
          if (signal?.aborted) throw abortError();
          const { done, value } = await reader.read();
          if (done) break;
          artifactBytes += value.length;
          if (artifactBytes > artifact.size) {
            throw new ModelPackError(
              'integrity',
              `${artifact.path} is larger than expected.`,
            );
          }
          hash.update(value);
          await writer.write(value);
          receivedBytes += value.length;
          onProgress?.({
            receivedBytes,
            totalBytes,
            artifact: artifact.path,
            phase: 'downloading',
          });
        }
      } finally {
        await writer.close();
        reader.releaseLock();
      }
      onProgress?.({
        receivedBytes,
        totalBytes,
        artifact: artifact.path,
        phase: 'verifying',
      });
      if (artifactBytes !== artifact.size || hash.hex() !== artifact.sha256) {
        throw new ModelPackError(
          'integrity',
          `${artifact.path} failed its integrity check.`,
        );
      }
    }
    if (signal?.aborted) throw abortError();
    onProgress?.({ receivedBytes, totalBytes, phase: 'finalizing' });
    await staging.commit({
      packId: manifest.id,
      revision: manifest.upstream.revision,
      installedAt: new Date().toISOString(),
      artifacts: manifest.artifacts.map(({ path, size, sha256 }) => ({
        path,
        size,
        sha256,
      })),
    });
  } catch (error) {
    await staging.discard().catch(() => undefined);
    throw error;
  }
}

export function createInstallerModelPackAdapter(
  fs: PackFileSystem,
  fetchFn: FetchLike = (url, init) => fetch(url, init),
): ModelPackAdapter {
  return {
    async status(manifest) {
      if (!fs.supported()) return 'unsupported';
      const marker = await fs.readMarker(manifest.id).catch(() => null);
      return marker?.revision === manifest.upstream.revision
        ? 'installed'
        : 'not_installed';
    },
    install: (manifest, options) => installPack(manifest, fs, fetchFn, options),
    remove: (packId) => fs.removePack(packId),
    freeBytes: () => fs.freeBytes(),
  };
}
