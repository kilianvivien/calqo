import { create } from 'zustand';
import { appSettings } from '@/lib/adapters';

/** Typed feature flags for the 1.0.0 roadmap batches (roadmap-1.0 §4.4).
 *
 * Flags gate **editing UI only**. A project that uses a flagged feature must
 * still open, render and export with the flag off. Only batches awaiting
 * qualification remain here. */
export const FEATURE_FLAGS = [
  'adjustments',
  'effects',
  'smartCutout',
  'retouch',
  'textEffects',
  'carousel',
  'pdfExport',
] as const;

export type FeatureFlag = (typeof FEATURE_FLAGS)[number];
export type FeatureFlags = Record<FeatureFlag, boolean>;

/** Roadmap batch each flag belongs to, shown in the Labs pane. */
export const FEATURE_FLAG_BATCH: Record<FeatureFlag, string> = {
  adjustments: 'B1',
  effects: 'B2',
  smartCutout: 'B4',
  retouch: 'B5',
  textEffects: 'B7',
  carousel: 'B9',
  pdfExport: 'B9',
};

export const FLAGS_SETTINGS_KEY = 'labs.flags';

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = Object.fromEntries(
  FEATURE_FLAGS.map((flag) => [flag, false]),
) as FeatureFlags;

export function isFeatureFlag(value: unknown): value is FeatureFlag {
  return (
    typeof value === 'string' &&
    (FEATURE_FLAGS as readonly string[]).includes(value)
  );
}

/** Keep only known flags with boolean values; everything else is default off,
 * so a stale or tampered settings record cannot enable unknown behaviour. */
export function normalizeFeatureFlags(stored: unknown): FeatureFlags {
  const next = { ...DEFAULT_FEATURE_FLAGS };
  if (!stored || typeof stored !== 'object') return next;
  for (const [key, value] of Object.entries(stored)) {
    if (isFeatureFlag(key) && typeof value === 'boolean') next[key] = value;
  }
  return next;
}

let persistChain: Promise<void> = Promise.resolve();

function persist(flags: FeatureFlags): void {
  const snapshot = { ...flags };
  persistChain = persistChain
    .catch(() => undefined)
    .then(() => appSettings.set(FLAGS_SETTINGS_KEY, snapshot))
    .catch((err) => {
      console.error('[Calqo] failed to persist feature flags', err);
    });
}

interface FlagsState {
  flags: FeatureFlags;
  loaded: boolean;
  load: () => Promise<void>;
  setFlag: (flag: FeatureFlag, enabled: boolean) => void;
}

export const useFlagsStore = create<FlagsState>((set, get) => {
  let loading: Promise<void> | undefined;
  // A fast click during startup must survive a late settings read without
  // overwriting saved choices for the other tools.
  let pending: Partial<FeatureFlags> = {};
  async function hydrate() {
    let stored: unknown;
    try {
      stored = await appSettings.get<unknown>(FLAGS_SETTINGS_KEY);
    } catch (err) {
      console.error('[Calqo] failed to load feature flags', err);
    }
    const flags = { ...normalizeFeatureFlags(stored), ...pending };
    if (Object.keys(pending).length) persist(flags);
    pending = {};
    set({ flags, loaded: true });
  }
  return {
    flags: DEFAULT_FEATURE_FLAGS,
    loaded: false,
    load: () => {
      if (get().loaded) return Promise.resolve();
      return (loading ??= hydrate().finally(() => {
        loading = undefined;
      }));
    },
    setFlag: (flag, enabled) => {
      const flags = { ...get().flags, [flag]: enabled };
      set({ flags });
      if (get().loaded) persist(flags);
      else {
        pending[flag] = enabled;
        void get().load();
      }
    },
  };
});

/** React hook: whether a flagged editing UI should be shown. */
export function useFeatureFlag(flag: FeatureFlag): boolean {
  return useFlagsStore((s) => s.flags[flag]);
}

/** Non-reactive read for commands and services. */
export function isFeatureEnabled(flag: FeatureFlag): boolean {
  return useFlagsStore.getState().flags[flag];
}
