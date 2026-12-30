import { MOTION_PROPS } from '@/editor/animation/keyframes';
import { BASIC_SHAPES, type BasicShape } from '@/editor/animation/morph';
import { PAINT_PROPS } from '@/editor/animation/paint';
import type { TrackProp } from '@/editor/animation/tracks';
import { DESIGN_THEME_IDS, MOTION_THEME_IDS } from '@/editor/themes/catalog';
import { flattenLayers } from '@/editor/utils/layers';
import { z } from 'zod';
import { MAX_SVG_MARKUP_LENGTH } from '@/lib/utils/svg';
import {
  MOTION_INTENSITY,
  MOTION_PACE,
  pathSegmentsSchema,
  cornerRadiiSchema,
  layerRoleSchema,
  polygonSpecSchema,
  textEffectsSchema,
  textRunSchema,
  autoLayoutSchema,
  layoutItemSchema,
  resizeHintsSchema,
  cameraSchema,
  layerSpaceSchema,
  LAYER_DISTANCE,
  imageFiltersSchema,
  layerMaskSchema,
  blendModeSchema,
  ARTBOARD_PRESETS,
  backgroundFillSchema,
  layerSchema,
  listItemSchema,
  listMarkerSchema,
  localeCodeSchema,
  textStyleSchema,
  fillSchema,
  strokeSchema,
  layerEffectsSchema,
  stickerOutlineSchema,
  presetInstanceSchema,
  trackWindowSchema,
  easingSchema,
  gradientFillSchema,
  sceneEntrySchema,
  MIN_SCENE_DURATION_MS,
  MAX_SCENE_DURATION_MS,
  MAX_TRANSITION_MS,
  SCENE_TRANSITION_KINDS,
  type ArtboardPresetId,
  CHART_KINDS,
  chartDataSchema,
  chartFormatSchema,
  chartLayerSchema,
} from '@/lib/schema';

/** Contract between MCP agents and the in-app executor: a batch of
 * command-level operations, never arbitrary project JSON. Mirrors the manual
 * command surface in `projectCommands.ts` so agent edits stay inside the same
 * invariants (undo, autosave, selection) as user edits. */

/** Max operations per `apply_operations` batch. */
export const MAX_OPERATIONS_PER_BATCH = 50;
/** Max layers an agent may leave on one artboard (mirrors the AI template cap
 * spirit, scaled up because agents also edit existing designs). */
export const MAX_LAYERS_PER_ARTBOARD = 100;
/** Max serialized batch payload accepted by the executor, in bytes. */
export const MAX_BATCH_BYTES = 512 * 1024;
/** Largest decoded raster accepted from an agent-generated or fetched image.
 * The encoded data URL is larger, but this is the actual blob size persisted
 * in Calqo. */
export const MAX_AGENT_IMAGE_BYTES = 10 * 1024 * 1024;

const presetIdSchema = z.enum(
  Object.keys(ARTBOARD_PRESETS) as [ArtboardPresetId, ...ArtboardPresetId[]],
);

/** A patch form of an object schema: every field optional and none defaulted.
 * Zod 4 applies a field's default even when it is optional, so a plain
 * `.partial()` would turn `{ fontSize: 96 }` into a full style object and
 * silently reset every other property to its default on update. */
function patchOf<Shape extends z.ZodRawShape>(
  schema: z.ZodObject<Shape>,
): z.ZodType<Partial<z.output<z.ZodObject<Shape>>>> {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    const bare = field instanceof z.ZodDefault ? field.unwrap() : field;
    shape[key] = (bare as z.ZodType).optional();
  }
  return z.object(shape) as unknown as z.ZodType<
    Partial<z.output<z.ZodObject<Shape>>>
  >;
}

/** Field patch for `updateLayer`. Strict so typos fail loudly instead of being
 * silently dropped — agents recover better from a clear validation error. The
 * shape mirrors `LayerPatch` in `src/editor/utils/layers.ts`; type-incompatible
 * fields are ignored by `applyLayerPatch` at apply time. */
