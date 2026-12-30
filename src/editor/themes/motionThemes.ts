import { produce, type Draft } from 'immer';
import { z } from 'zod';
import {
  ANIM_CAPS,
  CAMERA_TILT,
  DEFAULT_SCENE_DURATION_MS,
  EMPHASIS_PRESET_KINDS,
  ENTER_EXIT_PRESET_KINDS,
  ENTER_PRESET_KINDS,
  LAYER_DISTANCE,
  MAX_SPRING_BOUNCE,
  MOTION_INTENSITY,
  PRESET_STRENGTH,
  SCENE_TRANSITION_KINDS,
  TEXT_PRESET_KINDS,
  cameraSchema,
  presetInstanceSchema,
  MAX_TRANSITION_MS,
  MOTION_PACE,
  sceneTransitionDurationMs,
  type CalqoArtboard,
  type CalqoLayer,
  type CalqoProject,
  type Camera,
  type CameraPose,
  type LayerAnimation,
  type LayerRole,
  type PresetInstance,
  type PresetKind,
  type SceneTransitionKind,
} from '@/lib/schema';
import { MAX_CLIP_DURATION_MS } from '@/lib/schema/schema';
import { readingMs, textOf } from '@/editor/preflight/preflight';
import { flattenLayers } from '@/editor/utils/layers';
import { sameEasing } from '@/editor/animation/easing';
import {
  cameraOrigin,
  motionOrigin,
  stampCamera,
  stampMotion,
} from '@/editor/animation/motionOrigin';
import { PRESET_CATALOG } from '@/editor/animation/presets';
import type { MOTION_THEME_IDS } from './catalog';
import { growthFor } from '@/editor/charts/chartData';
import { detectRoles } from './roles';

/** Animation themes (1.3): one set of presets, stagger and transition, given
 * to layers by role. Everything uses the presets of Animate mode, so each
 * layer stays editable there afterwards. */

export type Move = Omit<PresetInstance, 'delay'>;
export const MOTION_ROLES = [
  'headline',
  'supporting',
  'photo',
  'logo',
  'button',
  'shape',
] as const;
export type MotionRole = (typeof MOTION_ROLES)[number];

export interface MotionTheme {
  /** One of `MOTION_THEME_IDS`, or the library id of a saved theme. */
  id: string;
  /** Saved themes only; the app names its own. */
  name?: string;
  enter: Record<MotionRole, Move>;
  /** Loops that play while the scene holds. */
  hold?: Partial<Record<MotionRole, Move>>;
  exit?: Partial<Record<MotionRole, Move>>;
  /** Who arrives first. Pictures come before the words by default. */
  order?: readonly MotionRole[];
  /** ms between one layer and the next. */
  stagger: number;
  transition: { kind: SceneTransitionKind; duration: number };
  /** px in front of the board, or behind it. Only the camera shows it. */
  distance?: Partial<Record<MotionRole | 'background', number>>;
  /** What the camera does during each scene. */
  camera?: ThemeCamera;
}
export type ThemeCamera = Omit<Camera, 'theme'>;

const SMOOTH = { type: 'bezier', x1: 0.16, y1: 1, x2: 0.3, y2: 1 } as const;
const STILL: CameraPose = { x: 0, y: 0, z: 0, tiltX: 0, tiltY: 0 };

const fade = (duration: number): Move => ({
  kind: 'fade',
  duration,
  easing: 'ease-out',
});

