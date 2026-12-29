import {
  COLLECTION_LIMITS,
  TEXT_RUN_LIMIT,
  DOCUMENT_LIMITS,
  RETOUCH_LIMITS,
  rasterBudgetError,
} from './budgets';
import { BRUSH_STYLE_IDS } from './brushes';
import { z } from 'zod';

/** The project document is the single contract shared by the editor, Dexie
 * persistence, `.calqo` import/export, and AI template/translation output. It is
 * versioned so future shapes can migrate forward. */
export const CURRENT_SCHEMA_VERSION = 4 as const;

/** A BCP-47-ish content locale code, e.g. "fr", "tr", "en". */
export const localeCodeSchema = z.string().min(2).max(10);

const hexish = z.string(); // colors are kept as freeform CSS color strings

const shadowSchema = z.object({
  color: hexish,
  blur: z.number().nonnegative(),
  offsetX: z.number(),
  offsetY: z.number(),
  opacity: z.number().min(0).max(1).default(1),
});

/** Named stroke "looks" the renderer expands into one or more passes. `plain` /
 * `dashed` / `dotted` are single-node; `double` / `offset` / `outline` /
 * `marker` add sibling passes; `neon` / `glow` add a coloured shadow. The
 * roughened looks (`hand-drawn` / `rough` / `scribble` / `sketch` / `inner`)
 * are single-node approximations via dash arrays, caps/joins, and an offset
 * stroke-shadow — raster is faithful, SVG is approximated. */
export const strokeLookSchema = z.enum([
  'plain',
  'dashed',
  'dotted',
  'neon',
  'glow',
  'double',
  'offset',
  'outline',
  'marker',
  'hand-drawn',
  'rough',
  'scribble',
  'sketch',
  'inner',
]);

/** Stroke supports either an explicit dash array or a named style (`dashed` /
 * `dotted`) the renderer expands from the width, plus an optional line cap, a
 * line join, custom dash/gap lengths, and an expressive `look` (Phase R). */
export const strokeSchema = z.object({
  color: hexish,
  width: z.number().nonnegative(),
  dash: z.array(z.number()).optional(),
  style: z.enum(['solid', 'dashed', 'dotted']).optional(),
  cap: z.enum(['butt', 'round', 'square']).optional(),
  /** Corner treatment where the renderer/export supports it. */
  join: z.enum(['miter', 'round', 'bevel']).optional(),
  /** Custom dashed-line tuning: explicit dash length and gap, in px. */
  dashLen: z.number().nonnegative().optional(),
  gap: z.number().nonnegative().optional(),
  /** Expressive stroke look applied on top of colour/width. */
  look: strokeLookSchema.optional(),
  /** Accent colour for `double` / `offset` / `outline` / glow looks. */
  altColor: hexish.optional(),
  /** Strength 0–1 for `neon` / `glow` looks. */
  intensity: z.number().min(0).max(1).optional(),
});

const gradientStopSchema = z.object({
  offset: z.number().min(0).max(1),
  color: hexish,
});

/** A repeating pattern fill (dots / hatch / grid …) rendered from a generated
 * tile so shapes can carry texture, not just flat colour. */
const patternFillSchema = z.object({
  type: z.literal('pattern'),
  pattern: z.enum(['dots', 'grid', 'hatch', 'cross-hatch', 'checker']),
  color: hexish,
  background: hexish.default('#FFFFFF'),
  scale: z.number().positive().default(1),
  angle: z.number().default(0),
});

export const fillSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('solid'), color: hexish }),
  z.object({
    type: z.literal('linear'),
    angle: z.number().default(0),
    stops: z.array(gradientStopSchema).min(2),
  }),
  z.object({
    type: z.literal('radial'),
    stops: z.array(gradientStopSchema).min(2),
  }),
  patternFillSchema,
  z.object({
    type: z.literal('image'),
    assetId: z.string(),
    fit: z.enum(['cover', 'contain', 'stretch']).default('cover'),
  }),
]);

export const backgroundFillSchema = z.union([
  z.object({ type: z.literal('solid'), color: hexish }),
  z.object({
    type: z.literal('linear'),
    angle: z.number().default(0),
    stops: z.array(gradientStopSchema).min(2),
  }),
  z.object({
    type: z.literal('radial'),
    stops: z.array(gradientStopSchema).min(2),
  }),
  z.object({
    type: z.literal('image'),
    assetId: z.string(),
    fit: z.enum(['cover', 'contain', 'stretch']).default('cover'),
  }),
]);

export const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const;
export const blendModeSchema = z.enum(BLEND_MODES);
export type BlendMode = z.infer<typeof blendModeSchema>;

const effectColor = z.string().regex(/^#[0-9a-f]{6}$/i);
const strengthSchema = z.number().min(0).max(1);
const tinted = { color: effectColor, opacity: strengthSchema };
const softEdge = { ...tinted, blur: z.number().min(0).max(100) };
const offset = z.number().min(-200).max(200);
export const stackEffectSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('dropShadow'),
    ...softEdge,
    offsetX: offset,
    offsetY: offset,
  }),
  z.object({
    type: z.literal('innerShadow'),
    ...softEdge,
    offsetX: offset,
    offsetY: offset,
  }),
  z.object({ type: z.literal('outerGlow'), ...softEdge }),
  z.object({ type: z.literal('innerGlow'), ...softEdge }),
  z.object({ type: z.literal('colorOverlay'), ...tinted }),
  z.object({
    type: z.literal('gradientOverlay'),
    ...tinted,
    endColor: effectColor,
    angle: z.number().min(0).max(360),
  }),
  z.object({ type: z.literal('duotone'), ...tinted, endColor: effectColor }),
]);
export type StackEffect = z.infer<typeof stackEffectSchema>;
export const layerEffectsSchema = z.object({
  stack: z.array(stackEffectSchema).max(16).optional(),
  shadow: shadowSchema.optional(),
  blur: z.number().nonnegative().optional(),
});

/** Non-destructive "sticker" outline: a coloured halo drawn behind the layer
 * (white-sticker / thumbnail-text treatment). Works on any layer type. */
export const stickerOutlineSchema = z.object({
  color: hexish.default('#FFFFFF'),
  width: z.number().nonnegative().default(12),
  shadow: shadowSchema.optional(),
});

// ---------------------------------------------------------------------------
// Animation (schema v2, "Animate" mode — docs/calqo-animation-extension-plan.md)
//
// All animation fields are OPTIONAL: a static project stays a valid static
// project. Presets are the persisted document; compiled keyframe tracks are a
// runtime-only derivative (never persisted). Custom tracks persist because
// there is nothing to compile them from. Numbers are finite (Zod rejects
// Infinity and NaN) with property-specific ranges — no open numeric fields,
// matching the rest of the schema's discipline.
// ---------------------------------------------------------------------------

/** Normative timing bounds. A scene (artboard) holds between 250 ms and 60 s. */
export const MIN_SCENE_DURATION_MS = 250 as const;
export const MAX_SCENE_DURATION_MS = 60_000 as const;
/** Scene duration assumed for validation when an animated artboard omits an
 * explicit `timing` block. Kept small so stray long windows are still caught. */
export const DEFAULT_SCENE_DURATION_MS = 5_000 as const;

/** Per-property numeric caps (decision §18.2). Reused by the preset catalog so
 * generated tracks stay inside the validated ranges. */
export const ANIM_CAPS = {
  /** Additive pixel offset (dx/dy) magnitude. */
  offset: 10_000,
  /** Slide/rise travel distance in px. */
  distance: 4_000,
  /** Multiplicative scale factor (must stay > 0). */
  scale: 10,
  /** Additive rotation in degrees. */
  rotation: 3_600,
  /** Blur radius in px. */
  blur: 200,
  /** Per-child stagger in ms. */
  stagger: 10_000,
  /** Turns in space, in degrees. */
  tilt: 3_600,
  /** Movement towards the viewer and away, in px. */
  depth: 10_000,
} as const;

/** Animatable wrapper properties. Transform props compose over document
 * geometry (§4.2); `wipe-progress`/`blur` are dedicated reveal props and
 * `shine` is a band of light on its way across the layer. `tiltX`, `tiltY` and
 * `depth` leave the flat board: turns around the horizontal and the vertical
 * axis, and px towards the viewer. */
export const animPropSchema = z.enum([
  'dx',
  'dy',
  'scaleX',
  'scaleY',
  'rotation',
  'opacity',
  'wipe-progress',
  'blur',
  'shine',
  'tiltX',
  'tiltY',
  'depth',
]);
export type AnimProp = z.infer<typeof animPropSchema>;

export const easingNameSchema = z.enum([
  'linear',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'overshoot',
  'bounce',
]);
export type EasingName = z.infer<typeof easingNameSchema>;

/** How far the handles of a custom curve can leave the 0–1 range, so that a
 * move can pull back first or go past its target. */
export const BEZIER_Y_RANGE = { min: -1, max: 2 } as const;
/** Above this a spring no longer settles within its own duration. */
export const MAX_SPRING_BOUNCE = 0.8;

const bezierX = z.number().min(0).max(1);
const bezierY = z.number().min(BEZIER_Y_RANGE.min).max(BEZIER_Y_RANGE.max);

/** The two handles of a CSS-style `cubic-bezier()` (schema v4). */
export const bezierEasingSchema = z.object({
  type: z.literal('bezier'),
  x1: bezierX,
  y1: bezierY,
  x2: bezierX,
  y2: bezierY,
});
export type BezierEasing = z.infer<typeof bezierEasingSchema>;

/** A spring that settles exactly at the end of its keyframe or preset. Zero
 * bounce never passes the target; more bounce oscillates more (schema v4). */
export const springEasingSchema = z.object({
  type: z.literal('spring'),
  bounce: z.number().min(0).max(MAX_SPRING_BOUNCE),
});
export type SpringEasing = z.infer<typeof springEasingSchema>;

export const EASING_STEPS = { min: 2, max: 24 } as const;
/** Moves in jumps, like an animation drawn on few frames (schema v4). */
export const stepsEasingSchema = z.object({
  type: z.literal('steps'),
  count: z.number().int().min(EASING_STEPS.min).max(EASING_STEPS.max),
});
export type StepsEasing = z.infer<typeof stepsEasingSchema>;

export const easingSchema = z.union([
  easingNameSchema,
  z.discriminatedUnion('type', [
    bezierEasingSchema,
    springEasingSchema,
    stepsEasingSchema,
  ]),
]);
export type Easing = z.infer<typeof easingSchema>;