export const layerPatchSchema = z
  .object({
    name: z.string().min(1),
    /** What themes take the layer for (1.3); null goes back to automatic. */
    role: layerRoleSchema.nullable(),
    /** Animation themes leave the layer still (1.4). */
    still: z.boolean(),
    /** Its pose in space (1.4); null lays it flat. */
    space: layerSpaceSchema.strict().nullable(),
    /** Inside a group: on its back, which makes the group a card (1.4). */
    back: z.boolean(),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    rotation: z.number(),
    opacity: z.number().min(0).max(1),
    visible: z.boolean(),
    locked: z.boolean(),
    blendMode: blendModeSchema,
    isolated: z.boolean(),
    // Only the editor can create subject assets and record model provenance.
    layerMask: layerMaskSchema
      .refine(
        (mask) => mask.kind !== 'brush' || !mask.subject,
        'Create subject masks in the cutout panel.',
      )
      .nullable(),
    effects: layerEffectsSchema.nullable(),
    sticker: stickerOutlineSchema.nullable(),
    filters: imageFiltersSchema.strict().nullable(),
    // Text / list typography.
    text: z.record(localeCodeSchema, z.string()),
    style: patchOf(textStyleSchema),
    textEffects: textEffectsSchema.nullable(),
    /** Styled ranges per locale (1.2); an empty list clears a locale. */
    runs: z.record(localeCodeSchema, z.array(textRunSchema).max(500)).nullable(),
    // Auto-layout (1.2): on a group, and a child's sizing inside one.
    layout: autoLayoutSchema.nullable(),
    layoutItem: layoutItemSchema.nullable(),
    resizeHints: resizeHintsSchema,
    // Shape fields.
    fill: fillSchema,
    stroke: strokeSchema,
    cornerRadius: z.number().nonnegative(),
    cornerRadii: cornerRadiiSchema.nullable(),
    polygon: polygonSpecSchema.nullable(),
    pathSegments: pathSegmentsSchema,
    fillRule: z.enum(['evenodd', 'nonzero']),
    points: z.array(z.number()).nullable(),
    pointWidths: z.array(z.number().nonnegative()).nullable(),
    tension: z.number(),
    // Image / SVG fields.
    fit: z.enum(['cover', 'contain', 'stretch']),
    color: z.string().nullable(),
    // List fields.
    items: z.array(listItemSchema).min(1),
    marker: patchOf(listMarkerSchema),
    markerGap: z.number(),
    // Chart fields (1.4).
    chart: z.enum(CHART_KINDS),
    data: chartDataSchema,
    format: chartFormatSchema,
    colors: chartLayerSchema.shape.colors,
    max: z.number().positive().max(1e15).nullable(),
    from: z.number().min(-1e15).max(1e15).nullable(),
    showValues: z.boolean(),
    showLabels: z.boolean(),
    showLegend: z.boolean(),
  })
  .partial()
  .strict();

export const addLayerOperationSchema = z
  .object({
    type: z.literal('addLayer'),
    /** Full layer document; agent-provided ids are honoured when unused,
     * otherwise Calqo mints replacements and returns them in `idMap`. */
    layer: layerSchema.refine(
      (layer) =>
        !flattenLayers([layer]).some(
          (item) => item.type === 'image' && item.rasterEdits?.length,
        ),
      'Create raster edits in the image inspector.',
    ).refine(
      (layer) =>
        !flattenLayers([layer]).some(
          (item) =>
            item.layerMask?.kind === 'brush' && item.layerMask.subject,
        ),
      'Create subject masks in the cutout panel.',
    ),
    /** Insertion index in the artboard's top-level z-order (append if omitted). */
    index: z.number().int().nonnegative().optional(),
  })
  .strict();

export const updateLayerOperationSchema = z
  .object({
    type: z.literal('updateLayer'),
    layerId: z.string().min(1),
    patch: layerPatchSchema,
  })
  .strict();