/** Distances are for a board whose short side is 1080 px. */
export const MOTION_THEMES: (MotionTheme & {
  id: (typeof MOTION_THEME_IDS)[number];
})[] = [
  {
    id: 'calm',
    enter: {
      headline: {
        kind: 'rise',
        direction: 'up',
        distance: 40,
        duration: 900,
        easing: 'ease-out',
      },
      supporting: fade(900),
      photo: { kind: 'blur-in', duration: 1000, easing: 'ease-out' },
      logo: fade(700),
      button: fade(800),
      shape: fade(800),
    },
    stagger: 180,
    transition: { kind: 'fade', duration: 600 },
  },
  {
    id: 'snap',
    enter: {
      headline: {
        kind: 'slide',
        direction: 'left',
        distance: 160,
        duration: 320,
        easing: 'ease-out',
      },
      supporting: {
        kind: 'slide',
        direction: 'left',
        distance: 90,
        duration: 280,
        easing: 'ease-out',
      },
      photo: {
        kind: 'wipe',
        direction: 'left',
        duration: 360,
        easing: 'ease-in-out',
      },
      logo: fade(200),
      button: { kind: 'pop', duration: 260, easing: 'ease-out' },
      shape: {
        kind: 'wipe',
        direction: 'left',
        duration: 320,
        easing: 'ease-in-out',
      },
    },
    stagger: 80,
    transition: { kind: 'slide', duration: 300 },
  },
  {
    id: 'bounce',
    enter: {
      headline: { kind: 'pop', duration: 620, easing: 'bounce' },
      supporting: {
        kind: 'rise',
        direction: 'up',
        distance: 90,
        duration: 520,
        easing: 'overshoot',
      },
      photo: { kind: 'pop', duration: 600, easing: 'overshoot' },
      logo: { kind: 'pop', duration: 420, easing: 'overshoot' },
      button: { kind: 'pop', duration: 560, easing: 'bounce' },
      shape: { kind: 'pop', duration: 480, easing: 'overshoot' },
    },
    hold: { button: { kind: 'pulse', duration: 1100, easing: 'ease-in-out' } },
    stagger: 130,
    transition: { kind: 'slide', duration: 500 },
  },
  {
    id: 'editorial',
    enter: {
      headline: {
        kind: 'wipe',
        direction: 'up',
        duration: 800,
        easing: 'ease-in-out',
      },
      supporting: {
        kind: 'rise',
        direction: 'up',
        distance: 24,
        duration: 700,
        easing: 'ease-out',
      },
      photo: {
        kind: 'wipe',
        direction: 'left',
        duration: 900,
        easing: 'ease-in-out',
      },
      logo: fade(600),
      button: fade(600),
      shape: {
        kind: 'wipe',
        direction: 'left',
        duration: 700,
        easing: 'ease-in-out',
      },
    },
    stagger: 150,
    transition: { kind: 'fade', duration: 450 },
  },
  {
    id: 'cinematic',
    enter: {
      headline: { kind: 'blur-in', duration: 1600, easing: 'ease-out' },
      supporting: { kind: 'blur-in', duration: 1400, easing: 'ease-out' },
      photo: { kind: 'blur-in', duration: 2000, easing: 'ease-in-out' },
      logo: fade(1200),
      button: fade(1200),
      shape: fade(1400),
    },
    stagger: 350,
    transition: { kind: 'fade', duration: 1000 },
  },
  {
    id: 'cascade',
    enter: {
      headline: {
        kind: 'slide',
        direction: 'down',
        distance: 260,
        duration: 640,
        easing: 'overshoot',
      },
      supporting: {
        kind: 'rise',
        direction: 'down',
        distance: 160,
        duration: 560,
        easing: 'overshoot',
      },
      photo: {
        kind: 'wipe',
        direction: 'down',
        duration: 700,
        easing: 'ease-in-out',
      },
      logo: {
        kind: 'rise',
        direction: 'down',
        distance: 80,
        duration: 420,
        easing: 'overshoot',
      },
      button: {
        kind: 'slide',
        direction: 'down',
        distance: 160,
        duration: 560,
        easing: 'bounce',
      },
      shape: {
        kind: 'wipe',
        direction: 'down',
        duration: 520,
        easing: 'ease-in-out',
      },
    },
    stagger: 220,
    transition: { kind: 'slide', duration: 450 },
  },
  {
    id: 'float',
    enter: {
      headline: {
        kind: 'rise',
        direction: 'up',
        distance: 220,
        duration: 1300,
        easing: 'ease-out',
      },
      supporting: {
        kind: 'rise',
        direction: 'up',
        distance: 150,
        duration: 1200,
        easing: 'ease-out',
      },
      photo: {
        kind: 'rise',
        direction: 'up',
        distance: 90,
        duration: 1500,
        easing: 'ease-out',
      },
      logo: {
        kind: 'rise',
        direction: 'up',
        distance: 60,
        duration: 1000,
        easing: 'ease-out',
      },
      button: {
        kind: 'rise',
        direction: 'up',
        distance: 120,
        duration: 1200,
        easing: 'ease-out',
      },
      shape: {
        kind: 'rise',
        direction: 'up',
        distance: 60,
        duration: 1100,
        easing: 'ease-out',
      },
    },
    hold: { button: { kind: 'float', duration: 2600, easing: 'ease-in-out' } },
    stagger: 120,
    transition: { kind: 'fade', duration: 700 },
  },
  {
    id: 'crossing',
    enter: {
      headline: {
        kind: 'rise',
        direction: 'left',
        distance: 320,
        duration: 560,
        easing: 'ease-out',
      },
      supporting: {
        kind: 'rise',
        direction: 'right',
        distance: 240,
        duration: 520,
        easing: 'ease-out',
      },
      photo: {
        kind: 'wipe',
        direction: 'right',
        duration: 600,
        easing: 'ease-in-out',
      },
      logo: {
        kind: 'rise',
        direction: 'right',
        distance: 100,
        duration: 400,
        easing: 'ease-out',
      },
      button: {
        kind: 'rise',
        direction: 'left',
        distance: 200,
        duration: 480,
        easing: 'overshoot',
      },
      shape: {
        kind: 'rise',
        direction: 'right',
        distance: 180,
        duration: 480,
        easing: 'ease-out',
      },
    },
    hold: { button: { kind: 'wiggle', duration: 900, easing: 'ease-in-out' } },
    stagger: 100,
    transition: { kind: 'slide', duration: 400 },
  },
  {
    id: 'neon',
    enter: {
      headline: { kind: 'flicker', duration: 1200, easing: 'linear' },
      supporting: { kind: 'blur-in', duration: 700, easing: 'ease-out' },
      photo: {
        kind: 'blur-in',
        duration: 1000,
        easing: 'ease-out',
        strength: 150,
      },
      logo: { kind: 'flicker', duration: 1000, easing: 'linear' },
      button: { kind: 'flicker', duration: 1000, easing: 'linear' },
      shape: { kind: 'blur-in', duration: 800, easing: 'ease-out' },
    },
    hold: {
      headline: {
        kind: 'flicker',
        duration: 3400,
        easing: 'linear',
        strength: 60,
      },
      button: { kind: 'pulse', duration: 1300, easing: 'ease-in-out' },
    },
    stagger: 260,
    transition: { kind: 'fade', duration: 350 },
  },
  {
    id: 'paper',
    enter: {
      headline: {
        kind: 'toss',
        direction: 'down',
        distance: 260,
        duration: 800,
        easing: { type: 'spring', bounce: 0.4 },
        strength: 70,
      },
      supporting: {
        kind: 'toss',
        direction: 'up',
        distance: 160,
        duration: 700,
        easing: { type: 'spring', bounce: 0.3 },
        strength: 45,
      },
      photo: {
        kind: 'toss',
        direction: 'down',
        distance: 340,
        duration: 950,
        easing: { type: 'spring', bounce: 0.45 },
        strength: 120,
      },
      logo: {
        kind: 'toss',
        direction: 'up',
        distance: 120,
        duration: 600,
        easing: { type: 'spring', bounce: 0.35 },
      },
      button: {
        kind: 'toss',
        direction: 'down',
        distance: 180,
        duration: 650,
        easing: { type: 'spring', bounce: 0.5 },
        strength: 130,
      },
      shape: {
        kind: 'toss',
        direction: 'up',
        distance: 260,
        duration: 750,
        easing: { type: 'spring', bounce: 0.3 },
        strength: 80,
      },
    },
    stagger: 170,
    transition: { kind: 'slide', duration: 450 },
  },
  {
    id: 'kinetic',
    enter: {
      headline: {
        kind: 'zoom',
        duration: 620,
        easing: { type: 'spring', bounce: 0.25 },
        strength: 130,
      },
      supporting: {
        kind: 'word-rise',
        duration: 900,
        easing: 'overshoot',
        split: 'word',
      },
      photo: {
        kind: 'slide',
        direction: 'up',
        distance: 420,
        duration: 560,
        easing: { type: 'bezier', x1: 0.16, y1: 1, x2: 0.3, y2: 1 },
      },
      logo: { kind: 'pop', duration: 360, easing: 'ease-out' },
      button: { kind: 'zoom', duration: 420, easing: 'ease-out' },
      shape: {
        kind: 'wipe',
        direction: 'left',
        duration: 380,
        easing: { type: 'bezier', x1: 0.16, y1: 1, x2: 0.3, y2: 1 },
      },
    },
    order: ['shape', 'headline', 'supporting', 'photo', 'button', 'logo'],
    stagger: 240,
    transition: { kind: 'slide', duration: 280 },
  },
  {
    id: 'retro',
    enter: {
      headline: {
        kind: 'slide',
        direction: 'right',
        distance: 320,
        duration: 500,
        easing: { type: 'steps', count: 4 },
      },
      supporting: {
        kind: 'typewriter',
        duration: 1100,
        easing: 'linear',
        split: 'letter',
      },
      photo: {
        kind: 'wipe',
        direction: 'up',
        duration: 640,
        easing: { type: 'steps', count: 6 },
      },
      logo: {
        kind: 'fade',
        duration: 300,
        easing: { type: 'steps', count: 2 },
      },
      button: {
        kind: 'zoom',
        duration: 360,
        easing: { type: 'steps', count: 3 },
      },
      shape: {
        kind: 'wipe',
        direction: 'left',
        duration: 400,
        easing: { type: 'steps', count: 4 },
      },
    },
    hold: {
      button: {
        kind: 'pulse',
        duration: 1000,
        easing: { type: 'steps', count: 2 },
      },
    },
    stagger: 200,
    transition: { kind: 'cut', duration: 0 },
  },
  {
    id: 'launch',
    enter: {
      headline: {
        kind: 'rise',
        direction: 'up',
        distance: 70,
        duration: 900,
        easing: { type: 'bezier', x1: 0.16, y1: 1, x2: 0.3, y2: 1 },
      },
      supporting: {
        kind: 'rise',
        direction: 'up',
        distance: 40,
        duration: 800,
        easing: { type: 'bezier', x1: 0.16, y1: 1, x2: 0.3, y2: 1 },
      },
      photo: {
        kind: 'zoom',
        duration: 1500,
        easing: { type: 'bezier', x1: 0.16, y1: 1, x2: 0.3, y2: 1 },
        strength: 25,
      },
      logo: fade(700),
      button: {
        kind: 'pop',
        duration: 600,
        easing: { type: 'spring', bounce: 0.2 },
        strength: 30,
      },
      shape: fade(900),
    },
    hold: {
      headline: { kind: 'shine', duration: 3200, easing: 'ease-in-out' },
      photo: { kind: 'shine', duration: 3200, easing: 'ease-in-out' },
      // A product is often drawn with shapes.
      shape: { kind: 'shine', duration: 3200, easing: 'ease-in-out' },
      button: { kind: 'shine', duration: 3200, easing: 'ease-in-out' },
    },
    stagger: 260,
    transition: { kind: 'fade', duration: 700 },
  },
  {
    // The camera never goes further than the margin of a board.
    id: 'parallax',
    enter: {
      headline: {
        kind: 'rise',
        direction: 'up',
        distance: 60,
        duration: 1000,
        easing: SMOOTH,
      },
      supporting: {
        kind: 'rise',
        direction: 'up',
        distance: 40,
        duration: 900,
        easing: SMOOTH,
      },
      photo: { kind: 'zoom', duration: 1400, easing: SMOOTH, strength: 25 },
      logo: fade(700),
      button: {
        kind: 'rise',
        direction: 'up',
        distance: 50,
        duration: 800,
        easing: SMOOTH,
      },
      shape: fade(900),
    },
    stagger: 160,
    transition: { kind: 'slide', duration: 500 },
    distance: {
      background: -700,
      shape: -420,
      photo: -180,
      supporting: 60,
      headline: 160,
      button: 220,
    },
    camera: {
      from: { ...STILL, x: -40, z: -30 },
      to: { ...STILL, x: 40, z: 45 },
      easing: 'ease-in-out',
    },
  },
  {
    id: 'card-deck',
    enter: {
      headline: {
        kind: 'fold',
        direction: 'down',
        duration: 800,
        easing: { type: 'spring', bounce: 0.25 },
      },
      supporting: {
        kind: 'fold',
        direction: 'down',
        duration: 700,
        easing: { type: 'spring', bounce: 0.2 },
      },
      photo: {
        kind: 'flip',
        direction: 'left',
        duration: 900,
        easing: { type: 'spring', bounce: 0.2 },
      },
      logo: fade(500),
      button: {
        kind: 'flip',
        direction: 'up',
        duration: 700,
        easing: { type: 'spring', bounce: 0.3 },
      },
      shape: {
        kind: 'flip',
        direction: 'left',
        duration: 800,
        easing: { type: 'spring', bounce: 0.15 },
      },
    },
    stagger: 170,
    transition: { kind: 'stack', duration: 700 },
  },
  {
    id: 'showcase',
    enter: {
      headline: {
        kind: 'letter-turn',
        duration: 1300,
        easing: 'ease-out',
        split: 'letter',
      },
      supporting: fade(900),
      photo: {
        kind: 'flip',
        direction: 'right',
        duration: 1300,
        easing: SMOOTH,
      },
      logo: fade(700),
      button: { kind: 'zoom', duration: 700, easing: SMOOTH, strength: 40 },
      shape: fade(900),
    },
    hold: { photo: { kind: 'sway', duration: 6000, easing: 'ease-in-out' } },
    stagger: 220,
    transition: { kind: 'cube', duration: 900 },
    distance: { shape: -160, photo: 90, headline: 140, button: 160 },
    camera: {
      from: { ...STILL, tiltX: 3, tiltY: -9, z: -70 },
      to: { ...STILL, tiltX: -2, tiltY: 9, z: -70 },
      easing: 'ease-in-out',
      back: true,
    },
  },
];