/** Inclusive `[min, max]` value range accepted for each animatable property.
 * `scaleX/scaleY` exclude 0 (a collapsed layer is a bug, not a keyframe). */
const ANIM_PROP_RANGE: Record<AnimProp, { min: number; max: number }> = {
  dx: { min: -ANIM_CAPS.offset, max: ANIM_CAPS.offset },
  dy: { min: -ANIM_CAPS.offset, max: ANIM_CAPS.offset },
  scaleX: { min: 0, max: ANIM_CAPS.scale },
  scaleY: { min: 0, max: ANIM_CAPS.scale },
  rotation: { min: -ANIM_CAPS.rotation, max: ANIM_CAPS.rotation },
  opacity: { min: 0, max: 1 },
  'wipe-progress': { min: 0, max: 1 },
  blur: { min: 0, max: ANIM_CAPS.blur },
  shine: { min: 0, max: 1 },
  tiltX: { min: -ANIM_CAPS.tilt, max: ANIM_CAPS.tilt },
  tiltY: { min: -ANIM_CAPS.tilt, max: ANIM_CAPS.tilt },
  depth: { min: -ANIM_CAPS.depth, max: ANIM_CAPS.depth },
};

export const keyframeSchema = z.object({
  /** 0–1, normalized to the owning window. */
  t: z.number().min(0).max(1),
  /** Finite; range validated per-prop at the track level. */
  value: z.number(),
  /** Easing *into* this keyframe. */
  easing: easingSchema.optional(),
});
export type Keyframe = z.infer<typeof keyframeSchema>;

/** One property track: ≥2 keyframes, strictly-increasing unique `t`, each value
 * within the property's range. */
export const trackSchema = z
  .object({
    prop: animPropSchema,
    keyframes: z.array(keyframeSchema).min(2),
  })
  .superRefine((track, ctx) => {
    const { min, max } = ANIM_PROP_RANGE[track.prop];
    const scaleProp = track.prop === 'scaleX' || track.prop === 'scaleY';
    for (let i = 0; i < track.keyframes.length; i++) {
      const kf = track.keyframes[i];
      if (i > 0 && kf.t <= track.keyframes[i - 1].t) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `keyframe times must strictly increase (index ${i})`,
          path: ['keyframes', i, 't'],
        });
      }
      const belowMin = scaleProp ? kf.value <= min : kf.value < min;
      if (belowMin || kf.value > max) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `value ${kf.value} out of range for ${track.prop} (${scaleProp ? '(' : '['}${min}, ${max}])`,
          path: ['keyframes', i, 'value'],
        });
      }
    }
  });
export type Track = z.infer<typeof trackSchema>;

/** A custom animation window placed on the scene timeline. Tracks within a
 * window carry unique props (no two tracks drive the same property). */