export const deleteLayersOperationSchema = z
  .object({
    type: z.literal('deleteLayers'),
    layerIds: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const reorderLayerOperationSchema = z
  .object({
    type: z.literal('reorderLayer'),
    layerId: z.string().min(1),
    /** Target index among the artboard's top-level layers. */
    toIndex: z.number().int().nonnegative(),
  })
  .strict();

export const groupLayersOperationSchema = z
  .object({
    type: z.literal('groupLayers'),
    layerIds: z.array(z.string().min(1)).min(2),
    name: z.string().min(1).optional(),
  })
  .strict();

export const ungroupLayerOperationSchema = z
  .object({
    type: z.literal('ungroupLayer'),
    layerId: z.string().min(1),
  })
  .strict();

export const addArtboardOperationSchema = z
  .object({
    type: z.literal('addArtboard'),
    preset: presetIdSchema,
    name: z.string().min(1).optional(),
  })
  .strict();

export const setActiveArtboardOperationSchema = z
  .object({
    type: z.literal('setActiveArtboard'),
    artboardId: z.string().min(1),
  })
  .strict();

/** Magic resize: copy an artboard to other formats. Layers reflow with their
 * `resizeHints`, and the source artboard is left as it is. */
export const resizeArtboardOperationSchema = z
  .object({
    type: z.literal('resizeArtboard'),
    /** Formats to create, one new artboard each, after the source. */
    presets: z.array(presetIdSchema).min(1).max(12),
    /** Defaults to the batch artboard. */
    artboardId: z.string().min(1).optional(),
  })
  .strict();

const themeScope = {
  /** Defaults to every artboard of the project. */
  artboardIds: z.array(z.string().min(1)).min(1).max(100).optional(),
};

/** Restyle boards with a built-in design theme. */
export const applyThemeOperationSchema = z
  .object({
    type: z.literal('applyTheme'),
    theme: z.enum(DESIGN_THEME_IDS),
    variant: z.enum(['light', 'dark']).default('light'),
    /** Another arrangement of the theme's own colors. */
    shuffle: z.number().int().min(0).max(20).default(0),
    ...themeScope,
  })
  .strict();

/** Animate boards by role with a built-in animation theme. */
export const applyMotionThemeOperationSchema = z
  .object({
    type: z.literal('applyMotionTheme'),
    theme: z.enum(MOTION_THEME_IDS),
    /** % of the theme's own durations: 50 is twice as fast. */
    pace: z
      .number()
      .min(MOTION_PACE.min)
      .max(MOTION_PACE.max)
      .default(100),
    /** % of the theme's own movement: 50 is half as strong. */
    intensity: z
      .number()
      .min(MOTION_INTENSITY.min)
      .max(MOTION_INTENSITY.max)
      .default(100),
    /** Replace motion set by hand. Ask the user first. */
    replaceCustom: z.boolean().default(false),
    ...themeScope,
  })
  .strict();

/** Group same-size artboards into one carousel, or ungroup with null. */
export const setCarouselOperationSchema = z
  .object({
    type: z.literal('setCarousel'),
    artboardIds: z.array(z.string().min(1)).min(1).max(100),
    carousel: z
      .object({
        /** Stretch the first page's background across all pages. */
        continuous: z.boolean(),
        /** Show the safe margin next to page edges while editing. */
        safe: z.boolean(),
      })
      .strict()
      .nullable(),
  })
  .strict();

/** Replace an artboard's native background. Agents should use this instead of
 * adding a locked, full-artboard shape that obscures normal canvas gestures. */
export const setArtboardBackgroundOperationSchema = z
  .object({
    type: z.literal('setArtboardBackground'),
    background: backgroundFillSchema,
    /** Defaults to the batch artboard. */
    artboardId: z.string().min(1).optional(),
  })
  .strict();

export const addContentLocaleOperationSchema = z
  .object({
    type: z.literal('addContentLocale'),
    locale: localeCodeSchema,
    /** Optionally seed missing text/list values from this locale. */
    copyFrom: localeCodeSchema.optional(),
  })
  .strict();

export const setActiveContentLocaleOperationSchema = z
  .object({
    type: z.literal('setActiveContentLocale'),
    locale: localeCodeSchema,
  })
  .strict();

// --- Animation operations (AN-4.3) ----------------------------------------
// Command-level animation edits, never raw project patches. Each mutates the
// same persisted `animation` / `clipSettings` / artboard `timing` fields the
// inspector commands do, and the executor runs the identical validation
// (`validatePresetAnimation`, `validateSceneSequence`, strict Zod) before
// committing — so agent-authored motion goes through the same gate as a user's.

/** Set, replace, or clear (`preset: null`) one preset slot on a layer. */
export const setLayerPresetOperationSchema = z
  .object({
    type: z.literal('setLayerPreset'),
    layerId: z.string().min(1),
    slot: z.enum(['enter', 'emphasis', 'exit']),
    /** A preset instance, or null to clear this slot. */
    preset: presetInstanceSchema.nullable(),
  })
  .strict();

/** Replace a layer's animation with raw custom track windows (power-user/agent
 * path). Mutually exclusive with preset authoring by construction. */
export const setLayerCustomWindowsOperationSchema = z
  .object({
    type: z.literal('setLayerCustomWindows'),
    layerId: z.string().min(1),
    windows: z.array(trackWindowSchema).min(1),
  })
  .strict();

/** One whole transform pose in Calqo's compact keyframe format. Every field is
 * optional: omitted properties keep the value the layer already shows at that
 * time, so an empty pose inserts an inert keyframe the same way the app's
 * "add keyframe" button does. Ranges are enforced by the animation schema when
 * the pose is committed. */
export const motionPoseSchema = z
  .object({
    /** Horizontal offset from the layer's design position, px. */
    dx: z.number(),
    /** Vertical offset from the layer's design position, px. */
    dy: z.number(),
    scaleX: z.number(),
    scaleY: z.number(),
    /** Degrees, clockwise, about the layer centre. */
    rotation: z.number(),
    opacity: z.number().min(0).max(1),
  })
  .partial()
  .strict();

/** Insert or update one transform pose on a layer's compact keyframe lane —
 * the same format the user's Keyframes tab edits, so agent motion stays
 * editable by hand afterwards. Creates the lane when the layer has no
 * animation yet. */
export const setLayerMotionKeyframeOperationSchema = z
  .object({
    type: z.literal('setLayerMotionKeyframe'),
    layerId: z.string().min(1),
    /** ms from scene start; must fall inside the scene. */
    timeMs: z.number().nonnegative(),
    /** Omit entirely to insert an inert pose at `timeMs`. */
    pose: motionPoseSchema.optional(),
    /** Easing *into* this pose (ignored at t=0). Defaults to ease-in-out. */
    easing: easingSchema.optional(),
  })
  .strict();

/** Remove one intermediate pose from a layer's compact keyframe lane. The two
 * endpoint poses define the scene bounds and cannot be deleted. */
export const deleteLayerMotionKeyframeOperationSchema = z
  .object({
    type: z.literal('deleteLayerMotionKeyframe'),
    layerId: z.string().min(1),
    timeMs: z.number().nonnegative(),
  })
  .strict();

const trackPropSchema = z.enum([...MOTION_PROPS, ...PAINT_PROPS] as [
  TrackProp,
  ...TrackProp[],
]);

/** Set one property at one time, on its own track. Works beside presets and
 * keyframe poses: colors, outlines, masks, photo adjustments, letter spacing,
 * blur and shapes. */
export const setLayerPropertyKeyframeOperationSchema = z
  .object({
    type: z.literal('setLayerPropertyKeyframe'),
    layerId: z.string().min(1),
    prop: trackPropSchema,
    timeMs: z.number().nonnegative(),
    /** A number, a color, a gradient fill or path segments, as the property
     * needs. Omit to hold the value the layer shows at that time. */
    value: z
      .union([z.number(), z.string(), gradientFillSchema, pathSegmentsSchema])
      .optional(),
    /** For `path` only: become a basic shape, or the outline of another layer. */
    morphTo: z
      .union([
        z.object({ shape: z.enum(BASIC_SHAPES as [BasicShape, ...BasicShape[]]) }).strict(),
        z.object({ layerId: z.string().min(1) }).strict(),
      ])
      .optional(),
    easing: easingSchema.optional(),
  })
  .strict()
  .refine(
    (op) => !op.morphTo || (op.prop === 'path' && op.value === undefined),
    'morphTo goes with prop "path" and without a value.',
  );

export const deleteLayerPropertyKeyframeOperationSchema = z
  .object({
    type: z.literal('deleteLayerPropertyKeyframe'),
    layerId: z.string().min(1),
    prop: trackPropSchema,
    timeMs: z.number().nonnegative(),
  })
  .strict();

/** Stop animating one property. */
export const removeLayerPropertyTrackOperationSchema = z
  .object({
    type: z.literal('removeLayerPropertyTrack'),
    layerId: z.string().min(1),
    prop: trackPropSchema,
  })
  .strict();

/** Remove all animation from a layer. */
export const clearLayerAnimationOperationSchema = z
  .object({
    type: z.literal('clearLayerAnimation'),
    layerId: z.string().min(1),
  })
  .strict();

/** Move the camera during a scene (1.4); null keeps it still. */
export const setCameraOperationSchema = z
  .object({
    type: z.literal('setCamera'),
    camera: cameraSchema.omit({ theme: true }).strict().nullable(),
    artboardId: z.string().min(1).optional(),
  })
  .strict();

/** px in front of the board, or behind it when negative (1.4). */
export const setLayerDistanceOperationSchema = z
  .object({
    type: z.literal('setLayerDistance'),
    layerId: z.string().min(1),
    distance: z.number().min(LAYER_DISTANCE.min).max(LAYER_DISTANCE.max),
  })
  .strict();

/** Set the scene (artboard) duration in ms. Defaults to the batch artboard. */
export const setSceneDurationOperationSchema = z
  .object({
    type: z.literal('setSceneDuration'),
    durationMs: z
      .number()
      .min(MIN_SCENE_DURATION_MS)
      .max(MAX_SCENE_DURATION_MS),
    artboardId: z.string().min(1).optional(),
  })
  .strict();

/** Set the clip frame rate. */
export const setClipFpsOperationSchema = z
  .object({
    type: z.literal('setClipFps'),
    fps: z.union([z.literal(24), z.literal(30), z.literal(60)]),
  })
  .strict();

/** Replace the multi-scene clip's ordered scene list (empty clears it). */
export const setClipScenesOperationSchema = z
  .object({
    type: z.literal('setClipScenes'),
    scenes: z.array(sceneEntrySchema),
  })
  .strict();

/** Move the scene at `from` to `to`, keeping the rest in order. */
export const reorderSceneOperationSchema = z
  .object({
    type: z.literal('reorderScene'),
    from: z.number().int().nonnegative(),
    to: z.number().int().nonnegative(),
  })
  .strict();

/** Set the transition (and optional duration) that plays into scene `index`. */
export const setSceneTransitionOperationSchema = z
  .object({
    type: z.literal('setSceneTransition'),
    index: z.number().int().nonnegative(),
    transition: z.enum(SCENE_TRANSITION_KINDS),
    transitionDurationMs: z.number().min(0).max(MAX_TRANSITION_MS).optional(),
  })
  .strict();

export const mcpOperationSchema = z.discriminatedUnion('type', [
  addLayerOperationSchema,
  updateLayerOperationSchema,
  deleteLayersOperationSchema,
  reorderLayerOperationSchema,
  groupLayersOperationSchema,
  ungroupLayerOperationSchema,
  addArtboardOperationSchema,
  resizeArtboardOperationSchema,
  setCarouselOperationSchema,
  applyThemeOperationSchema,
  applyMotionThemeOperationSchema,
  setActiveArtboardOperationSchema,
  setArtboardBackgroundOperationSchema,
  addContentLocaleOperationSchema,
  setActiveContentLocaleOperationSchema,
  setLayerPresetOperationSchema,
  setLayerCustomWindowsOperationSchema,
  setLayerMotionKeyframeOperationSchema,
  deleteLayerMotionKeyframeOperationSchema,
  setLayerPropertyKeyframeOperationSchema,
  deleteLayerPropertyKeyframeOperationSchema,
  removeLayerPropertyTrackOperationSchema,
  clearLayerAnimationOperationSchema,
  setCameraOperationSchema,
  setLayerDistanceOperationSchema,
  setSceneDurationOperationSchema,
  setClipFpsOperationSchema,
  setClipScenesOperationSchema,
  reorderSceneOperationSchema,
  setSceneTransitionOperationSchema,
]);

export const applyOperationsInputSchema = z
  .object({
    /** Defaults to the active project. */
    projectId: z.string().min(1).optional(),
    /** Defaults to the active artboard. */
    artboardId: z.string().min(1).optional(),
    /** The `revision` the agent last read; rejected when stale. */
    baseRevision: z.string().min(1).optional(),
    operations: z.array(mcpOperationSchema).min(1).max(MAX_OPERATIONS_PER_BATCH),
  })
  .strict();

export const createProjectInputSchema = z
  .object({
    name: z.string().min(1).max(120).optional(),
    preset: presetIdSchema.optional(),
    locale: localeCodeSchema.optional(),
  })
  .strict();

export const getPreviewInputSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    artboardId: z.string().min(1).optional(),
  })
  .strict();