export const motionTheme = (id: string) =>
  MOTION_THEMES.find((theme) => theme.id === id);

const timed = (move: Move, pace: number): Move => ({
  ...move,
  duration: Math.round((move.duration * pace) / 100),
});

/** A move with its travel and size at `intensity` %. Its timing stays, and a
 * gentle one no longer bounces. */
function strong(move: Move, intensity: number): Move {
  if (intensity === 100) return move;
  const { usesDistance, usesStrength, defaults } = PRESET_CATALOG[move.kind];
  const next = { ...move };
  const { easing } = move;
  if (intensity < 60 && (easing === 'overshoot' || easing === 'bounce'))
    next.easing = 'ease-out';
  else if (typeof easing === 'object' && easing.type === 'spring')
    next.easing = {
      type: 'spring',
      bounce: Math.min(
        MAX_SPRING_BOUNCE,
        Math.round(easing.bounce * intensity) / 100,
      ),
    };
  if (usesDistance)
    next.distance = Math.min(
      ANIM_CAPS.distance,
      Math.max(
        1,
        ((move.distance ?? defaults.distance ?? 0) * intensity) / 100,
      ),
    );
  if (usesStrength)
    next.strength = Math.min(
      PRESET_STRENGTH.max,
      Math.max(
        PRESET_STRENGTH.min,
        Math.round(((move.strength ?? 100) * intensity) / 100),
      ),
    );
  return next;
}

