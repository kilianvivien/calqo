import {
  ARTBOARD_PRESET_LIST,
  SCREEN_PRESET_LIST,
  DEFAULT_SCENE_DURATION_MS,
  type CalqoArtboard,
  type CalqoLayer,
  type CalqoProject,
  type LayerAnimation,
  type PresetInstance,
} from '@/lib/schema';
import { isGroupLayer } from '@/editor/utils/layers';
import {
  isEditableMotion,
  motionKeyframeTimes,
  motionPoseAt,
} from '@/editor/animation/keyframes';
import { APP_VERSION } from '@/lib/appInfo';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import { mcpStore } from '@/lib/state/mcpStore';
import { projectRevision } from './executor';
import { describeLayerFeatures } from './layerFeatures';

/** Read-only context handed to MCP agents. Compact by design: geometry, text,
 * and structure — never asset blobs, provider settings, or anything secret. */

/** Properties with a track of their own, times in ms. */
interface PropertySummary {
  prop: string;
  /** A shape is only named: its points would fill the context. */
  keyframes: { tMs: number; value: unknown }[];
}

/** Animation as an agent needs to read it: enough to refine motion in place
 * rather than overwrite it blindly, without dumping the whole track IR. */
type AnimationSummary = { properties?: PropertySummary[] } & (
  | {
      mode: 'preset';
      enter?: PresetInstance;
      emphasis?: PresetInstance;
      exit?: PresetInstance;
    }
  | {
      /** Calqo's compact keyframe lane — editable by hand and by
       * `setLayerMotionKeyframe`. */
      mode: 'keyframes';
      /** Scene-relative pose times, ms. */
      times: number[];
      poses: Array<{ tMs: number } & ReturnType<typeof motionPoseAt>>;
    }
  | {
      /** Raw custom windows that are not a compact lane; replace wholesale
       * with `setLayerCustomWindows`. */
      mode: 'custom';
      windows: Array<{
        start: number;
        duration: number;
        props: string[];
        keyframeCount: number;
      }>;
    }
);

function summarizeAnimation(
  animation: LayerAnimation,
  sceneDurationMs: number,
): AnimationSummary {
  const summary = summarizeMotion(animation, sceneDurationMs);
  if (animation.paint?.length)
    summary.properties = animation.paint.map(({ prop, keyframes }) => ({
      prop,
      keyframes: keyframes.map(({ t, value }) => ({
        tMs: Math.round(t * sceneDurationMs),
        value: prop === 'path' ? 'outline' : value,
      })),
    }));
  return summary;
}

function summarizeMotion(
  animation: LayerAnimation,
  sceneDurationMs: number,
): AnimationSummary {
  if (animation.mode === 'preset') {
    return {
      mode: 'preset',
      ...(animation.enter ? { enter: animation.enter } : {}),
      ...(animation.emphasis ? { emphasis: animation.emphasis } : {}),
      ...(animation.exit ? { exit: animation.exit } : {}),
    };
  }
  // Read the windows before the type guard: narrowing on `isEditableMotion`
  // leaves the negative branch with nothing left of the custom variant.
  const windows = animation.windows;
  if (isEditableMotion(animation, sceneDurationMs)) {
    const times = motionKeyframeTimes(animation, sceneDurationMs);
    return {
      mode: 'keyframes',
      times,
      poses: times.map((tMs) => ({
        tMs,
        ...motionPoseAt(animation, sceneDurationMs, tMs),
      })),
    };
  }
  return {
    mode: 'custom',
    windows: windows.map((window) => ({
      start: window.start,
      duration: window.duration,
      props: window.tracks.map((track) => track.prop),
      keyframeCount: window.tracks[0]?.keyframes.length ?? 0,
    })),
  };
}

interface LayerSummary {
  id: string;
  type: CalqoLayer['type'];
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  /** Present when the layer is translucent. */
  opacity?: number;
  /** Optional 1.0 features: blendMode, layerMask, effects, sticker, filters,
   * textEffects, pathSegments, fillRule, isolated, resizeHints, imageEdits. */
  [feature: string]: unknown;
  visible: boolean;
  locked: boolean;
  /** Per-locale text (text layers) or row texts for the active locale (lists). */
  text?: Record<string, string> | string[];
  shape?: string;
  assetId?: string;
  animation?: AnimationSummary;
  children?: LayerSummary[];
}

function summarizeLayer(
  layer: CalqoLayer,
  activeLocale: string,
  sceneDurationMs: number,
): LayerSummary {
  const summary: LayerSummary = {
    id: layer.id,
    type: layer.type,
    name: layer.name,
    x: Math.round(layer.x),
    y: Math.round(layer.y),
    w: Math.round(layer.w),
    h: Math.round(layer.h),
    rotation: layer.rotation,
    visible: layer.visible,
    locked: layer.locked,
    ...(layer.opacity === 1 ? {} : { opacity: layer.opacity }),
    ...describeLayerFeatures(layer, true),
  };
  if (layer.type === 'text') summary.text = layer.text;
  if (layer.type === 'list') {
    summary.text = layer.items.map((item) => item.text[activeLocale] ?? '');
  }
  if (layer.type === 'chart')
    Object.assign(summary, {
      chart: layer.chart,
      data: layer.data,
      format: layer.format,
      colors: layer.colors,
    });
  if (layer.type === 'shape') summary.shape = layer.shape;
  if (layer.type === 'image' || layer.type === 'svg')
    summary.assetId = layer.assetId;
  if (layer.animation)
    summary.animation = summarizeAnimation(layer.animation, sceneDurationMs);
  if (isGroupLayer(layer)) {
    summary.children = layer.children.map((child) =>
      summarizeLayer(child, activeLocale, sceneDurationMs),
    );
  }
  return summary;
}