/** An agent-supplied raster plus its initial placement. Agents obtain the bytes
 * from their own image-generation or web capability; Calqo never receives
 * provider credentials and never fetches an arbitrary remote URL. */
export const insertImageInputSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    artboardId: z.string().min(1).optional(),
    baseRevision: z.string().min(1).optional(),
    /** A base64 data URL using one of the supported raster MIME types. */
    dataUrl: z
      .string()
      .min(1)
      .max(Math.ceil((MAX_AGENT_IMAGE_BYTES * 4) / 3) + 128),
    name: z.string().trim().min(1).max(120).optional(),
    /** Placement defaults to the full artboard when omitted. */
    x: z.number().optional(),
    y: z.number().optional(),
    w: z.number().positive().optional(),
    h: z.number().positive().optional(),
    fit: z.enum(['cover', 'contain', 'stretch']).optional(),
  })
  .strict();

/** Agent-supplied SVG markup placed as one svg layer. Calqo sanitizes the
 * markup the same way as an uploaded file before storing it. */
export const insertSvgInputSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    artboardId: z.string().min(1).optional(),
    baseRevision: z.string().min(1).optional(),
    svg: z.string().min(1).max(MAX_SVG_MARKUP_LENGTH),
    name: z.string().trim().min(1).max(120).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    w: z.number().positive().optional(),
    h: z.number().positive().optional(),
    color: z.string().min(1).max(64).optional(),
  })
  .strict();