/** A camera whose path is `shift` times as long and turns `turn` times as far. */
function scaledCamera<T extends ThemeCamera>(
  camera: T,
  shift: number,
  turn = 1,
): T {
  const pose = ({ x, y, z, tiltX, tiltY }: CameraPose): CameraPose => ({
    x: Math.round(x * shift * 100) / 100,
    y: Math.round(y * shift * 100) / 100,
    z: Math.round(z * shift * 100) / 100,
    tiltX: clamped(tiltX * turn, CAMERA_TILT),
    tiltY: clamped(tiltY * turn, CAMERA_TILT),
  });
  return { ...camera, from: pose(camera.from), to: pose(camera.to) };
}

/** A theme with every duration at `pace` % and every movement at `intensity` %
 * of its own. */
export function tunedTheme(
  theme: MotionTheme,
  pace: number,
  intensity = 100,
): MotionTheme {
  const ms = (value: number) => Math.round((value * pace) / 100);
  const each = <T extends Partial<Record<MotionRole, Move>>>(moves: T): T =>
    Object.fromEntries(
      Object.entries(moves).map(([role, move]) => [
        role,
        strong(timed(move, pace), intensity),
      ]),
    ) as T;
  return {
    ...theme,
    enter: each(theme.enter),
    ...(theme.hold ? { hold: each(theme.hold) } : {}),
    ...(theme.exit ? { exit: each(theme.exit) } : {}),
    ...(theme.distance
      ? {
          distance: Object.fromEntries(
            Object.entries(theme.distance).map(([role, value]) => [
              role,
              clamped((value * intensity) / 100, LAYER_DISTANCE),
            ]),
          ),
        }
      : {}),
    ...(theme.camera
      ? { camera: scaledCamera(theme.camera, intensity / 100, intensity / 100) }
      : {}),
    stagger: ms(theme.stagger),
    transition: {
      ...theme.transition,
      duration: Math.min(MAX_TRANSITION_MS, ms(theme.transition.duration)),
    },
  };
}

