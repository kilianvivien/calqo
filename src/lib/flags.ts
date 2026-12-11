import { create } from 'zustand';
import { appSettings } from '@/lib/adapters';

/** Typed feature flags for the 1.0.0 roadmap batches (roadmap-1.0 §4.4).
 *
 * Flags gate **editing UI only**. A project that uses a flagged feature must
 * still open, render and export with the flag off. Flags are removed at the
 * release candidate (Batch 11); they are not permanent toggles. */
export const FEATURE_FLAGS = [
  'adjustments',
  'effects',
  'masks',
  'smartCutout',
  'retouch',
  'paths',
  'textEffects',
  'magicResize',
  'carousel',
  'pdfExport',
  'aiImaging',
] as const;

export type FeatureFlag = (typeof FEATURE_FLAGS)[number];
export type FeatureFlags = Record<FeatureFlag, boolean>;

/** Roadmap batch each flag belongs to, shown in the Labs pane. */
export const FEATURE_FLAG_BATCH: Record<FeatureFlag, string> = {
  adjustments: 'B1',
  effects: 'B2',
  masks: 'B3',
  smartCutout: 'B4',
  retouch: 'B5',
  paths: 'B6',
  textEffects: 'B7',
  magicResize: 'B8',
  carousel: 'B9',
  pdfExport: 'B9',
  aiImaging: 'B10',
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

export const useFlagsStore = create<FlagsState>((set, get) => ({
  flags: DEFAULT_FEATURE_FLAGS,
  loaded: false,

  load: async () => {
    if (get().loaded) return;
    try {
      const stored = await appSettings.get<unknown>(FLAGS_SETTINGS_KEY);
      set({ flags: normalizeFeatureFlags(stored), loaded: true });
    } catch (err) {
      console.error('[Calqo] failed to load feature flags', err);
      set({ loaded: true });
    }
  },

  setFlag: (flag, enabled) => {
    const next = { ...get().flags, [flag]: enabled };
    set({ flags: next });
    persist(next);
  },
}));

/** React hook: whether a flagged editing UI should be shown. */
export function useFeatureFlag(flag: FeatureFlag): boolean {
  return useFlagsStore((s) => s.flags[flag]);
}

/** Non-reactive read for commands and services. */
export function isFeatureEnabled(flag: FeatureFlag): boolean {
  return useFlagsStore.getState().flags[flag];
}
