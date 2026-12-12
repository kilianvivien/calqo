import { create } from 'zustand';
import { appSettings, modelPacks } from '@/lib/adapters';
import {
  IMAGING_CAPABILITIES,
  type ImagingCapability,
  type ModelPackManifest,
  type ModelPackProgress,
  type ModelPackStatusKind,
} from '@/lib/models/modelPackManifest';
import { bundledManifests } from './bundledManifests';

/** Runtime state for model packs plus the user's API engine choice per
 * capability (roadmap-1.0 §4.3). The preference holds engine ids only: keys
 * stay in the AI settings / keychain and never reach backups or projects. */

export const IMAGING_SETTINGS_KEY = 'imaging.engines';

export interface PackState {
  status: ModelPackStatusKind;
  progress?: ModelPackProgress;
  error?: string;
}

export type ApiEnginePreferences = Partial<
  Record<ImagingCapability, string | null>
>;

/** Image model served by the custom OpenAI-compatible endpoint. It is separate
 * from that endpoint's chat model. */
function normalizeCustomModel(stored: unknown): string {
  const value = (stored as { customModel?: unknown } | null)?.customModel;
  return typeof value === 'string' ? value.slice(0, 200) : '';
}

function normalizePreferences(stored: unknown): ApiEnginePreferences {
  const next: ApiEnginePreferences = {};
  if (!stored || typeof stored !== 'object') return next;
  for (const capability of IMAGING_CAPABILITIES) {
    const value = (stored as Record<string, unknown>)[capability];
    if (typeof value === 'string' || value === null) next[capability] = value;
  }
  return next;
}

interface ImagingState {
  packs: Record<string, PackState>;
  apiEngines: ApiEnginePreferences;
  customModel: string;
  loaded: boolean;
  load: () => Promise<void>;
  refresh: (manifests?: readonly ModelPackManifest[]) => Promise<void>;
  install: (
    manifest: ModelPackManifest,
    licenseAccepted: boolean,
  ) => Promise<void>;
  cancel: (packId: string) => void;
  remove: (packId: string) => Promise<void>;
  setApiEngine: (
    capability: ImagingCapability,
    engineId: string | null,
  ) => void;
  setCustomModel: (model: string) => void;
}

const controllers = new Map<string, AbortController>();

export const useImagingStore = create<ImagingState>((set, get) => {
  const setPack = (packId: string, state: PackState) =>
    set((current) => ({ packs: { ...current.packs, [packId]: state } }));

  const persist = () => {
    const { apiEngines, customModel } = get();
    void appSettings
      .set(IMAGING_SETTINGS_KEY, {
        ...apiEngines,
        ...(customModel ? { customModel } : {}),
      })
      .catch((err) => {
        console.error('[Calqo] failed to persist imaging engine choice', err);
      });
  };

  return {
    packs: {},
    apiEngines: {},
    customModel: '',
    loaded: false,

    load: async () => {
      if (get().loaded) return;
      const stored = await appSettings
        .get<unknown>(IMAGING_SETTINGS_KEY)
        .catch(() => null);
      set({
        apiEngines: normalizePreferences(stored),
        customModel: normalizeCustomModel(stored),
        loaded: true,
      });
      await get().refresh();
    },

    refresh: async (manifests = bundledManifests) => {
      await Promise.all(
        manifests.map(async (manifest) => {
          if (get().packs[manifest.id]?.status === 'downloading') return;
          const status = await modelPacks
            .status(manifest)
            .catch(() => 'not_installed' as const);
          const current = get().packs[manifest.id];
          // A download that started meanwhile owns the state; a failure keeps
          // its message until the user retries, unless the pack is now installed.
          if (current?.status === 'downloading') return;
          if (current?.status === 'error' && status !== 'installed') return;
          setPack(manifest.id, { status });
        }),
      );
    },

    install: async (manifest, licenseAccepted) => {
      if (controllers.has(manifest.id)) return;
      const controller = new AbortController();
      controllers.set(manifest.id, controller);
      setPack(manifest.id, { status: 'downloading' });
      try {
        await modelPacks.install(manifest, {
          licenseAccepted,
          signal: controller.signal,
          onProgress: (progress) =>
            setPack(manifest.id, { status: 'downloading', progress }),
        });
        setPack(manifest.id, { status: 'installed' });
      } catch (error) {
        if ((error as DOMException)?.name === 'AbortError') {
          setPack(manifest.id, { status: 'not_installed' });
        } else {
          setPack(manifest.id, {
            status: 'error',
            error: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        controllers.delete(manifest.id);
      }
    },

    cancel: (packId) => controllers.get(packId)?.abort(),

    remove: async (packId) => {
      controllers.get(packId)?.abort();
      await modelPacks.remove(packId);
      setPack(packId, { status: 'not_installed' });
    },

    setApiEngine: (capability, engineId) => {
      set({ apiEngines: { ...get().apiEngines, [capability]: engineId } });
      persist();
    },

    setCustomModel: (model) => {
      set({ customModel: model.slice(0, 200) });
      persist();
    },
  };
});