export type McpMotionPose = z.infer<typeof motionPoseSchema>;
export type McpOperation = z.infer<typeof mcpOperationSchema>;
export type ApplyOperationsInput = z.infer<typeof applyOperationsInputSchema>;
export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;
export type GetPreviewInput = z.infer<typeof getPreviewInputSchema>;
export type InsertImageInput = z.infer<typeof insertImageInputSchema>;
export type InsertSvgInput = z.infer<typeof insertSvgInputSchema>;
export type AgentImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp';

/** Structured error codes agents can branch on (plan §3.3). */
export type McpErrorCode =
  | 'PERMISSION_DENIED'
  | 'PROJECT_NOT_FOUND'
  | 'ARTBOARD_NOT_FOUND'
  | 'LAYER_NOT_FOUND'
  | 'REVISION_MISMATCH'
  | 'VALIDATION_FAILED'
  | 'UNSUPPORTED_OPERATION'
  | 'EXPORT_FAILED'
  | 'APP_NOT_READY'
  | 'INTERNAL_ERROR';

export interface McpErrorPayload {
  code: McpErrorCode;
  message: string;
  /** Whether the agent can plausibly fix the call and retry. */
  recoverable: boolean;
  details?: unknown;
}

export class McpOperationError extends Error {
  readonly payload: McpErrorPayload;

  constructor(payload: McpErrorPayload) {
    super(payload.message);
    this.name = 'McpOperationError';
    this.payload = payload;
  }
}

export interface ApplyOperationsResult {
  ok: true;
  projectId: string;
  artboardId: string;
  /** New revision after the batch (the project's `updatedAt`). */
  revision: string;
  changedLayerIds: string[];
  /** Agent-supplied id → id Calqo actually minted (collisions only). */
  idMap: Record<string, string>;
  /** Artboards this batch created, in order. Absent when there are none. */
  createdArtboardIds?: string[];
  warnings: string[];
}
