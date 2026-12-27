import { produce, type Draft } from 'immer';
import {
  DEFAULT_SCENE_DURATION_MS,
  MAX_TRANSITION_MS,
  MOTION_PACE,
  sceneTransitionDurationMs,
  type CalqoArtboard,
  type CalqoLayer,
  type CalqoProject,
  type LayerAnimation,
  type PresetInstance,
  type SceneTransitionKind,
} from '@/lib/schema';
import { MAX_CLIP_DURATION_MS } from '@/lib/schema/schema';
import { readingMs, textOf } from '@/editor/preflight/preflight';
import { flattenLayers } from '@/editor/utils/layers';
import { sameEasing } from '@/editor/animation/easing';
import type { MOTION_THEME_IDS } from './catalog';
import { detectRoles } from './roles';

/** Animation themes (1.3): one set of presets, stagger and transition, given
 * to layers by role. Everything uses the presets of Animate mode, so each
 * layer stays editable there afterwards. */

type Move = Omit<PresetInstance, 'delay'>;
type MotionRole =
  'headline' | 'supporting' | 'photo' | 'logo' | 'button' | 'shape';

export interface MotionTheme {
  id: (typeof MOTION_THEME_IDS)[number];
  enter: Record<MotionRole, Move>;
  /** A loop for buttons while the scene holds. */
  button?: Move;
  /** ms between one layer and the next. */
  stagger: number;
  transition: { kind: SceneTransitionKind; duration: number };
}

const fade = (duration: number): Move => ({
  kind: 'fade',
  duration,
  easing: 'ease-out',
});

/** Distances are for a board whose short side is 1080 px. */
export const MOTION_THEMES: MotionTheme[] = [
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
    button: { kind: 'pulse', duration: 1100, easing: 'ease-in-out' },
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
    button: { kind: 'float', duration: 2600, easing: 'ease-in-out' },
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
    button: { kind: 'wiggle', duration: 900, easing: 'ease-in-out' },
    stagger: 100,
    transition: { kind: 'slide', duration: 400 },
  },
];

export const motionTheme = (id: string) =>
  MOTION_THEMES.find((theme) => theme.id === id);

const timed = <T extends Move | undefined>(move: T, pace: number): T =>
  move && { ...move, duration: Math.round((move.duration * pace) / 100) };

/** A theme with every duration at `pace` % of its own. */
export function pacedTheme(theme: MotionTheme, pace: number): MotionTheme {
  if (pace === 100) return theme;
  const ms = (value: number) => Math.round((value * pace) / 100);
  return {
    ...theme,
    enter: Object.fromEntries(
      Object.entries(theme.enter).map(([role, move]) => [
        role,
        timed(move, pace),
      ]),
    ) as MotionTheme['enter'],
    button: timed(theme.button, pace),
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
  const pace = animation.pace ?? 100;
  return (
    !animation.exit &&
    MOTION_THEMES.some(
      (theme) =>
        Object.values(theme.enter).some((move) =>
          sameMove(animation.enter, timed(move, pace)),
        ) &&
        (!animation.emphasis ||
          sameMove(animation.emphasis, timed(theme.button, pace))),
    )
  );
}

export interface MotionOptions {
  theme: MotionTheme;
  /** % of the theme's own durations, 100 by default. */
  pace?: number;
  /** Every board when absent. */
  artboardIds?: readonly string[];
  /** Replace motion somebody set by hand. Kept by default. */
  replaceCustom?: boolean;
}

/** The pace of theme motion that is already there, to start from. */
export function currentPace(
  project: CalqoProject,
  artboardIds?: readonly string[],
): number {
  for (const board of boardsIn(project, artboardIds))
    for (const { animation } of flattenLayers(board.layers))
      if (animation?.mode === 'preset' && isThemeMotion(animation))
        return animation.pace ?? 100;
  return 100;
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

const animatable = (layer: CalqoLayer) => layer.visible && !layer.locked;

/** Unlocked layers whose motion was set by hand. */
export function handMadeMotion(
  project: CalqoProject,
  artboardIds?: readonly string[],
): string[] {
  const out: string[] = [];
  const visit = (layers: readonly CalqoLayer[]) => {
    for (const layer of layers) {
      if (layer.locked) continue;
      if (layer.animation && !isThemeMotion(layer.animation))
        out.push(layer.id);
      if (layer.type === 'group') visit(layer.children);
    }
  };
  for (const board of boardsIn(project, artboardIds)) visit(board.layers);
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
      (all || isThemeMotion(layer.animation as LayerAnimation))
    )
      delete layer.animation;
    if (layer.type === 'group')
      stripThemeMotion(layer.children as Draft<CalqoLayer>[], all);
  }
}

const hasMotion = (layer: CalqoLayer): boolean =>
  Boolean(layer.animation) ||
  (layer.type === 'group' && layer.children.some(hasMotion));

/** Animate a project draft. Use it as an `editProject` recipe. */
export function applyMotionToDraft(
  draft: Draft<CalqoProject>,
  {
    theme: original,
    pace: asked = 100,
    artboardIds,
    replaceCustom = false,
  }: MotionOptions,
): void {
  const pace = Math.min(MOTION_PACE.max, Math.max(MOTION_PACE.min, asked));
  const theme = pacedTheme(original, pace);
  const boards = boardsIn(draft as CalqoProject, artboardIds);
  const wanted = new Map<string, { least: number; best: number }>();
  for (const board of boards) {
    stripThemeMotion(board.layers as Draft<CalqoLayer>[], replaceCustom);
    const plain = JSON.parse(JSON.stringify(board)) as CalqoArtboard;
    const roles = detectRoles(plain);
    const scale = Math.min(board.width, board.height) / 1080;
    // A group moves as one object, by the most important role inside it.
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
    const units = plain.layers.flatMap((layer) => {
      const role = roleOf(layer);
      if (!role || !animatable(layer) || hasMotion(layer)) return [];
      if (role === 'shape' && covers(layer)) return [];
      return [{ layer, role }];
    });
    units.sort(
      (a, b) =>
        ORDER.indexOf(a.role) - ORDER.indexOf(b.role) ||
        a.layer.y - b.layer.y ||
        a.layer.x - b.layer.x,
    );
    // Shapes arrive together, and so do a button and its label or a word
    // and the offset copy behind it.
    let delay = 0;
    let last: (typeof units)[number] | undefined;
    let end = 0;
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
      const { distance, ...move } = theme.enter[unit.role];
      const enter: PresetInstance = {
        ...move,
        ...(distance
          ? { distance: Math.max(1, Math.round(distance * scale)) }
          : {}),
        delay: Math.round(delay),
      };
      end = Math.max(end, enter.delay + enter.duration);
      const target = board.layers.find((layer) => layer.id === unit.layer.id);
      if (!target) continue;
      target.animation = {
        mode: 'preset',
        enter,
        ...(pace === 100 ? {} : { pace }),
        ...(unit.role === 'button' && theme.button
          ? { emphasis: { ...theme.button, delay: 0 } }
          : {}),
      };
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
      up(end + longest + 100),
      hasMotionIn(plain) ? now : 0,
    );
    wanted.set(board.id, {
      least,
      best: Math.max(now, least, up(reading + 100)),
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
  }
}

const hasMotionIn = (board: CalqoArtboard) => board.layers.some(hasMotion);

export function withMotion(
  project: CalqoProject,
  options: MotionOptions,
): CalqoProject {
  return produce(project, (draft) => applyMotionToDraft(draft, options));
}