function sceneDurationOf(artboard: CalqoArtboard): number {
  return artboard.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
}

function summarizeArtboard(artboard: CalqoArtboard, activeLocale: string) {
  const sceneDurationMs = sceneDurationOf(artboard);
  return {
    id: artboard.id,
    name: artboard.name,
    preset: artboard.preset,
    width: artboard.width,
    height: artboard.height,
    ...(artboard.carousel ? { carousel: artboard.carousel } : {}),
    /** Scene length used by animation; the default applies when unset. */
    sceneDurationMs,
    background:
      artboard.background.type === 'solid'
        ? { type: 'solid' as const, color: artboard.background.color }
        : { type: artboard.background.type },
    layerCount: artboard.layers.length,
    layers: artboard.layers.map((layer) =>
      summarizeLayer(layer, activeLocale, sceneDurationMs),
    ),
  };
}

export function serializeProjectSummary(project: CalqoProject) {
  return {
    id: project.id,
    name: project.name,
    revision: projectRevision(project),
    contentLocales: project.contentLocales,
    activeContentLocale: project.activeContentLocale,
    palette: project.palette,
    /** Clip frame rate and, when the project is a multi-scene clip, its
     * ordered scenes. Absent on a purely static project. */
    clip: project.clipSettings
      ? {
          fps: project.clipSettings.fps,
          ...(project.clipSettings.scenes
            ? { scenes: project.clipSettings.scenes }
            : {}),
        }
      : undefined,
    artboards: project.artboards.map((artboard) =>
      summarizeArtboard(artboard, project.activeContentLocale),
    ),
    assets: project.assets.map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      name: asset.name,
      /** `lut`, `subjectMask` and `retouchPatch` are not pictures to place. */
      ...(asset.role ? { role: asset.role } : {}),
      width: asset.width,
      height: asset.height,
    })),
  };
}

export function serializeAppStatus(boardId = selectionStore.getState().activeArtboardId) {
  const activeProjectId = workspaceStore.getState().activeProjectId;
  const project = activeProjectId
    ? projectStore.getState().projects[activeProjectId]
    : null;
  const mcp = mcpStore.getState();
  const activeArtboard = project
    ? (project.artboards.find(
        (artboard) =>
          artboard.id === boardId,
      ) ?? project.artboards[0])
    : null;
  return {
    app: 'Calqo',
    version: APP_VERSION,
    permissionMode: mcp.settings.permissionMode,
    writeAccess:
      mcp.settings.permissionMode === 'read'
        ? 'denied'
        : mcp.sessionWriteGranted
          ? 'granted'
          : 'requires-approval',
    openProjectIds: Object.keys(projectStore.getState().projects),
    activeProject: project
      ? {
          id: project.id,
          name: project.name,
          revision: projectRevision(project),
          activeContentLocale: project.activeContentLocale,
          activeArtboardId: activeArtboard?.id ?? null,
          selectedLayerIds: selectionStore.getState().selectedLayerIds,
          palette: project.palette,
          clipFps: project.clipSettings?.fps ?? null,
          sceneCount: project.clipSettings?.scenes?.length ?? 0,
          // Include the active canvas in the required first call. Most agents
          // can now preserve/refine existing work without a second resource
          // read; the full-project resource remains available for other boards.
          activeArtboard: activeArtboard
            ? summarizeArtboard(activeArtboard, project.activeContentLocale)
            : null,
          artboards: project.artboards.map((artboard) => ({
            id: artboard.id,
            name: artboard.name,
            preset: artboard.preset,
            width: artboard.width,
            height: artboard.height,
            sceneDurationMs: sceneDurationOf(artboard),
            layerCount: artboard.layers.length,
          })),
        }
      : null,
    next: project
      ? {
          tool: 'calqo_apply_and_preview',
          why: 'Start the first complete edit now; validation and preview are included.',
          baseRevision: projectRevision(project),
        }
      : {
          tool: 'calqo_create_project',
          why: 'No project is open. Create one, then start the first complete edit.',
        },
    workingStyle:
      'Move quickly in substantial batches and usually stop after one or two visual refinements. Describe visible design progress to the user in plain language; keep tool, schema, id, and revision details internal unless troubleshooting.',
    hint: 'The calqo_apply_and_preview description has copyable background, text, shape and edit operations. Add SVG markup with calqo_insert_svg and generated or web images with calqo_insert_image. Use calqo_get_guide only for advanced features or after an error.',
  };
}

export function serializeArtboardPresets() {
  return [...ARTBOARD_PRESET_LIST, ...SCREEN_PRESET_LIST].map((preset) => ({
    id: preset.id,
    name: preset.name,
    width: preset.width,
    height: preset.height,
  }));
}
