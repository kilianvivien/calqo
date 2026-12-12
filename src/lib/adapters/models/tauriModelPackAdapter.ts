import type { ModelPackProgress } from '@/lib/models/modelPackManifest';
import { ModelPackError, type ModelPackAdapter } from './ModelPackAdapter';

/** Desktop pack storage: the Rust installer (`src-tauri/src/models.rs`)
 * downloads into the app data directory and re-validates every manifest. */

interface RustPackError {
  code: ModelPackError['code'] | 'cancelled';
  message: string;
}

function toError(error: unknown): Error {
  const value = error as Partial<RustPackError> | undefined;
  if (value?.code === 'cancelled') {
    return new DOMException('The download was cancelled.', 'AbortError');
  }
  if (value?.code && value.message) {
    return new ModelPackError(value.code, value.message);
  }
  return new ModelPackError('download_failed', String(error));
}

export const tauriModelPackAdapter: ModelPackAdapter = {
  async read(manifest) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<ArrayBuffer>('model_pack_read', { packId: manifest.id });
  },

  async status(manifest) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke('model_pack_status', { manifest });
  },

  async install(manifest, { licenseAccepted, signal, onProgress }) {
    const { invoke, Channel } = await import('@tauri-apps/api/core');
    const channel = new Channel<ModelPackProgress>();
    channel.onmessage = (progress) => onProgress?.(progress);
    const onAbort = () => {
      void invoke('model_pack_cancel', { packId: manifest.id });
    };
    if (signal?.aborted)
      throw new DOMException('The download was cancelled.', 'AbortError');
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await invoke('model_pack_install', {
        manifest,
        licenseAccepted,
        onProgress: channel,
      });
    } catch (error) {
      throw toError(error);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  },

  async remove(packId) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('model_pack_remove', { packId });
  },

  async freeBytes() {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<number | null>('model_pack_free_bytes');
  },
};
