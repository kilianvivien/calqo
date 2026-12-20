import { create } from 'zustand';
import { appSettings } from '@/lib/adapters';
import {
  layerAnimationSchema,
  MAX_SCENE_DURATION_MS,
  MIN_SCENE_DURATION_MS,
  type CalqoArtboard,
  type LayerAnimation,
} from '@/lib/schema';
import {
  STAGGER_ORDERS,
  planStagger,
  sceneDurationOfArtboard,
  type StaggerSettings,
} from './timeline';
import { planMotionTransfer, type TransferPlan } from './motionTransfer';

/**
 * Motion presets saved on this device (roadmap 1.2, Phase 1 §3). An entry
 * holds only the animation, the scene and format it was authored for, and
 * optional stagger settings — never source content, asset references or layer
 * ids — so it applies to any layer in any project. Stored through the settings
 * adapter, so browser and desktop builds both keep them.
 */
const SETTINGS_KEY = 'animation.motionPresets';
const MAX_PRESETS = 80;

export interface MotionPreset {
  id: string;
  name: string;
  createdAt: number;
  animation: LayerAnimation;
  sceneDuration: number;
  artboard: { width: number; height: number };
  stagger?: StaggerSettings;
}

function newId(): string {
  return `motion_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Accept only well-formed entries; anything else is dropped on load. */
export function normalizeMotionPresets(stored: unknown): MotionPreset[] {
  if (!Array.isArray(stored)) return [];
  const out: MotionPreset[] = [];
  for (const raw of stored) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const animation = layerAnimationSchema.safeParse(item.animation);
    const board = item.artboard as Record<string, unknown> | undefined;
    const sceneDuration = Number(item.sceneDuration);
    if (
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.createdAt !== 'number' ||
      !animation.success ||
      !(
        sceneDuration >= MIN_SCENE_DURATION_MS &&
        sceneDuration <= MAX_SCENE_DURATION_MS
      ) ||
      !board ||
      !(Number(board.width) > 0 && Number(board.height) > 0)
    ) {
      continue;
    }
    const stagger = item.stagger as Record<string, unknown> | undefined;
    const validStagger =
      stagger &&
      STAGGER_ORDERS.includes(stagger.order as StaggerSettings['order']) &&
      Number(stagger.interval) >= 0 &&
      Number(stagger.interval) <= 10_000;
    out.push({
      id: item.id,
      name: item.name.slice(0, 80),
      createdAt: item.createdAt,
      animation: animation.data,
      sceneDuration,
      artboard: { width: Number(board.width), height: Number(board.height) },
      ...(validStagger
        ? {
            stagger: {
              order: stagger.order as StaggerSettings['order'],
              interval: Number(stagger.interval),
            },
          }
        : {}),
    });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_PRESETS);
}

/** Build a preset from a layer's animation; the caller supplies the name. */
export function createMotionPreset(
  name: string,
  animation: LayerAnimation,
  artboard: CalqoArtboard,
  stagger?: StaggerSettings,
): MotionPreset {
  return {
    id: newId(),
    name: name.trim().slice(0, 80) || 'Motion',
    createdAt: Date.now(),
    animation: structuredClone(animation),
    sceneDuration: sceneDurationOfArtboard(artboard),
    artboard: { width: artboard.width, height: artboard.height },
    ...(stagger ? { stagger: { ...stagger } } : {}),
  };
}

/**
 * Plan applying a preset to layers: timing fits the destination scene,
 * offsets follow the format, and with two or more targets the saved stagger
 * (if any) spaces their starts.
 */
export function planMotionPreset(
  preset: MotionPreset,
  artboard: CalqoArtboard,
  layerIds: readonly string[],
): TransferPlan {
  const transfer = planMotionTransfer(artboard, layerIds, preset, 'fit');
  if (!preset.stagger || transfer.animations.size < 2) return transfer;
  const staged: CalqoArtboard = structuredClone(artboard);
  const assign = (layers: CalqoArtboard['layers']) => {
    for (const layer of layers) {
      const next = transfer.animations.get(layer.id);
      if (next) layer.animation = structuredClone(next);
      if (layer.type === 'group') assign(layer.children);
    }
  };
  assign(staged.layers);
  const stagger = planStagger(
    staged,
    [...transfer.animations.keys()],
    preset.stagger,
  );
  for (const [id, animation] of stagger.animations)
    transfer.animations.set(id, animation);
  return transfer;
}

let persistChain: Promise<void> = Promise.resolve();

function persist(items: MotionPreset[]): void {
  const snapshot = structuredClone(items);
  persistChain = persistChain
    .catch(() => undefined)
    .then(() => appSettings.set(SETTINGS_KEY, snapshot))
    .catch((err) => {
      console.error('[Calqo] failed to persist motion presets', err);
    });
}

interface MotionPresetState {
  items: MotionPreset[];
  loaded: boolean;
  load: () => Promise<void>;
  add: (preset: MotionPreset) => void;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
}

export const useMotionPresetStore = create<MotionPresetState>((set, get) => ({
  items: [],
  loaded: false,

  load: async () => {
    if (get().loaded) return;
    try {
      const stored = await appSettings.get<unknown>(SETTINGS_KEY);
      set({ items: normalizeMotionPresets(stored), loaded: true });
      return;
    } catch (err) {
      console.error('[Calqo] failed to load motion presets', err);
    }
    set({ loaded: true });
  },

  add: (preset) => {
    const next = [preset, ...get().items].slice(0, MAX_PRESETS);
    set({ items: next });
    persist(next);
  },

  rename: (id, name) => {
    const trimmed = name.trim().slice(0, 80);
    if (!trimmed) return;
    const next = get().items.map((item) =>
      item.id === id ? { ...item, name: trimmed } : item,
    );
    set({ items: next });
    persist(next);
  },

  remove: (id) => {
    const next = get().items.filter((item) => item.id !== id);
    set({ items: next });
    persist(next);
  },
}));

export const motionPresetStore = useMotionPresetStore;