const sameMove = (a: PresetInstance | undefined, b: Move | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.kind === b.kind &&
    a.duration === b.duration &&
    a.direction === b.direction &&
    sameEasing(a.easing, b.easing));

/** Motion that an animation theme made and nobody edited since. */
export function isThemeMotion(animation: LayerAnimation): boolean {
  if (animation.mode !== 'preset') return false;
  if (animation.theme) return motionOrigin(animation) !== null;
  // Calqo 1.3 did not write down what its themes made.
  if (animation.exit || animation.paint?.length) return false;
  const pace = animation.pace ?? 100;
  return MOTION_THEMES.some(
    ({ enter, hold }) =>
      Object.values(enter).some((move) =>
        sameMove(animation.enter, timed(move, pace)),
      ) &&
      (!animation.emphasis ||
        (hold?.button !== undefined &&
          sameMove(animation.emphasis, timed(hold.button, pace)))),
  );
}

/** What the user says about one layer before a theme animates it. */
export interface MotionLayerChoice {
  /** `null` goes back to the detected role. */
  role?: LayerRole | null;
  still?: boolean;
}

export interface MotionOptions {
  theme: MotionTheme;
  /** % of the theme's own durations, 100 by default. */
  pace?: number;
  /** % of the theme's own movement, 100 by default. */
  intensity?: number;
  /** Roles to correct and layers to keep still, by layer id. */
  layers?: Readonly<Record<string, MotionLayerChoice>>;
  /** Every board when absent. */
  artboardIds?: readonly string[];
  /** Replace motion somebody set by hand. Kept by default. */
  replaceCustom?: boolean;
}

/** The theme motion that is already there, to start from. */
export function currentMotion(
  project: CalqoProject,
  artboardIds?: readonly string[],
): { id?: string; pace: number; intensity: number } {
  for (const board of boardsIn(project, artboardIds))
    for (const { animation } of flattenLayers(board.layers)) {
      const origin = motionOrigin(animation);
      if (origin) return origin;
      if (animation?.mode === 'preset' && isThemeMotion(animation))
        return { pace: animation.pace ?? 100, intensity: 100 };
    }
  return { pace: 100, intensity: 100 };
}

/** When the last layer of a board has arrived, in ms. */
export const entranceEnd = (board: CalqoArtboard): number =>
  Math.max(
    0,
    ...flattenLayers(board.layers).map(({ animation }) =>
      animation?.mode === 'preset' && animation.enter
        ? animation.enter.delay + animation.enter.duration
        : 0,
    ),
  );

const boardsIn = (project: CalqoProject, ids?: readonly string[]) =>
  project.artboards.filter((board) => !ids || ids.includes(board.id));

/** A group moves as one object, so a still layer inside keeps it in place. */
const isStill = (layer: CalqoLayer): boolean =>
  Boolean(layer.still) ||
  (layer.type === 'group' && layer.children.some(isStill));

const animatable = (layer: CalqoLayer) =>
  layer.visible && !layer.locked && !isStill(layer);

/** Unlocked layers whose motion was set by hand, and boards whose camera was. */
export function handMadeMotion(
  project: CalqoProject,
  artboardIds?: readonly string[],
): string[] {
  const out: string[] = [];
  const visit = (layers: readonly CalqoLayer[]) => {
    for (const layer of layers) {
      if (layer.locked) continue;
      if (layer.animation && !layer.still && !isThemeMotion(layer.animation))
        out.push(layer.id);
      if (layer.type === 'group') visit(layer.children);
    }
  };
  for (const board of boardsIn(project, artboardIds)) {
    if (board.camera && !cameraOrigin(board.camera)) out.push(board.id);
    visit(board.layers);
  }
  return out;
}

const ORDER: MotionRole[] = [
  'shape',
  'photo',
  'headline',
  'supporting',
  'button',
  'logo',
];

/** Time needed to read every text on a board, in the slowest locale. */
export function readingTime(
  board: CalqoArtboard,
  locales: readonly string[],
): number {
  let total = 0;
  const visit = (layers: readonly CalqoLayer[]) => {
    for (const layer of layers) {
      if (!layer.visible) continue;
      if (layer.type === 'group') visit(layer.children);
      if (layer.type === 'text' || layer.type === 'list')
        total += Math.max(
          ...locales.map((locale) => readingMs(textOf(layer, locale))),
        );
    }
  };
  visit(board.layers);
  return total;
}

function stripThemeMotion(layers: Draft<CalqoLayer>[], all: boolean) {
  for (const layer of layers) {
    if (layer.locked) continue;
    if (
      layer.animation &&
      ((all && !layer.still) ||
        isThemeMotion(layer.animation as LayerAnimation))
    )
      delete layer.animation;
    if (layer.type === 'group')
      stripThemeMotion(layer.children as Draft<CalqoLayer>[], all);
  }
}

const hasMotion = (layer: CalqoLayer): boolean =>
  Boolean(layer.animation) ||
  (layer.type === 'group' && layer.children.some(hasMotion));

export interface MotionUnit {
  layer: CalqoLayer;
  role: MotionRole;
}

/** The objects of a board that can move, in stacking order. A group moves as
 * one, by the most important role inside it. */