export const trackWindowSchema = z
  .object({
    /** ms from scene start. */
    start: z.number().min(0).max(MAX_SCENE_DURATION_MS),
    /** ms, > 0; the window must fit inside the scene (checked at artboard level). */
    duration: z.number().positive().max(MAX_SCENE_DURATION_MS),
    tracks: z.array(trackSchema).min(1),
  })
  .superRefine((window, ctx) => {
    const seen = new Set<AnimProp>();
    for (let i = 0; i < window.tracks.length; i++) {
      const prop = window.tracks[i].prop;
      if (seen.has(prop)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate prop "${prop}" in one window`,
          path: ['tracks', i, 'prop'],
        });
      }
      seen.add(prop);
    }
  });
export type TrackWindow = z.infer<typeof trackWindowSchema>;

/** Preset kinds. Enter/exit and emphasis kinds ship in v1; the text-reveal
 * kinds (`typewriter`, `word-rise`) are reserved but rejected until AN-3. */
export const presetKindSchema = z.enum([
  // enter / exit
  'fade',
  'slide',
  'pop',
  'rise',
  'wipe',
  'blur-in',
  'toss',
  'zoom',
  'flicker',
  'flip',
  'fold',
  // charts and counters
  'grow',
  // emphasis
  'pulse',
  'wiggle',
  'float',
  'shine',
  'sway',
  'turn',
  // text (reserved, not yet enabled)
  'typewriter',
  'word-rise',
  'letter-turn',
]);
export type PresetKind = z.infer<typeof presetKindSchema>;

/** Preset kinds valid in the enter/exit slots. */
export const ENTER_EXIT_PRESET_KINDS = [
  'fade',
  'slide',
  'pop',
  'rise',
  'wipe',
  'blur-in',
  'toss',
  'zoom',
  'flicker',
  'flip',
  'fold',
] as const satisfies readonly PresetKind[];
/** Preset kinds valid in the emphasis slot. */
export const EMPHASIS_PRESET_KINDS = [
  'pulse',
  'wiggle',
  'float',
  'flicker',
  'shine',
  'sway',
  'turn',
] as const satisfies readonly PresetKind[];
/** Preset kinds that read a `direction`. */
export const DIRECTIONAL_PRESET_KINDS = [
  'slide',
  'wipe',
  'rise',
  'toss',
  'flip',
  'fold',
] as const satisfies readonly PresetKind[];
/** Text-reveal preset kinds (enter slot, text/list layers only) — AN-3.5. */
export const TEXT_PRESET_KINDS = [
  'typewriter',
  'word-rise',
  'letter-turn',
] as const satisfies readonly PresetKind[];
/** Preset kinds valid in the enter slot: the enter/exit kinds plus text reveals
 * and the growth of a chart (whose layer-kind restriction is enforced by the
 * compiler/command layer). */
export const ENTER_PRESET_KINDS = [
  ...ENTER_EXIT_PRESET_KINDS,
  'grow',
  ...TEXT_PRESET_KINDS,
] as const satisfies readonly PresetKind[];
/** No preset kind is deferred now that text reveals ship (AN-3.5); kept for
 * backward compatibility with earlier imports. */
export const DEFERRED_PRESET_KINDS = [] as const satisfies readonly PresetKind[];

export const PRESET_STRENGTH = { min: 10, max: 200 } as const;

export const presetInstanceSchema = z.object({
  kind: presetKindSchema,
  direction: z.enum(['up', 'down', 'left', 'right']).optional(),
  /** px, slide/rise travel. */
  distance: z.number().positive().max(ANIM_CAPS.distance).optional(),
  /** ms, > 0. */
  duration: z.number().positive().max(MAX_SCENE_DURATION_MS),
  /** ms from the slot anchor. */
  delay: z.number().min(0).max(MAX_SCENE_DURATION_MS),
  easing: easingSchema.optional(),
  /** ms per child; group/list slots only. */
  stagger: z.number().min(0).max(ANIM_CAPS.stagger).optional(),
  /** What a text reveal shows at a time (schema v4). A typewriter goes letter
   * by letter and a word rise word by word unless this says otherwise. */
  split: z.enum(['line', 'word', 'letter']).optional(),
  /** % of the effect's own size: how far it scales, tilts, dims or blurs
   * (schema v4). Travel has `distance` instead. */
  strength: z
    .number()
    .min(PRESET_STRENGTH.min)
    .max(PRESET_STRENGTH.max)
    .optional(),
});
export type PresetInstance = z.infer<typeof presetInstanceSchema>;

export type RevealSplit = NonNullable<PresetInstance['split']>;

function refinePresetSlot(
  instance: PresetInstance,
  allowed: readonly PresetKind[],
  slot: string,
  ctx: z.RefinementCtx,
): void {
  if ((DEFERRED_PRESET_KINDS as readonly PresetKind[]).includes(instance.kind)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `preset "${instance.kind}" is not enabled yet`,
      path: [slot, 'kind'],
    });
    return;
  }
  if (!allowed.includes(instance.kind)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `preset "${instance.kind}" is not valid in the ${slot} slot`,
      path: [slot, 'kind'],
    });
  }
  if (
    instance.direction !== undefined &&
    !(DIRECTIONAL_PRESET_KINDS as readonly PresetKind[]).includes(instance.kind)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `preset "${instance.kind}" does not take a direction`,
      path: [slot, 'direction'],
    });
  }
  if (
    instance.split !== undefined &&
    !(TEXT_PRESET_KINDS as readonly PresetKind[]).includes(instance.kind)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `preset "${instance.kind}" does not split text`,
      path: [slot, 'split'],
    });
  }
}

/** Anchors are relative to the layer box. Handle vectors are relative to
 * their anchor. A move starts a contour and close ends it with a cubic. */
const pathNumber = z.number().min(-65536).max(65536);
export const pathSegmentSchema = z.object({
  x: pathNumber,
  y: pathNumber,
  inX: pathNumber.optional(),
  inY: pathNumber.optional(),
  outX: pathNumber.optional(),
  outY: pathNumber.optional(),
  smooth: z.boolean().optional(),
  move: z.boolean().optional(),
  close: z.boolean().optional(),
});
export type PathSegment = z.infer<typeof pathSegmentSchema>;
export const pathSegmentsSchema = z
  .array(pathSegmentSchema)
  .min(2)
  .max(COLLECTION_LIMITS.pathSegments)
  .refine(
    (nodes) =>
      nodes.every((node, i) => {
        const start = i === 0 || node.move;
        return (
          (!start ||
            (!node.close && i + 1 < nodes.length && !nodes[i + 1].move)) &&
          (!i || !nodes[i - 1].close || node.move)
        );
      }),
    'Each contour needs at least two anchors and a move after closing.',
  );

// --- Paint tracks (schema v4) -----------------------------------------------
//
// Transform tracks move a finished picture of the layer. Paint tracks change
// what is in it, so the layer is drawn again. They run over the whole scene and
// sit beside presets or keyframes, which they do not replace.

/** Number properties and the range their keyframes accept. Photo adjustments
 * use the names and ranges of `imageFiltersSchema`. */
export const PAINT_NUMBER_RANGE = {
  'corner-radius': { min: 0, max: 5_000 },
  /** Share of the outline that is drawn. */
  draw: { min: 0, max: 1 },
  /** How far a chart has grown, or a countdown has run. */
  grow: { min: 0, max: 1 },
  'letter-spacing': { min: -100, max: 400 },
  blur: { min: 0, max: ANIM_CAPS.blur },
  /** The pose in space. These three move the picture, like `blur`. */
  tiltX: { min: -720, max: 720 },
  tiltY: { min: -720, max: 720 },
  depth: { min: -5_000, max: 5_000 },
  'mask-feather': { min: 0, max: 100 },
  'mask-angle': { min: -360, max: 360 },
  'mask-size': { min: 0.01, max: 2 },
  'photo-brightness': { min: -1, max: 1 },
  'photo-contrast': { min: -100, max: 100 },
  'photo-saturation': { min: -2, max: 10 },
  'photo-exposure': { min: -4, max: 4 },
  'photo-temperature': { min: -100, max: 100 },
  'photo-tint': { min: -100, max: 100 },
  'photo-highlights': { min: -100, max: 100 },
  'photo-shadows': { min: -100, max: 100 },
  'photo-whites': { min: -100, max: 100 },
  'photo-blacks': { min: -100, max: 100 },
  'photo-vibrance': { min: -100, max: 100 },
  'photo-clarity': { min: -100, max: 100 },
  'photo-sharpen': { min: 0, max: 100 },
  'photo-vignette': { min: 0, max: 100 },
  'photo-grain': { min: 0, max: 100 },
} as const;
export type PaintNumberProp = keyof typeof PAINT_NUMBER_RANGE;
export const PAINT_NUMBER_PROPS = Object.keys(
  PAINT_NUMBER_RANGE,
) as [PaintNumberProp, ...PaintNumberProp[]];
export const PAINT_COLOR_PROPS = ['color', 'stroke-color'] as const;
export type PaintColorProp = (typeof PAINT_COLOR_PROPS)[number];
export type PaintProp = PaintNumberProp | PaintColorProp | 'gradient' | 'path';

/** A paint track holds one property and at most this many keyframes. */
export const MAX_PAINT_KEYFRAMES = 200 as const;

/** Keyframe times are a share of the scene, so they follow its duration. */
function paintKeyframes<T extends z.ZodTypeAny>(value: T) {
  return z
    .array(
      z.object({
        t: z.number().min(0).max(1),
        value,
        easing: easingSchema.optional(),
      }),
    )
    .min(2)
    .max(MAX_PAINT_KEYFRAMES)
    .refine(
      (keyframes) => keyframes.every((k, i) => !i || k.t > keyframes[i - 1].t),
      'keyframe times must strictly increase',
    );
}

/** Gradients blend stop by stop, so every keyframe has the same kind and the
 * same number of stops. */
export const gradientFillSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('linear'),
    angle: z.number().default(0),
    stops: z.array(gradientStopSchema).min(2),
  }),
  z.object({
    type: z.literal('radial'),
    stops: z.array(gradientStopSchema).min(2),
  }),
]);
export type GradientFill = z.infer<typeof gradientFillSchema>;

/** Whether every point of one path has its partner in the other. */
export function samePathStructure(
  a: readonly { move?: boolean; close?: boolean }[],
  b: readonly { move?: boolean; close?: boolean }[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (node, i) =>
        (i === 0 || !!node.move === !!b[i].move) && !!node.close === !!b[i].close,
    )
  );
}

export const paintTrackSchema = z.union([
  z
    .object({
      prop: z.enum(PAINT_NUMBER_PROPS),
      keyframes: paintKeyframes(z.number()),
    })
    .superRefine((track, ctx) => {
      const { min, max } = PAINT_NUMBER_RANGE[track.prop];
      track.keyframes.forEach((k, i) => {
        if (k.value < min || k.value > max)
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `value ${k.value} out of range for ${track.prop} [${min}, ${max}]`,
            path: ['keyframes', i, 'value'],
          });
      });
    }),
  z.object({
    prop: z.enum(PAINT_COLOR_PROPS),
    keyframes: paintKeyframes(hexish),
  }),
  z.object({
    prop: z.literal('gradient'),
    keyframes: paintKeyframes(gradientFillSchema).refine(
      (keyframes) =>
        keyframes.every(
          (k) =>
            k.value.type === keyframes[0].value.type &&
            k.value.stops.length === keyframes[0].value.stops.length,
        ),
      'every gradient needs the same type and number of stops',
    ),
  }),
  z.object({
    prop: z.literal('path'),
    keyframes: paintKeyframes(pathSegmentsSchema).refine(
      (keyframes) =>
        keyframes.every((k) => samePathStructure(k.value, keyframes[0].value)),
      'every path needs the same points and contours',
    ),
  }),
]);
export type PaintTrack = z.infer<typeof paintTrackSchema>;
export type PaintKeyframe = PaintTrack['keyframes'][number];
export type PaintValue = PaintKeyframe['value'];

const paintTracksSchema = z
  .array(paintTrackSchema)
  .min(1)
  .refine(
    (tracks) => new Set(tracks.map((t) => t.prop)).size === tracks.length,
    'a property has one track',
  )
  .optional();

/** How far the durations of an animation theme can be tuned, in %. */
export const MOTION_PACE = { min: 40, max: 250, step: 10 } as const;
/** How far the movement of an animation theme can be tuned, in %. */
export const MOTION_INTENSITY = { min: 30, max: 200, step: 10 } as const;

/** The animation theme that made some motion (schema v4). `mark` is a digest of
 * that motion: once it no longer matches, somebody edited it by hand. */
export const motionOriginSchema = z.object({
  id: z.string().min(1).max(128),
  pace: z.number().min(MOTION_PACE.min).max(MOTION_PACE.max),
  intensity: z.number().min(MOTION_INTENSITY.min).max(MOTION_INTENSITY.max),
  mark: z.string().min(1).max(16),
});
export type MotionOrigin = z.infer<typeof motionOriginSchema>;

/** How far a layer stands in front of the board, in px, or behind it when
 * negative (schema v4). Layers that stand apart slide past each other when the
 * camera moves. Without a moving camera nothing changes. */
export const LAYER_DISTANCE = { min: -2_000, max: 1_000 } as const;
const layerDistanceSchema = z
  .number()
  .min(LAYER_DISTANCE.min)
  .max(LAYER_DISTANCE.max)
  .optional();

const cameraShift = z.number().min(-10_000).max(10_000);
export const CAMERA_TILT = { min: -60, max: 60 } as const;
const cameraTilt = z.number().min(CAMERA_TILT.min).max(CAMERA_TILT.max);
/** Where the camera is, seen from its resting place in front of the board. */
export const cameraPoseSchema = z.object({
  /** px to the right and down. */
  x: cameraShift.default(0),
  y: cameraShift.default(0),
  /** px towards the board. */
  z: z.number().min(-5_000).max(5_000).default(0),
  /** Degrees that the board turns away from the camera. */
  tiltX: cameraTilt.default(0),
  tiltY: cameraTilt.default(0),
});
export type CameraPose = z.infer<typeof cameraPoseSchema>;

/** One camera move over a scene (schema v4). The still design never shows it. */
export const cameraSchema = z.object({
  from: cameraPoseSchema,
  to: cameraPoseSchema,
  easing: easingSchema.optional(),
  /** Go there and back, so that a loop has no seam. */
  back: z.boolean().optional(),
  /** Viewing distance in longer sides of the board. Smaller is more dramatic. */
  lens: z.number().min(0.6).max(6).optional(),
  theme: motionOriginSchema.optional(),
});
export type Camera = z.infer<typeof cameraSchema>;

/** Per-layer animation: preset-authored (enter/emphasis/exit) or custom raw
 * tracks — a `mode`-tagged union so a layer is one or the other, never both.
 * `z.union` (not `discriminatedUnion`) because each arm carries a `superRefine`;
 * the `mode` literal still narrows the inferred TypeScript type. */
export const layerAnimationSchema = z.union([
  z
    .object({
      mode: z.literal('preset'),
      paint: paintTracksSchema,
      distance: layerDistanceSchema,
      enter: presetInstanceSchema.optional(),
      emphasis: presetInstanceSchema.optional(),
      exit: presetInstanceSchema.optional(),
      theme: motionOriginSchema.optional(),
      /** What 1.3 wrote in place of `theme`: the pace, when it was not 100%. */
      pace: z.number().min(MOTION_PACE.min).max(MOTION_PACE.max).optional(),
    })
    .superRefine((anim, ctx) => {
      if (anim.enter)
        refinePresetSlot(anim.enter, ENTER_PRESET_KINDS, 'enter', ctx);
      if (anim.emphasis)
        refinePresetSlot(
          anim.emphasis,
          EMPHASIS_PRESET_KINDS,
          'emphasis',
          ctx,
        );
      if (anim.exit)
        refinePresetSlot(anim.exit, ENTER_EXIT_PRESET_KINDS, 'exit', ctx);
    }),
  z
    .object({
      mode: z.literal('custom'),
      paint: paintTracksSchema,
      distance: layerDistanceSchema,
      windows: z.array(trackWindowSchema).min(1),
    })
    .superRefine((anim, ctx) => {
      // Per-prop overlap across windows is forbidden by construction.
      const spans = new Map<AnimProp, Array<{ start: number; end: number }>>();
      anim.windows.forEach((window, wi) => {
        const end = window.start + window.duration;
        for (const track of window.tracks) {
          const list = spans.get(track.prop) ?? [];
          for (const prev of list) {
            if (window.start < prev.end && prev.start < end) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `windows overlap for prop "${track.prop}"`,
                path: ['windows', wi],
              });
            }
          }
          list.push({ start: window.start, end });
          spans.set(track.prop, list);
        }
      });
    }),
]);
export type LayerAnimation = z.infer<typeof layerAnimationSchema>;

/** Per-artboard scene timing. */
export const sceneTimingSchema = z.object({
  duration: z
    .number()
    .min(MIN_SCENE_DURATION_MS)
    .max(MAX_SCENE_DURATION_MS),
});
export type SceneTiming = z.infer<typeof sceneTimingSchema>;

/** A clip is at most 60 s including transitions (AN-4.2). */
export const MAX_CLIP_DURATION_MS = 60_000 as const;
/** Scene transition kinds and their timing bounds (AN-4.2). `cut` is instant. */
export const SCENE_TRANSITION_KINDS = [
  'cut',
  'fade',
  'slide',
  'flip',
  'cube',
  'stack',
  'match',
] as const;
export type SceneTransitionKind = (typeof SCENE_TRANSITION_KINDS)[number];
export const DEFAULT_TRANSITION_MS = 500 as const;
export const MAX_TRANSITION_MS = 2_000 as const;

/** Length of the fade that closes a loop, in ms. */
export const LOOP_FADE = { min: 100, max: 2_000, usual: 500 } as const;

/** One ordered entry in a multi-scene clip: an artboard plus the transition that
 * plays *into* it from the previous scene (ignored on the first scene). */
export const sceneEntrySchema = z.object({
  artboardId: z.string(),
  transition: z.enum(SCENE_TRANSITION_KINDS).optional(),
  /** Transition duration in ms; defaults to {@link DEFAULT_TRANSITION_MS} for
   * fade/slide and is forced to 0 for `cut`. */
  transitionDurationMs: z
    .number()
    .min(0)
    .max(MAX_TRANSITION_MS)
    .optional(),
});
export type SceneEntry = z.infer<typeof sceneEntrySchema>;

/** Clip-level settings. `scenes` drives the multi-artboard sequence exporter
 * (AN-4.2); a single-artboard clip leaves it empty and exports the active
 * artboard. */
export const clipSettingsSchema = z.object({
  fps: z
    .union([z.literal(24), z.literal(30), z.literal(60)])
    .default(30),
  scenes: z.array(sceneEntrySchema).optional(),
  /** The end of the clip fades into its first frame, for this many ms, so that
   * it repeats without a jump (schema v4). */
  loopFade: z.number().min(LOOP_FADE.min).max(LOOP_FADE.max).optional(),
});
export type ClipSettings = z.infer<typeof clipSettingsSchema>;

export const imageMaskSchema = z.object({
  shape: z.enum([
    'rounded',
    'circle',
    'ellipse',
    'triangle',
    'star',
    'hexagon',
  ]),
  radius: z.number().nonnegative().optional(),
});

const fraction = z.number().min(0).max(1);
export const maskStrokeSchema = z.object({
  mode: z.enum(['erase', 'restore']),
  size: z.number().positive().max(1024),
  hardness: fraction,
  opacity: fraction,
  points: z
    .array(fraction)
    .min(2)
    .max(8192)
    .refine((p) => p.length % 2 === 0),
});
export type MaskStroke = z.infer<typeof maskStrokeSchema>;
const subjectSchema = z
  .object({
    assetId: z.string().min(1),
    engine: z.string().min(1).max(80),
    revision: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .optional(),
    /** `apple-vision` is part of macOS and has no model revision. */
    provider: z.enum(['gemini', 'apple-vision']).optional(),
    width: z.number().int().positive().max(16384),
    height: z.number().int().positive().max(16384),
  })
  .refine((value) => !!value.revision !== !!value.provider);
export type SubjectMask = z.infer<typeof subjectSchema>;
export const cutoutSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('cutout'),
  source: z.object({ assetId: z.string().min(1) }),
  result: z.object({ assetId: z.string().min(1) }),
  params: z.object({
    subject: subjectSchema,
    feather: z.number().int().min(0).max(100),
    decontaminate: z.boolean(),
    maskStrokes: z.array(maskStrokeSchema).max(COLLECTION_LIMITS.maskStrokes),
  }),
});
export type CutoutEdit = z.infer<typeof cutoutSchema>;
const unitCoordinate = z.number().min(0).max(1);
export const retouchStrokeSchema = z.object({
  diameter: z.number().int().min(1).max(RETOUCH_LIMITS.diameter),
  coordinates: z
    .array(unitCoordinate)
    .min(2)
    .max(RETOUCH_LIMITS.coordinates)
    .refine((a) => a.length % 2 === 0),
});
export type RetouchStroke = z.infer<typeof retouchStrokeSchema>;
const editBase = {
  id: z.string().min(1),
  source: z.object({ assetId: z.string().min(1) }),
};
const cloneOffset = z.number().min(-1).max(1);
const patchParams = z
  .object({
    strokes: z.array(retouchStrokeSchema).min(1).max(RETOUCH_LIMITS.strokes),
    patch: z.object({ assetId: z.string().min(1) }),
    engine: z.string().min(1).max(80),
    revision: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .optional(),
    provider: z.enum(['openai', 'gemini']).optional(),
  })
  .refine((value) => !!value.revision !== !!value.provider);
const rasterSide = z.number().int().positive().max(DOCUMENT_LIMITS.dimension);
const margin = z.number().int().min(0).max(DOCUMENT_LIMITS.dimension);
/** Whole-image API results (1.0 B10). The saved patch replays offline, and the
 * source size lets a reset restore the layer's crop and box. */
const apiPatch = {
  patch: z.object({ assetId: z.string().min(1) }),
  engine: z.string().min(1).max(80),
  provider: z.enum(['openai', 'gemini']),
  sourceWidth: rasterSide,
  sourceHeight: rasterSide,
};
export const retouchEditSchema = z.discriminatedUnion('kind', [
  z.object({
    ...editBase,
    kind: z.literal('expand'),
    params: z
      .object({
        ...apiPatch,
        left: margin,
        top: margin,
        right: margin,
        bottom: margin,
      })
      .refine((m) => m.left + m.top + m.right + m.bottom > 0, 'No margin.')
      .refine(
        (m) =>
          !rasterBudgetError(
            m.sourceWidth + m.left + m.right,
            m.sourceHeight + m.top + m.bottom,
            1,
          ),
        'Expanded image is too large.',
      ),
  }),
  z.object({
    ...editBase,
    kind: z.literal('upscale'),
    params: z
      .object({ ...apiPatch, width: rasterSide, height: rasterSide })
      .refine(
        (p) => !rasterBudgetError(p.width, p.height, 1),
        'Upscaled image is too large.',
      ),
  }),
  z.object({
    ...editBase,
    kind: z.literal('heal'),
    params: retouchStrokeSchema,
  }),
  z.object({
    ...editBase,
    kind: z.literal('clone'),
    params: retouchStrokeSchema.extend({
      dx: cloneOffset,
      dy: cloneOffset,
      opacity: unitCoordinate,
    }),
  }),
  z.object({ ...editBase, kind: z.literal('inpaint'), params: patchParams }),
  z.object({
    ...editBase,
    kind: z.literal('generativeFill'),
    params: patchParams,
  }),
]);
export type RetouchEdit = z.infer<typeof retouchEditSchema>;
const maskOptions = {
  disabled: z.boolean().optional(),
  invert: z.boolean().optional(),
  feather: z.number().int().min(0).max(100).optional(),
};
export const layerMaskSchema = z.discriminatedUnion('kind', [
  imageMaskSchema.extend({ ...maskOptions, kind: z.literal('shape') }),
  z.object({
    ...maskOptions,
    kind: z.literal('linear'),
    angle: z.number().min(-360).max(360),
  }),
  z.object({
    ...maskOptions,
    kind: z.literal('radial'),
    radius: z.number().min(0.01).max(2),
  }),
  z.object({
    ...maskOptions,
    kind: z.literal('brush'),
    subject:subjectSchema.optional(),
    maskStrokes: z.array(maskStrokeSchema).max(COLLECTION_LIMITS.maskStrokes),
  }),
  z.object({
    ...maskOptions,
    kind: z.literal('clip'),
    sourceId: z.string().min(1),
  }),
]);
export type LayerMask = z.infer<typeof layerMaskSchema>;

const resizeAnchor = z.enum(['start', 'center', 'end', 'scale']);
export const resizeHintsSchema = z.object({
  horizontal: resizeAnchor,
  vertical: resizeAnchor,
  keepAspect: z.boolean(),
});
export type ResizeHints = z.infer<typeof resizeHintsSchema>;

/** How a child of an auto-layout group is sized on each axis (1.2). `hug`
 * follows its content (text and nested auto-layout groups), `fill` takes the
 * space the group has left, `fixed` keeps the stored size. `absolute` children
 * stay out of the flow; with `fill` they cover the whole group, which is how a
 * button's background follows its label. */
export const layoutItemSchema = z.object({
  width: z.enum(['fixed', 'hug', 'fill']).optional(),
  height: z.enum(['fixed', 'hug', 'fill']).optional(),
  absolute: z.boolean().optional(),
});
export type LayoutItem = z.infer<typeof layoutItemSchema>;

const variableIdSchema = z.string().min(1).max(128);
/** Links from a layer's colours or spacing to project variables (1.2). The
 * layer keeps the resolved value, so renderers never look variables up; the
 * link says which variable an update rewrites. */
export const variableBindingsSchema = z.object({
  /** Shape fill, or the tint of an SVG. */
  fill: variableIdSchema.optional(),
  stroke: variableIdSchema.optional(),
  /** Text or list colour. */
  text: variableIdSchema.optional(),
  /** Auto-layout gap and padding. */
  gap: variableIdSchema.optional(),
  padding: variableIdSchema.optional(),
});
export type VariableBindings = z.infer<typeof variableBindingsSchema>;

const layoutLength = z.number().min(0).max(10_000);
export const layoutPaddingSchema = z.object({
  top: layoutLength.default(0),
  right: layoutLength.default(0),
  bottom: layoutLength.default(0),
  left: layoutLength.default(0),
});

/** Horizontal or vertical auto-layout for a group (1.2). Children flow in
 * array order. The group hugs its content or keeps a fixed size per axis. */
export const autoLayoutSchema = z.object({
  direction: z.enum(['horizontal', 'vertical']),
  gap: layoutLength.default(0),
  padding: layoutPaddingSchema.default({ top: 0, right: 0, bottom: 0, left: 0 }),
  /** Cross-axis alignment of the children. */
  align: z.enum(['start', 'center', 'end', 'stretch']).default('start'),
  width: z.enum(['hug', 'fixed']).default('hug'),
  height: z.enum(['hug', 'fixed']).default('hug'),
});
export type AutoLayout = z.infer<typeof autoLayoutSchema>;

/** What a layer is for (1.3). Themes and animation themes treat layers by role.
 * Absent means Calqo works it out from type, size and position. */
export const LAYER_ROLES = [
  'headline',
  'supporting',
  'photo',
  'logo',
  'button',
  'background',
] as const;
export const layerRoleSchema = z.enum(LAYER_ROLES);
export type LayerRole = z.infer<typeof layerRoleSchema>;

const layerTilt = z.number().min(-360).max(360);
/** How a flat layer stands in space when nothing animates (schema v4). It is a
 * turned picture: layers do not cut through each other, and keep their order. */
export const layerSpaceSchema = z.object({
  surface: z.enum(['curl', 'wave', 'light', 'focus']).optional(),
  strength: z.number().min(0).max(1).optional(),
  /** Degrees around the horizontal and the vertical axis. */
  tiltX: layerTilt.optional(),
  tiltY: layerTilt.optional(),
  /** The point it turns around, as a share of its box. The middle by default. */
  pivotX: z.number().min(0).max(1).optional(),
  pivotY: z.number().min(0).max(1).optional(),
  /** Viewing distance in longer sides of the layer. Smaller is more dramatic. */
  perspective: z.number().min(0.6).max(10).optional(),
  /** Whether its back can be seen, mirrored. It can by default. */
  backface: z.enum(['visible', 'hidden']).optional(),
});
export type LayerSpace = z.infer<typeof layerSpaceSchema>;

const baseLayerShape = {
  role: layerRoleSchema.optional(),
  /** Animation themes leave this layer still (schema v4). */
  still: z.boolean().optional(),
  space: layerSpaceSchema.optional(),
  /** Inside a group: this layer is on the back of it. A group with a back is a
   * card, and shows one side at a time (schema v4). */
  back: z.boolean().optional(),
  resizeHints: resizeHintsSchema.optional(),
  /** Sizing inside an auto-layout parent (1.2). Ignored elsewhere. */
  layoutItem: layoutItemSchema.optional(),
  /** Colour and spacing variables this layer follows (1.2). */
  variables: variableBindingsSchema.optional(),
  /** Inside a component instance: the component part this layer shows (1.2). */
  componentKey: z.string().min(1).max(128).optional(),
  resizeLink: z.string().min(1).max(128).optional(),
  id: z.string(),
  name: z.string(),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  rotation: z.number().default(0),
  opacity: z.number().min(0).max(1).default(1),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
  blendMode: blendModeSchema.optional(),
  layerMask: layerMaskSchema.optional(),
  effects: layerEffectsSchema.optional(),
  /** Optional sticker outline halo (Phase R). */
  sticker: stickerOutlineSchema.optional(),
  /** Optional per-layer animation (schema v2, Animate mode). Absent on a static
   * layer; presets or custom tracks otherwise. */
  animation: layerAnimationSchema.optional(),
};


/** A spacing adjustment between two characters, in thousandths of an em,
 * applied wherever the pair occurs, so it survives edits and translation. */
export const kerningPairSchema = z.object({
  pair: z
    .string()
    .refine((pair) => Array.from(pair).length === 2, 'A pair has two characters.'),
  value: z.number().min(-1000).max(1000),
});
export type KerningPair = z.infer<typeof kerningPairSchema>;

export const textStyleSchema = z.object({
  fontFamily: z.string().default('Inter'),
  fontSize: z.number().positive().default(48),
  fontWeight: z.union([z.number(), z.string()]).default(400),
  fontStyle: z.enum(['normal', 'italic']).default('normal'),
  textDecoration: z.enum(['none', 'underline']).default('none'),
  color: hexish.default('#000000'),
  align: z.enum(['left', 'center', 'right', 'justify']).default('left'),
  verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
  lineHeight: z.number().positive().default(1.2),
  letterSpacing: z.number().default(0),
  stroke: strokeSchema.optional(),
  shadow: shadowSchema.optional(),
  /** Extra space after each paragraph (line break), in px (1.2). */
  paragraphSpacing: z.number().min(0).max(2000).optional(),
  kerningPairs: z
    .array(kerningPairSchema)
    .max(COLLECTION_LIMITS.kerningPairs)
    .optional(),
  /** `balance` evens out line lengths, like CSS `text-wrap: balance`. */
  textWrap: z.enum(['wrap', 'balance']).optional(),
  /** Hang edge punctuation and trim side bearings at the aligned edge. */
  opticalAlign: z.boolean().optional(),
});

/** A styled range of one locale's string (1.2). Offsets are UTF-16 indices,
 * end exclusive. Later runs win where they overlap. */
export const textRunSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(0),
    fontFamily: z.string().optional(),
    fontWeight: z.union([z.number(), z.string()]).optional(),
    fontStyle: z.enum(['normal', 'italic']).optional(),
    textDecoration: z.enum(['none', 'underline']).optional(),
    color: hexish.optional(),
    /** Range-level tracking, in px; replaces the layer's letter spacing. */
    letterSpacing: z.number().min(-100).max(400).optional(),
  })
  .refine((run) => run.end > run.start, 'A run must cover text.');
export type TextRun = z.infer<typeof textRunSchema>;

/** What one instance changes on one component part (1.2). Everything else
 * follows the component. */
export const componentOverrideSchema = z.object({
  text: z.record(localeCodeSchema, z.string()).optional(),
  runs: z
    .record(localeCodeSchema, z.array(textRunSchema).max(TEXT_RUN_LIMIT))
    .optional(),
  image: z
    .object({
      assetId: z.string().min(1),
      crop: z
        .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
        .optional(),
      focalPoint: z
        .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
        .optional(),
    })
    .optional(),
  /** Text, list or SVG colour. */
  color: hexish.optional(),
  /** Solid shape fill. */
  fill: hexish.optional(),
  visible: z.boolean().optional(),
});
export type ComponentOverride = z.infer<typeof componentOverrideSchema>;

/** Marks a group as an instance of a project component (1.2). Its children
 * are generated from the component and the overrides below. */
export const componentInstanceSchema = z.object({
  id: z.string().min(1).max(128),
  /** The one instance whose edits update the component. */
  main: z.boolean().optional(),
  /** Scale of this instance relative to the component. */
  scale: z.object({ x: z.number().positive(), y: z.number().positive() }).optional(),
  /** Size after the last sync, so a resize can be told apart. */
  size: z.object({ w: z.number(), h: z.number() }).optional(),
  overrides: z.record(z.string(), componentOverrideSchema).optional(),
});
export type ComponentInstance = z.infer<typeof componentInstanceSchema>;

/** A named typography style shared by the project's text layers (1.2). Linked
 * layers keep a resolved copy in `style`, so every renderer reads them as
 * plain text; updating the style rewrites those copies. */
export const TYPOGRAPHY_STYLE_KEYS = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'textDecoration',
  'lineHeight',
  'letterSpacing',
  'paragraphSpacing',
  'textWrap',
] as const;
export const typographyStyleSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(64),
  style: z.object({
    fontFamily: z.string(),
    fontSize: z.number().positive(),
    fontWeight: z.union([z.number(), z.string()]),
    fontStyle: z.enum(['normal', 'italic']),
    textDecoration: z.enum(['none', 'underline']).optional(),
    lineHeight: z.number().positive(),
    letterSpacing: z.number(),
    paragraphSpacing: z.number().min(0).max(2000).optional(),
    textWrap: z.enum(['wrap', 'balance']).optional(),
  }),
});
export type TypographyStyle = z.infer<typeof typographyStyleSchema>;

const textOverflowSchema = z.object({
  hasOverflow: z.boolean(),
  measuredAtLocale: localeCodeSchema,
  suggestedAction: z.enum(['increase-box', 'reduce-font', 'manual-check']),
});

/** Text effects (1.0 B7). Every part is optional. A text layer without them
 * renders exactly as before. */
const textRadius = z.number().min(8).max(20_000);
export const TEXT_WARP_PRESETS = [
  'arch',
  'bulge',
  'wave',
  'flag',
  'rise',
] as const;
export const textShapeSchema = z.discriminatedUnion('kind', [
  /** Baseline on a circle whose apex sits at the box middle. `up` arches like
   * a rainbow; `down` curves like a smile. */
  z.object({
    kind: z.literal('arc'),
    radius: textRadius,
    direction: z.enum(['up', 'down']),
  }),
  /** Baseline on a circle centred in the box. The run is centred on
   * `startAngle` (degrees clockwise from 12 o'clock). */
  z.object({
    kind: z.literal('circle'),
    radius: textRadius,
    direction: z.enum(['clockwise', 'counterclockwise']),
    startAngle: z.number().min(-360).max(360).default(0),
  }),
  /** Baseline copied from a path layer, normalised to the text box. */
  z.object({
    kind: z.literal('path'),
    segments: pathSegmentsSchema,
  }),
  z.object({
    kind: z.literal('warp'),
    preset: z.enum(TEXT_WARP_PRESETS),
    bend: z.number().min(-1).max(1),
  }),
]);
export type TextShape = z.infer<typeof textShapeSchema>;
export const textOutlineSchema = z.object({
  color: hexish,
  width: z.number().min(0.5).max(100),
});
export const textHighlightSchema = z.object({
  color: hexish,
  padding: z.number().min(0).max(200).default(12),
  radius: z.number().min(0).max(200).default(8),
  opacity: z.number().min(0).max(1).default(1),
});
export const textEffectsSchema = z.object({
  extrusion: z.object({
    depth: z.number().int().min(1).max(48),
    angle: z.number().min(-180).max(180),
    color: hexish,
  }).optional(),
  /** Glyph fill. Overrides `style.color`, which stays the fallback colour. */
  fill: fillSchema.optional(),
  /** Outer outlines behind the glyphs, innermost first. */
  outlines: z.array(textOutlineSchema).max(COLLECTION_LIMITS.outlines).optional(),
  /** Per-line box behind straight text (the caption look). */
  highlight: textHighlightSchema.optional(),
  shape: textShapeSchema.optional(),
});
export type TextEffects = z.infer<typeof textEffectsSchema>;

export const textLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('text'),
  /** One string per content locale. */
  text: z.record(localeCodeSchema, z.string()),
  style: textStyleSchema,
  autoFit: z.boolean().optional(),
  overflow: textOverflowSchema.optional(),
  textEffects: textEffectsSchema.optional(),
  /** Mixed styles per content locale (1.2). */
  runs: z
    .record(localeCodeSchema, z.array(textRunSchema).max(TEXT_RUN_LIMIT))
    .optional(),
  /** Linked project typography style (1.2). */
  typographyStyleId: z.string().min(1).max(128).optional(),
});

/** Arrow head configuration for `shape: 'arrow'` layers. */
const arrowStyleSchema = z.object({
  start: z.boolean().default(false),
  end: z.boolean().default(true),
  pointerLength: z.number().positive().default(16),
  pointerWidth: z.number().positive().default(16),
  headStyle: z.enum(['triangle', 'chevron', 'bar', 'dot']).optional(),
});

/** Rect corner radii [top-left, top-right, bottom-right, bottom-left]. */
export const cornerRadiiSchema = z.tuple([
  z.number().nonnegative(),
  z.number().nonnegative(),
  z.number().nonnegative(),
  z.number().nonnegative(),
]);

/** Parametric polygon / star: regular shape fitted to the layer box. */
export const polygonSpecSchema = z.object({
  kind: z.enum(['polygon', 'star']),
  sides: z.number().int().min(3).max(24),
  /** Star only: inner/outer radius ratio (star depth). */
  innerRatio: z.number().min(0.1).max(0.95).optional(),
});

export const shapeLayerSchema = z
  .object({
    ...baseLayerShape,
    type: z.literal('shape'),
    shape: z.enum([
      'rect',
      'ellipse',
      'line',
      'polygon',
      'arrow',
      'freehand',
      'path',
    ]),
    pathSegments: pathSegmentsSchema.optional(),
    fillRule: z.enum(['nonzero', 'evenodd']).optional(),
    // Open paths (line / arrow / freehand) are stroke-first. Supplying a dummy
    // fill is needless MCP friction, so normalize an omitted fill to transparent
    // while keeping the stored ShapeLayer contract uniform for render/export.
    fill: fillSchema.default({ type: 'solid', color: 'transparent' }),
    stroke: strokeSchema.optional(),
    cornerRadius: z.number().nonnegative().optional(),
    /** Independent rect corner radii [top-left, top-right, bottom-right,
     * bottom-left]; overrides `cornerRadius` when present (1.2). */
    cornerRadii: cornerRadiiSchema.optional(),
    /** Parametric source of a polygon's `points` (1.2): regular polygon or
     * star fitted to the layer box. `points` stays the rendered geometry, so
     * readers that ignore this field still draw the same shape. */
    polygon: polygonSpecSchema.optional(),
    points: z.array(z.number()).optional(),
    /** Per-point stroke widths in px for pressure-sensitive freehand strokes
     * (Apple Pencil / stylus force): one width per x/y pair in `points`. When
     * present the renderer fills a variable-width ribbon instead of stroking a
     * constant-width line. */
    brushStyle: z.enum(BRUSH_STYLE_IDS).optional(),
    pointWidths: z.array(z.number().nonnegative()).optional(),
    /** Smoothing for freehand strokes (Konva line tension). */
    tension: z.number().optional(),
    /** Head configuration for arrow shapes. */
    arrow: arrowStyleSchema.optional(),
  })
  .refine(
    (l) => (l.shape === 'path') === !!l.pathSegments,
    'Only paths require pathSegments.',
  );

/** Non-destructive image mask: the renderer clips the image to this shape.
 * `radius` only applies to the rounded-rectangle mask. */
/** Non-destructive decorative frame drawn around an image. The image content is
 * inset so the frame sits around the photo, not over it. Crop/focal/mask/filter
 * state is preserved when a frame is applied, changed, or removed (Phase R). */
export const imageFrameSchema = z.object({
  kind: z.enum([
    'inset',
    'centered',
    'outside',
    'rounded',
    'circle',
    'double-line',
    'polaroid',
    'torn-paper',
    'tape-corners',
    'photo-booth-strip',
    'scalloped-edges',
    'postage-stamp',
    'soft-mat',
    'thick-poster-border',
    'shadowed-cutout',
  ]),
  color: hexish.default('#FFFFFF'),
  width: z.number().nonnegative().default(16),
  /** Corner radius for `rounded` frames. */
  radius: z.number().nonnegative().optional(),
  /** Inner gap between frame and photo (mat / polaroid). */
  padding: z.number().nonnegative().optional(),
  shadow: shadowSchema.optional(),
  /** Polaroid caption strip text, per content locale. */
  caption: z.record(localeCodeSchema, z.string()).optional(),
});

export const imageBackgroundRemovalPassSchema = z.object({
  id: z.string(),
  color: hexish,
  tolerance: z.number().min(0).max(100),
  softness: z.number().min(0).max(100),
  mode: z.enum(['connected', 'global']),
});

export const imageBackgroundRemovalSchema = z.object({
  /** Original raster asset. Nested `assetId` keeps asset remapping generic. */
  source: z.object({ assetId: z.string() }),
  /** Latest generated transparent PNG derivative. */
  result: z.object({ assetId: z.string() }).optional(),
  passes: z.array(imageBackgroundRemovalPassSchema).default([]),
});

const signedAdjustment = z.number().min(-100).max(100).optional();
const strength = z.number().min(0).max(100).optional();
// Fixed input positions at 0, 25, 50, 75 and 100 percent.
const toneCurve = z.array(z.number().min(0).max(100)).length(5).optional();
export const imageFiltersSchema = z.object({
  brightness: z.number().optional(),
  contrast: z.number().optional(),
  saturation: z.number().optional(),
  blur: z.number().optional(),
  exposure: z.number().min(-4).max(4).optional(),
  temperature: signedAdjustment,
  tint: signedAdjustment,
  highlights: signedAdjustment,
  shadows: signedAdjustment,
  whites: signedAdjustment,
  blacks: signedAdjustment,
  vibrance: signedAdjustment,
  clarity: signedAdjustment,
  sharpen: strength,
  vignette: strength,
  grain: strength,
  curves: z
    .object({ rgb: toneCurve, r: toneCurve, g: toneCurve, b: toneCurve })
    .optional(),
  hsl: z
    .array(
      z.object({
        hue: signedAdjustment,
        saturation: signedAdjustment,
        lightness: signedAdjustment,
      }),
    )
    .length(8)
    .optional(),
  lut: z.object({ assetId: z.string().min(1) }).optional(),
});

export const imageLayerSchema = z
  .object({
    ...baseLayerShape,
    type: z.literal('image'),
    assetId: z.string(),
    fit: z.enum(['cover', 'contain', 'stretch']).default('cover'),
    crop: z
      .object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
      .optional(),
    /** Where a `cover` crop is anchored, 0–1 on each axis (0.5 = centre). */
    focalPoint: z
      .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
      .optional(),
    mask: imageMaskSchema.optional(),
    filters: imageFiltersSchema.optional(),
    /** Non-destructive decorative frame (Phase R). */
    frame: imageFrameSchema.optional(),
    /** Non-destructive raster background removal via additive colour passes. */
    backgroundRemoval: imageBackgroundRemovalSchema.optional(),
    rasterEdits: z
      .array(z.union([cutoutSchema, retouchEditSchema]))
      .min(1)
      .max(COLLECTION_LIMITS.rasterEdits)
      .optional(),
  })
  .refine(
    (l) => {
      const last = l.rasterEdits?.at(-1);
      return last?.kind !== 'cutout' || last.result.assetId === l.assetId;
    },
    { message: 'Cutout result must match the displayed image.' },
  );

/** What a QR code says (1.3). */
export const qrContentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('link'), url: z.string().max(1500) }),
  z.object({ kind: z.literal('text'), text: z.string().max(1500) }),
  z.object({
    kind: z.literal('contact'),
    name: z.string().max(200),
    organization: z.string().max(200).optional(),
    phone: z.string().max(100).optional(),
    email: z.string().max(200).optional(),
    url: z.string().max(500).optional(),
  }),
]);
export type QrContent = z.infer<typeof qrContentSchema>;
/** Source of a QR code layer. The layer shows a vector drawn from it, so
 * readers that ignore this field still show the code. */
export const qrSpecSchema = z.object({
  content: qrContentSchema,
  /** How much damage a scanner can repair. */
  level: z.enum(['L', 'M', 'Q', 'H']).default('M'),
  dark: hexish.default('#000000'),
  light: hexish.default('#FFFFFF'),
});
export type QrSpec = z.infer<typeof qrSpecSchema>;

export const svgLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('svg'),
  assetId: z.string(),
  /** Optional tint re-applied to the asset's fills/strokes at render time so
   * the original SVG stays editable (non-destructive recolour). */
  color: hexish.optional(),
  qr: qrSpecSchema.optional(),
});

/** The glyph drawn in front of each list row. `bullet` / `dash` / `arrow` are
 * built-in; `none` draws nothing; `character` renders any typed glyph (emoji,
 * checkmark, custom symbol); `asset` references an imported raster/SVG so the
 * marker can be a real icon from the library. */
export const listMarkerSchema = z.object({
  kind: z
    .enum(['bullet', 'dash', 'arrow', 'none', 'character', 'asset'])
    .default('bullet'),
  /** Used only when `kind === 'character'` (any single character or short glyph). */
  character: z.string().optional(),
  /** Used only when `kind === 'asset'`; must match a `CalqoAssetRef.id`. */
  assetId: z.string().optional(),
  /** Marker colour (glyph or asset tint). */
  color: hexish.default('#111827'),
  /** Marker size in px; defaults to the row's font size when omitted. */
  size: z.number().positive().optional(),
});

/** One row of a list. Carries its own per-locale text and overflow flag so each
 * row participates in the multilingual + translation pipeline independently. */
export const listItemSchema = z.object({
  id: z.string(),
  text: z.record(localeCodeSchema, z.string()),
  overflow: textOverflowSchema.optional(),
});

export const listLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('list'),
  items: z.array(listItemSchema).min(1),
  marker: listMarkerSchema,
  /** Horizontal gap between the marker and the row text, in px. */
  markerGap: z.number().default(8),
  /** Shared typography for all rows (same shape as text-layer style, so presets
   * and per-locale variants work identically). */
  style: textStyleSchema,
  autoFit: z.boolean().optional(),
  overflow: textOverflowSchema.optional(),
});

export const CHART_KINDS = [
  'column',
  'bar',
  'line',
  'pie',
  'donut',
  'progress',
  'counter',
  'countdown',
] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
/** A chart in a post has to be read in a few seconds. */
export const CHART_LIMITS = { rows: 24, columns: 6, colors: 12 } as const;

const chartTextSchema = z.record(localeCodeSchema, z.string().max(200));
const chartNumberSchema = z.number().min(-1e15).max(1e15);

/** A small table: each row has a label, and one value in every column. */
export const chartDataSchema = z
  .object({
    columns: z
      .array(z.object({ id: z.string().min(1).max(128), name: chartTextSchema }))
      .min(1)
      .max(CHART_LIMITS.columns),
    rows: z
      .array(
        z.object({
          id: z.string().min(1).max(128),
          label: chartTextSchema,
          /** `null` is a missing value. */
          values: z.array(chartNumberSchema.nullable()),
        }),
      )
      .min(1)
      .max(CHART_LIMITS.rows),
  })
  .refine(
    ({ columns, rows }) =>
      rows.every((row) => row.values.length === columns.length),
    { message: 'every row needs one value per column', path: ['rows'] },
  );
export type ChartData = z.infer<typeof chartDataSchema>;

/** How numbers are written. The content language decides the rest. */
export const chartFormatSchema = z.object({
  /** `percent` shows 42 as 42 %. `time` reads seconds. */
  style: z.enum(['number', 'percent', 'currency', 'time']).default('number'),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  decimals: z.number().int().min(0).max(4).optional(),
  /** 12 000 as 12 k. */
  compact: z.boolean().optional(),
  prefix: z.string().max(12).optional(),
  suffix: z.string().max(12).optional(),
});
export type ChartFormat = z.infer<typeof chartFormatSchema>;

/** A chart, progress bars, a counter or a countdown (schema v4). A counter and a
 * countdown show the first value of the table. */
export const chartLayerSchema = z.object({
  ...baseLayerShape,
  type: z.literal('chart'),
  chart: z.enum(CHART_KINDS),
  data: chartDataSchema,
  format: chartFormatSchema.default({ style: 'number' }),
  style: textStyleSchema,
  colors: z.array(hexish).min(1).max(CHART_LIMITS.colors),
  /** What a full axis or bar stands for. The largest value by default, and 100
   * for progress bars. */
  max: z.number().positive().max(1e15).optional(),
  /** Where a counter starts. */
  from: chartNumberSchema.optional(),
  showValues: z.boolean().optional(),
  showLabels: z.boolean().optional(),
  showLegend: z.boolean().optional(),
});
export type ChartLayer = z.infer<typeof chartLayerSchema>;

/** Layers form a discriminated union; groups nest recursively. Typed explicitly
 * because z.lazy() erases the inferred type. */
export interface GroupLayer {
  role?: LayerRole;
  still?: boolean;
  space?: LayerSpace;
  back?: boolean;
  resizeHints?: ResizeHints;
  layoutItem?: LayoutItem;
  /** Auto-layout (1.2): children flow along one axis. */
  layout?: AutoLayout;
  variables?: VariableBindings;
  componentKey?: string;
  /** Component instance (1.2). */
  component?: ComponentInstance;
  resizeLink?: string;
  id: string;
  name: string;
  type: 'group';
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  blendMode?: BlendMode;
  layerMask?: LayerMask;
  isolated?: boolean;
  effects?: z.infer<typeof layerEffectsSchema>;
  sticker?: z.infer<typeof stickerOutlineSchema>;
  /** Optional per-layer animation (schema v2). Groups animate as one unit. */
  animation?: LayerAnimation;
  expanded?: boolean;
  children: CalqoLayer[];
}

export type CalqoLayer =
  | z.infer<typeof textLayerSchema>
  | z.infer<typeof shapeLayerSchema>
  | z.infer<typeof imageLayerSchema>
  | z.infer<typeof svgLayerSchema>
  | z.infer<typeof listLayerSchema>
  | ChartLayer
  | GroupLayer;

export const groupLayerSchema: z.ZodType<GroupLayer> = z.lazy(() =>
  z.object({
    ...baseLayerShape,
    type: z.literal('group'),
    layout: autoLayoutSchema.optional(),
    component: componentInstanceSchema.optional(),
    expanded: z.boolean().optional(),
    isolated: z.boolean().optional(),
    children: z.array(layerSchema),
  }),
) as unknown as z.ZodType<GroupLayer>;

// z.union (rather than discriminatedUnion) so the lazy group reference composes;
// the leaf schemas still carry a literal `type` discriminator for narrowing.
export const layerSchema: z.ZodType<CalqoLayer> = z.lazy(() =>
  z.union([
    textLayerSchema,
    shapeLayerSchema,
    imageLayerSchema,
    svgLayerSchema,
    listLayerSchema,
    chartLayerSchema,
    groupLayerSchema,
  ]).refine(
    layer => layer.type === 'image' || !layer.effects?.stack?.some(fx => fx.type === 'duotone'),
    { message: 'Duotone requires an image layer.', path: ['effects', 'stack'] },
  ).refine(
    layer => layer.type === 'image' || layer.layerMask?.kind !== 'brush' || !layer.layerMask.subject,
    {message:'Subject masks require an image layer.',path:['layerMask','subject']},
  ),
) as unknown as z.ZodType<CalqoLayer>;

const gridSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  size: z.number().positive().default(8),
});

/** Column and baseline guides (1.2). Editor-only: never exported. */
export const layoutGridSchema = z.object({
  columns: z.number().int().min(1).max(24).default(4),
  gutter: z.number().min(0).max(2000).default(24),
  margin: z.number().min(0).max(4000).default(64),
  /** Baseline step in px; absent hides the baseline grid. */
  baseline: z.number().min(2).max(400).optional(),
  baselineOffset: z.number().min(0).max(4000).default(0),
  visible: z.boolean().default(true),
});
export type LayoutGrid = z.infer<typeof layoutGridSchema>;

const guideSchema = z.object({
  id: z.string(),
  axis: z.enum(['x', 'y']),
  position: z.number(),
});

/** Walk a layer tree and report any animation window/slot that would end after
 * the scene. Preset windows are `delay + duration`; custom windows are
 * `start + duration`. This is the import-time counterpart to the command-layer
 * rejection described in §4.4 — AI-generated animation JSON is caught here. */
function collectOutOfSceneAnimations(
  layers: CalqoLayer[],
  sceneDuration: number,
  ctx: z.RefinementCtx,
  path: (string | number)[] = ['layers'],
): void {
  layers.forEach((layer, i) => {
    const base: (string | number)[] = [...path, i, 'animation'];
    const anim = layer.animation;
    if (anim) {
      if (anim.mode === 'preset') {
        for (const slot of ['enter', 'emphasis', 'exit'] as const) {
          const inst = anim[slot];
          if (inst && inst.delay + inst.duration > sceneDuration) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `${slot} preset ends at ${inst.delay + inst.duration}ms, after the ${sceneDuration}ms scene`,
              path: [...base, slot],
            });
          }
        }
      } else {
        anim.windows.forEach((w, wi) => {
          if (w.start + w.duration > sceneDuration) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `window ends at ${w.start + w.duration}ms, after the ${sceneDuration}ms scene`,
              path: [...base, 'windows', wi],
            });
          }
        });
      }
    }
    if (layer.type === 'group') {
      collectOutOfSceneAnimations(layer.children, sceneDuration, ctx, [
        ...path,
        i,
        'children',
      ]);
    }
  });
}

const transferHash = z.string().max(64);
/** What an artboard, component or variable looked like here and in Figma at the
 * last transfer (1.3), so that the next one can tell who changed what. Holds
 * IDs and hashes only. */
export const boardTransferSchema = z.object({
  app: z.literal('figma'),
  /** File and frame it came from. */
  source: z.string().min(1).max(1100),
  revision: transferHash,
  /** Content language that was transferred. */
  locale: localeCodeSchema,
  /** By layer ID. Deleted layers stay, so they do not come back. */
  layers: z
    .record(
      z.string().min(1).max(128),
      z.object({
        node: z.string().min(1).max(600),
        remote: transferHash,
        local: transferHash,
      }),
    )
    .refine(
      (layers) => Object.keys(layers).length <= 2 * DOCUMENT_LIMITS.layers,
      'Too many transferred layers.',
    ),
});
export type BoardTransfer = z.infer<typeof boardTransferSchema>;
const itemTransferSchema = z.object({
  app: z.literal('figma'),
  source: z.string().min(1).max(1100),
  remote: transferHash,
  local: transferHash,
});
export type ItemTransfer = z.infer<typeof itemTransferSchema>;

const campaignId = z.string().min(1).max(128);
/** What a campaign refresh leaves alone on one layer (1.3). */
export const CAMPAIGN_ASPECTS = ['content', 'crop', 'layout', 'style'] as const;
export const campaignAspectSchema = z.enum(CAMPAIGN_ASPECTS);
export type CampaignAspect = z.infer<typeof campaignAspectSchema>;
/** Marks an artboard made by a campaign, and what Calqo put on it, so that a
 * refresh can tell a change made by hand from an old value. */
export const boardCampaignSchema = z.object({
  id: campaignId,
  record: campaignId,
  format: campaignId,
  /** Name it was given, to tell a renamed artboard. */
  name: z.string().max(400),
  /** Hash of the background and timing, and the background image. */
  look: z.string().max(64),
  assetId: z.string().optional(),
  /** By layer ID. Deleted layers stay, so they do not come back. */
  layers: z.record(
    campaignId,
    z.object({
      /** Layer of the template. */
      from: campaignId,
      /** Hashes per aspect; words have one for each language. */
      text: z.record(localeCodeSchema, z.string().max(64)).optional(),
      content: z.string().max(64),
      assetId: z.string().optional(),
      crop: z.string().max(64),
      layout: z.string().max(64),
      style: z.string().max(64),
    }),
  ),
  /** Kept through every refresh, by layer ID. */
  locks: z.record(campaignId, z.array(campaignAspectSchema).max(4)).optional(),
});
export type BoardCampaign = z.infer<typeof boardCampaignSchema>;

/** One template turned into many posts (1.3): a table of records, which
 * layers its columns fill, and the formats to make. */
export const campaignSchema = z.object({
  id: campaignId,
  name: z.string().trim().min(1).max(64),
  /** Artboard the posts are made from. */
  template: z.string().min(1),
  columns: z
    .array(z.object({ id: campaignId, name: z.string().max(200) }))
    .min(1)
    .max(COLLECTION_LIMITS.columns),
  /** Column that names each record in lists and file names. */
  title: campaignId,
  records: z
    .array(
      z.object({
        id: campaignId,
        values: z.record(campaignId, z.string().max(10_000)),
        images: z
          .record(campaignId, z.object({ assetId: z.string().min(1) }))
          .optional(),
      }),
    )
    .max(COLLECTION_LIMITS.records),
  fields: z
    .array(
      z.object({
        layer: campaignId,
        column: campaignId,
        /** One content language, or every language when absent. */
        locale: localeCodeSchema.optional(),
      }),
    )
    .max(COLLECTION_LIMITS.fields),
  formats: z
    .array(
      z.object({
        id: campaignId,
        name: z.string().max(200),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(COLLECTION_LIMITS.formats),
  /** Every record and format made so far, so that a deleted post stays gone. */
  made: z.array(z.string().max(300)).max(COLLECTION_LIMITS.made).optional(),
  output: z
    .object({
      pattern: z.string().max(200),
      type: z.enum(['png', 'jpeg', 'webp', 'mp4']),
      scale: z.number().int().min(1).max(3),
      locales: z.array(localeCodeSchema),
    })
    .optional(),
  /** Result of the last export of each file, by record, format and language. */
  files: z
    .record(
      z.string().max(400),
      z.object({
        name: z.string().max(400),
        status: z.enum(['saved', 'failed']),
        /** Hash of the artwork and settings that were exported. */
        revision: z.string().max(64),
        at: z.string().max(40),
      }),
    )
    .optional(),
});
export type Campaign = z.infer<typeof campaignSchema>;
export type CampaignRecord = Campaign['records'][number];
export type CampaignFormat = Campaign['formats'][number];

export const artboardSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    preset: z.string(),
    carousel: z.object({
      id: z.string().min(1).max(128),
      backgroundId: z.string().optional(),
      continuous: z.boolean(),
      safe: z.boolean(),
    }).optional(),
    width: z.number().positive(),
    height: z.number().positive(),
    background: backgroundFillSchema,
    /** Colour variable a solid background follows (1.2). */
    backgroundVariable: z.string().min(1).max(128).optional(),
    layers: z.array(layerSchema).default([]),
    guides: z.array(guideSchema).optional(),
    grid: gridSettingsSchema.optional(),
    layoutGrid: layoutGridSchema.optional(),
    /** Optional scene timing (schema v2). Absent on a static artboard. */
    timing: sceneTimingSchema.optional(),
    /** Camera move of the scene (schema v4). */
    camera: cameraSchema.optional(),
    transfer: boardTransferSchema.optional(),
    campaign: boardCampaignSchema.optional(),
  })
  .superRefine((artboard, ctx) => {
    const sceneDuration = artboard.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
    collectOutOfSceneAnimations(artboard.layers, sceneDuration, ctx);
  });

export const assetRefSchema = z.object({
  id: z.string(),
  kind: z.enum(['raster', 'svg']),
  role: z.enum(['lut', 'subjectMask', 'retouchPatch']).optional(),
  name: z.string(),
  mimeType: z.string(),
  width: z.number().optional(),
  height: z.number().optional(),
  /** Detected subject of a photo; new layers start from it (1.3). */
  focalPoint: z
    .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
    .optional(),
  storageKey: z.string(),
  createdAt: z.string(),
  /** SHA-256 of the file, for finding it again when it goes missing (1.3). */
  hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

export const projectMetadataSchema = z
  .object({
    description: z.string().optional(),
  })
  .passthrough();

/** A glossary entry constrains translation: terms to leave untouched, or a
 * preferred rendering in target locales (plan §13.5). */
export const glossaryEntrySchema = z.object({
  source: z.string().min(1),
  target: z.string().optional(),
  mode: z
    .enum(['do-not-translate', 'preferred-translation'])
    .default('do-not-translate'),
  notes: z.string().optional(),
});

/** Resolved transition duration (ms): `cut` is instant; fade/slide default to
 * {@link DEFAULT_TRANSITION_MS}. Shared by validation and the runtime sequence. */
export function sceneTransitionDurationMs(entry: SceneEntry): number {
  const kind = entry.transition ?? 'cut';
  if (kind === 'cut') return 0;
  return Math.min(entry.transitionDurationMs ?? DEFAULT_TRANSITION_MS, MAX_TRANSITION_MS);
}

const variableNameSchema = z.string().trim().min(1).max(64);
/** Named project variables (1.2). Layers keep resolved values and link to a
 * variable through `variables`; typography variables are the project's
 * typography styles. */
export const colorVariableSchema = z.object({
  id: z.string().min(1).max(128),
  name: variableNameSchema,
  value: hexish,
  transfer: itemTransferSchema.optional(),
});
export type ColorVariable = z.infer<typeof colorVariableSchema>;
export const spacingVariableSchema = z.object({
  id: z.string().min(1).max(128),
  name: variableNameSchema,
  value: z.number().min(0).max(10_000),
  transfer: itemTransferSchema.optional(),
});
export type SpacingVariable = z.infer<typeof spacingVariableSchema>;
export const projectVariablesSchema = z.object({
  colors: z.array(colorVariableSchema).max(COLLECTION_LIMITS.colors).default([]),
  spacing: z.array(spacingVariableSchema).max(COLLECTION_LIMITS.spacing).default([]),
});
export type ProjectVariables = z.infer<typeof projectVariablesSchema>;

/** A reusable group (1.2). Children use group-relative coordinates and their
 * ids are the part keys instances refer to. */
export const componentDefinitionSchema = z.object({
  id: z.string().min(1).max(128),
  name: variableNameSchema,
  w: z.number().positive(),
  h: z.number().positive(),
  layout: autoLayoutSchema.optional(),
  /** Spacing variables the group's layout follows. */
  variables: variableBindingsSchema.optional(),
  children: z.array(layerSchema),
  /** Parts that instances cannot change. */
  fixed: z.array(z.string().min(1).max(128)).max(DOCUMENT_LIMITS.layers).optional(),
  /** The local library entry this component was inserted from. */
  source: z
    .object({
      libraryId: z.string().min(1).max(128),
      version: z.number().int().positive(),
    })
    .optional(),
  transfer: itemTransferSchema.optional(),
});
export type ComponentDefinition = z.infer<typeof componentDefinitionSchema>;

export const projectSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    id: z.string(),
    name: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    contentLocales: z.array(localeCodeSchema).min(1),
    activeContentLocale: localeCodeSchema,
    palette: z.array(hexish).default([]),
    artboards: z.array(artboardSchema).min(1),
    assets: z.array(assetRefSchema).default([]),
    /** Project-wide translation glossary / do-not-translate list (plan §13.5). */
    glossary: z.array(glossaryEntrySchema).default([]),
    /** Typography styles text layers can link to (1.2). */
    typographyStyles: z
      .array(typographyStyleSchema)
      .max(COLLECTION_LIMITS.typographyStyles)
      .optional(),
    /** Colour and spacing variables (1.2). */
    variables: projectVariablesSchema.optional(),
    /** Review checks the author marked as intended (1.2). */
    preflight: z
      .object({
        dismissed: z.array(z.string().max(600)).max(DOCUMENT_LIMITS.layers).default([]),
      })
      .optional(),
    /** Reusable components (1.2). */
    components: z
      .array(componentDefinitionSchema)
      .max(COLLECTION_LIMITS.components)
      .optional(),
    /** Campaigns: templates filled from a table (1.3). */
    campaigns: z
      .array(campaignSchema)
      .max(COLLECTION_LIMITS.campaigns)
      .optional(),
    /** Optional clip-level animation settings (schema v2). Absent on a static
     * project; `fps` defaults to 30 once present. */
    clipSettings: clipSettingsSchema.optional(),
    metadata: projectMetadataSchema.optional(),
  })
  .superRefine((project, ctx) => {
    // Multi-scene clip validation (AN-4.2): scenes must reference existing,
    // unique artboards of matching dimensions, and the whole clip (scene
    // durations + transitions) must fit inside the 60 s limit.
    const scenes = project.clipSettings?.scenes;
    if (!scenes || scenes.length === 0) return;
    const byId = new Map(project.artboards.map((a) => [a.id, a]));
    const seen = new Set<string>();
    let total = 0;
    let firstDims: { w: number; h: number } | undefined;
    scenes.forEach((entry, i) => {
      const artboard = byId.get(entry.artboardId);
      if (!artboard) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `scene ${i} references unknown artboard "${entry.artboardId}"`,
          path: ['clipSettings', 'scenes', i, 'artboardId'],
        });
        return;
      }
      if (seen.has(entry.artboardId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `artboard "${entry.artboardId}" appears in more than one scene`,
          path: ['clipSettings', 'scenes', i, 'artboardId'],
        });
      }
      seen.add(entry.artboardId);
      if (!firstDims) {
        firstDims = { w: artboard.width, h: artboard.height };
      } else if (artboard.width !== firstDims.w || artboard.height !== firstDims.h) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `scene ${i} artboard size ${artboard.width}×${artboard.height} does not match the clip size ${firstDims.w}×${firstDims.h}`,
          path: ['clipSettings', 'scenes', i, 'artboardId'],
        });
      }
      total += artboard.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
      if (i > 0) total += sceneTransitionDurationMs(entry);
    });
    if (total > MAX_CLIP_DURATION_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `clip is ${total}ms, over the ${MAX_CLIP_DURATION_MS}ms limit`,
        path: ['clipSettings', 'scenes'],
      });
    }
  });

export type CalqoProject = z.infer<typeof projectSchema>;
export type CalqoArtboard = z.infer<typeof artboardSchema>;
export type CalqoAssetRef = z.infer<typeof assetRefSchema>;
export type TextLayer = z.infer<typeof textLayerSchema>;
export type ShapeLayer = z.infer<typeof shapeLayerSchema>;
export type ImageLayer = z.infer<typeof imageLayerSchema>;
export type ImageMask = z.infer<typeof imageMaskSchema>;
export type ImageFrame = z.infer<typeof imageFrameSchema>;
export type ImageBackgroundRemoval = z.infer<
  typeof imageBackgroundRemovalSchema
>;
export type ImageBackgroundRemovalPass = z.infer<
  typeof imageBackgroundRemovalPassSchema
>;
export type ImageFilters = NonNullable<ImageLayer['filters']>;
export type SvgLayer = z.infer<typeof svgLayerSchema>;
export type ListLayer = z.infer<typeof listLayerSchema>;
export type ListItem = z.infer<typeof listItemSchema>;
export type ListMarker = z.infer<typeof listMarkerSchema>;
export type BackgroundFill = z.infer<typeof backgroundFillSchema>;
export type Fill = z.infer<typeof fillSchema>;
export type StrokeStyle = z.infer<typeof strokeSchema>;
export type StrokeLook = z.infer<typeof strokeLookSchema>;
export type StickerOutline = z.infer<typeof stickerOutlineSchema>;
export type LayerEffects = z.infer<typeof layerEffectsSchema>;
export type ArrowStyle = z.infer<typeof arrowStyleSchema>;
export type LocaleCode = z.infer<typeof localeCodeSchema>;
export type GlossaryEntry = z.infer<typeof glossaryEntrySchema>;
export type TextOverflowState = z.infer<typeof textOverflowSchema>;
export type TextStyle = z.infer<typeof textStyleSchema>;
export type ShadowStyle = z.infer<typeof shadowSchema>;