export function motionUnits(board: CalqoArtboard): MotionUnit[] {
  const roles = detectRoles(board);
  const roleOf = (layer: CalqoLayer): MotionRole | null => {
    const own = roles.get(layer.id);
    if (own === 'background') return null;
    if (own) return own;
    if (layer.type === 'group') {
      const inside = flattenLayers(layer.children).map((child) =>
        roles.get(child.id),
      );
      for (const role of [
        'headline',
        'photo',
        'button',
        'supporting',
        'logo',
      ] as const)
        if (inside.includes(role)) return role;
    }
    return 'shape';
  };
  const covers = (layer: CalqoLayer) =>
    layer.w * layer.h > board.width * board.height * 0.9;
  return board.layers.flatMap((layer) => {
    const role = roleOf(layer);
    if (!role || (role === 'shape' && covers(layer))) return [];
    return [{ layer, role }];
  });
}

const isText = (layer: CalqoLayer) =>
  layer.type === 'text' || layer.type === 'list';
const isReveal = (move: Move) =>
  (TEXT_PRESET_KINDS as readonly string[]).includes(move.kind);

/** The entrance of one layer. Only text can arrive piece by piece, and then a
 * long text takes longer, in the longest language. */
function entranceOf(
  theme: MotionTheme,
  { layer, role }: MotionUnit,
  locales: readonly string[],
  sceneDuration: number,
): Move {
  if (layer.type === 'chart')
    return { kind: 'grow', ...growthFor(layer, sceneDuration) };
  const move = theme.enter[role];
  if (!isReveal(move)) return move;
  if (!isText(layer)) {
    const { photo, shape } = theme.enter;
    return [photo, shape].find((other) => !isReveal(other)) ?? fade(500);
  }
  if (move.split === 'line') return move;
  const typed = move.kind !== 'word-rise';
  const pieces = Math.max(
    ...locales.map((locale) => {
      const text = textOf(layer, locale);
      return typed ? text.length / 24 : text.split(/\s+/).length / 6;
    }),
  );
  return {
    ...move,
    duration: Math.round(
      Math.min(
        MAX_REVEAL_MS,
        move.duration * Math.min(2.5, Math.max(0.6, pieces)),
      ),
    ),
  };
}

const MAX_REVEAL_MS = 8_000;
/** Share of a flicker loop in which text can be read. */
const FLICKER_READABLE = 0.8;

const clamped = (
  value: number,
  { min, max }: { min: number; max: number },
): number => Math.min(max, Math.max(min, value));

/** Animate a project draft. Use it as an `editProject` recipe. */
export function applyMotionToDraft(
  draft: Draft<CalqoProject>,
  {
    theme: original,
    pace: askedPace = 100,
    intensity: askedIntensity = 100,
    layers: choices = {},
    artboardIds,
    replaceCustom = false,
  }: MotionOptions,
): void {
  const pace = clamped(askedPace, MOTION_PACE);
  const intensity = clamped(askedIntensity, MOTION_INTENSITY);
  const theme = tunedTheme(original, pace, intensity);
  const order = theme.order ?? ORDER;
  const boards = boardsIn(draft as CalqoProject, artboardIds);
  const wanted = new Map<string, { least: number; best: number }>();
  for (const board of boards) {
    for (const layer of flattenLayers(board.layers as CalqoLayer[])) {
      const choice = choices[layer.id];
      if (choice?.role) layer.role = choice.role;
      else if (choice?.role === null) delete layer.role;
      if (choice?.still) layer.still = true;
      else if (choice?.still === false) delete layer.still;
    }
    stripThemeMotion(board.layers as Draft<CalqoLayer>[], replaceCustom);
    if (board.camera && (replaceCustom || cameraOrigin(board.camera)))
      delete board.camera;
    const plain = JSON.parse(JSON.stringify(board)) as CalqoArtboard;
    const scale = Math.min(board.width, board.height) / 1080;
    const units = motionUnits(plain).filter(
      ({ layer }) => animatable(layer) && !hasMotion(layer),
    );
    units.sort(
      (a, b) =>
        order.indexOf(a.role) - order.indexOf(b.role) ||
        a.layer.y - b.layer.y ||
        a.layer.x - b.layer.x,
    );
    // Shapes arrive together, and so do a button and its label or a word
    // and the offset copy behind it.
    let delay = 0;
    const depthOf = (role: MotionRole | 'background') =>
      clamped(
        Math.round((theme.distance?.[role] ?? 0) * scale),
        LAYER_DISTANCE,
      );
    let last: (typeof units)[number] | undefined;
    let end = 0;
    let leaving = 0;
    let flickers = false;
    const budget = Math.min(
      theme.stagger,
      (15 * pace) / Math.max(1, units.length),
    );
    for (const unit of units) {
      const together =
        last &&
        last.role === unit.role &&
        (unit.role === 'shape' ||
          (Math.abs(
            last.layer.y + last.layer.h / 2 - unit.layer.y - unit.layer.h / 2,
          ) <
            24 * scale &&
            Math.abs(
              last.layer.x + last.layer.w / 2 - unit.layer.x - unit.layer.w / 2,
            ) <
              24 * scale));
      if (last && !together) delay += budget;
      last = unit;
      const sized = ({ distance, ...move }: Move, delay: number) => ({
        ...move,
        ...(distance
          ? { distance: Math.max(1, Math.round(distance * scale)) }
          : {}),
        delay,
      });
      const enter = sized(
        entranceOf(
          theme,
          unit,
          draft.contentLocales,
          board.timing?.duration ?? DEFAULT_SCENE_DURATION_MS,
        ),
        Math.round(delay),
      );
      end = Math.max(end, enter.delay + enter.duration);
      const target = board.layers.find((layer) => layer.id === unit.layer.id);
      if (!target) continue;
      const hold = theme.hold?.[unit.role];
      const distance = depthOf(unit.role);
      const exit = theme.exit?.[unit.role];
      if (hold?.kind === 'flicker' && isText(unit.layer)) flickers = true;
      leaving = Math.max(leaving, exit?.duration ?? 0);
      target.animation = stampMotion(
        {
          mode: 'preset',
          enter,
          ...(hold ? { emphasis: sized(hold, 0) } : {}),
          ...(exit ? { exit: sized(exit, 0) } : {}),
          ...(distance ? { distance } : {}),
        },
        { id: theme.id, pace, intensity },
      );
    }
    if (theme.camera && !board.camera)
      board.camera = stampCamera(scaledCamera(theme.camera, scale), {
        id: theme.id,
        pace,
        intensity,
      });
    const far = depthOf('background');
    if (far) {
      const moving = new Set(motionUnits(plain).map(({ layer }) => layer.id));
      for (const layer of board.layers)
        if (
          !moving.has(layer.id) &&
          animatable(layer as CalqoLayer) &&
          !hasMotion(layer as CalqoLayer)
        )
          layer.animation = stampMotion(
            { mode: 'preset', distance: far },
            { id: theme.id, pace, intensity },
          );
    }
    const reading = readingTime(plain, draft.contentLocales);
    const longest = Math.max(
      0,
      ...flattenLayers(plain.layers).map((layer) =>
        layer.type === 'text' || layer.type === 'list'
          ? Math.max(
              ...draft.contentLocales.map((l) => readingMs(textOf(layer, l))),
            )
          : 0,
      ),
    );
    const now = board.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
    const up = (ms: number) => Math.ceil(ms / 100) * 100;
    // Motion set by hand has its own windows, which need the current length.
    const least = Math.max(
      up(end + longest / (flickers ? FLICKER_READABLE : 1) + leaving + 100),
      hasMotionIn(plain) ? now : 0,
    );
    wanted.set(board.id, {
      least,
      best: Math.max(now, least, up(reading + leaving + 100)),
    });
  }

  // Scenes: keep a sequence that exists, or make one of matching boards.
  const existing = draft.clipSettings?.scenes;
  const wholeProject = boards.length === draft.artboards.length;
  const [first] = boards;
  if (
    !existing?.length &&
    wholeProject &&
    boards.length > 1 &&
    boards.every((b) => b.width === first.width && b.height === first.height)
  ) {
    draft.clipSettings = {
      fps: draft.clipSettings?.fps ?? 30,
      scenes: boards.map((board) => ({ artboardId: board.id })),
    } as Draft<CalqoProject>['clipSettings'];
  }
  const scenes = draft.clipSettings?.scenes ?? [];
  scenes.forEach((scene, i) => {
    if (!i || !wanted.has(scene.artboardId)) return;
    scene.transition = theme.transition.kind;
    scene.transitionDurationMs = theme.transition.duration;
  });

  // Give each scene its reading time, as far as one clip allows.
  const inClip = new Set(scenes.map((scene) => scene.artboardId));
  const fixed =
    scenes.reduce(
      (sum, scene, i) => sum + (i ? sceneTransitionDurationMs(scene) : 0),
      0,
    ) +
    draft.artboards.reduce(
      (sum, board) =>
        inClip.has(board.id) && !wanted.has(board.id)
          ? sum + (board.timing?.duration ?? DEFAULT_SCENE_DURATION_MS)
          : sum,
      0,
    );
  const clipped = [...wanted].filter(([id]) => inClip.has(id));
  const least = clipped.reduce((sum, [, time]) => sum + time.least, 0);
  const best = clipped.reduce((sum, [, time]) => sum + time.best, 0);
  const room = MAX_CLIP_DURATION_MS - fixed;
  const share =
    best <= room ? 1 : Math.max(0, (room - least) / Math.max(1, best - least));
  if (least > room && scenes.length) {
    // Even the shortest version is over a minute, so it stays separate scenes.
    if (existing?.length)
      scenes.forEach((scene, i) => i && (scene.transition = 'cut'));
    if (draft.clipSettings) delete draft.clipSettings.scenes;
  }
  for (const board of boards) {
    const time = wanted.get(board.id)!;
    const part = inClip.has(board.id) ? share : 1;
    board.timing = {
      duration: Math.min(
        60_000,
        Math.floor((time.least + (time.best - time.least) * part) / 100) * 100,
      ),
    };
    // A slow loop still has to fit the scene.
    const scene = board.timing.duration;
    for (const layer of board.layers) {
      const own = layer.animation as LayerAnimation | undefined;
      const origin = motionOrigin(own);
      if (!origin || own?.mode !== 'preset' || !own.emphasis) continue;
      if (own.emphasis.duration <= scene) continue;
      layer.animation = stampMotion(
        { ...own, emphasis: { ...own.emphasis, duration: scene } },
        origin,
      );
    }
  }
}

const hasMotionIn = (board: CalqoArtboard) => board.layers.some(hasMotion);

export function withMotion(
  project: CalqoProject,
  options: MotionOptions,
): CalqoProject {
  return produce(project, (draft) => applyMotionToDraft(draft, options));
}

/** Longest single move a saved theme can hold. */
const MAX_THEME_MOVE_MS = 5_000;
const moveSchema = (kinds: readonly PresetKind[]) =>
  presetInstanceSchema
    .omit({ delay: true })
    .extend({ duration: z.number().min(1).max(MAX_THEME_MOVE_MS) })
    .refine(({ kind }) => kinds.includes(kind));

const roleShape = <T extends z.ZodType>(schema: T) =>
  Object.fromEntries(MOTION_ROLES.map((role) => [role, schema])) as Record<
    MotionRole,
    T
  >;

const distanceSchema = z
  .number()
  .min(LAYER_DISTANCE.min)
  .max(LAYER_DISTANCE.max);

/** A saved animation theme, checked when it is read back or shared. */
export const motionThemeSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(80),
  enter: z.object(roleShape(moveSchema(ENTER_PRESET_KINDS))),
  hold: z
    .object(roleShape(moveSchema(EMPHASIS_PRESET_KINDS)))
    .partial()
    .optional(),
  exit: z
    .object(roleShape(moveSchema(ENTER_EXIT_PRESET_KINDS)))
    .partial()
    .optional(),
  order: z.array(z.enum(MOTION_ROLES)).length(MOTION_ROLES.length).optional(),
  stagger: z.number().min(0).max(2_000),
  transition: z.object({
    kind: z.enum(SCENE_TRANSITION_KINDS),
    duration: z.number().min(0).max(MAX_TRANSITION_MS),
  }),
  distance: z
    .object({
      ...roleShape(distanceSchema),
      background: distanceSchema,
    })
    .partial()
    .optional(),
  camera: cameraSchema.omit({ theme: true }).optional(),
});
export type SavedMotionTheme = z.infer<typeof motionThemeSchema>;

/** A theme made from how a design moves: the first layer of each role gives the
 * role its motion. Null when nothing arrives with a preset. */
export function themeFromDesign(
  project: CalqoProject,
  artboard: CalqoArtboard,
  { id, name }: { id: string; name: string },
): { theme: SavedMotionTheme; skipped: number } | null {
  const enter: Partial<Record<MotionRole, Move>> = {};
  const hold: Partial<Record<MotionRole, Move>> = {};
  const exit: Partial<Record<MotionRole, Move>> = {};
  const distance: Partial<Record<MotionRole | 'background', number>> = {};
  const firsts = new Map<MotionRole, number>();
  const gaps: number[] = [];
  let skipped = 0;
  const boards = [
    artboard,
    ...project.artboards.filter((board) => board.id !== artboard.id),
  ];
  for (const board of boards) {
    const scale = Math.min(board.width, board.height) / 1080;
    const move = ({ delay: _delay, ...own }: PresetInstance): Move => ({
      ...own,
      duration: Math.min(MAX_THEME_MOVE_MS, own.duration),
      ...(own.distance
        ? {
            distance: Math.min(
              ANIM_CAPS.distance,
              Math.max(1, Math.round(own.distance / scale)),
            ),
          }
        : {}),
    });
    const starts: number[] = [];
    for (const { layer, role } of motionUnits(board)) {
      const animation = layer.animation;
      if (!animation) continue;
      if (animation.mode === 'custom' || animation.paint?.length) skipped++;
      if (animation.mode === 'custom') continue;
      if (animation.distance)
        distance[role] ??= clamped(
          Math.round(animation.distance / scale),
          LAYER_DISTANCE,
        );
      if (animation.enter) {
        starts.push(animation.enter.delay);
        if (board === artboard)
          firsts.set(
            role,
            Math.min(firsts.get(role) ?? Infinity, animation.enter.delay),
          );
        enter[role] ??= move(animation.enter);
      }
      if (animation.emphasis) hold[role] ??= move(animation.emphasis);
      if (animation.exit) exit[role] ??= move(animation.exit);
    }
    starts.sort((a, b) => a - b);
    starts.forEach((start, i) => {
      if (i && start > starts[i - 1]) gaps.push(start - starts[i - 1]);
    });
  }
  const [any] = Object.values(enter);
  if (!any) return null;
  gaps.sort((a, b) => a - b);
  const scene = project.clipSettings?.scenes?.find((item, i) => i > 0 && item);
  const settled = MOTION_ROLES.map((role): [MotionRole, Move] => {
    const like =
      role === 'supporting' || role === 'headline'
        ? (enter.supporting ?? enter.headline)
        : undefined;
    return [role, enter[role] ?? like ?? fade(Math.min(800, any.duration))];
  });
  const filmed = boards.find((board) => board.camera);
  const camera = filmed?.camera
    ? scaledCamera(
        filmed.camera,
        1080 / Math.min(filmed.width, filmed.height),
      )
    : undefined;
  const theme = motionThemeSchema.parse({
    id,
    name,
    enter: Object.fromEntries(settled),
    ...(Object.keys(hold).length ? { hold } : {}),
    ...(Object.keys(exit).length ? { exit } : {}),
    ...(Object.keys(distance).length ? { distance } : {}),
    ...(camera ? { camera } : {}),
    order: [...ORDER].sort(
      (a, b) => (firsts.get(a) ?? Infinity) - (firsts.get(b) ?? Infinity) || 0,
    ),
    stagger: Math.min(2_000, Math.round(gaps[gaps.length >> 1] ?? 0)),
    transition: {
      kind: scene?.transition ?? 'fade',
      duration: scene ? sceneTransitionDurationMs(scene) : 500,
    },
  });
  return { theme, skipped };
}
