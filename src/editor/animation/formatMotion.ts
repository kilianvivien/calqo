import {
  DEFAULT_SCENE_DURATION_MS,
  MAX_SCENE_DURATION_MS,
  type Camera,
  type CalqoArtboard,
  type LayerAnimation,
  type LocaleCode,
} from '@/lib/schema';
import { readingTime } from '@/editor/themes/motionThemes';
import { readingMs, textOf } from '@/editor/preflight/preflight';
import { flattenLayers, scaleMotion } from '@/editor/utils/layers';
import { matchDeep } from './matchMove';
import { adaptAnimation, formatOffsetScale } from './motionTransfer';
import type { PresetLayerKind } from './presets';

/** The camera of a board in another format: it travels as far, seen from there. */
export function scaleCamera(camera: Camera, scale: number): Camera {
  const pose = (from: Camera['from']) => ({
    ...from,
    x: from.x * scale,
    y: from.y * scale,
    z: from.z * scale,
  });
  return { ...camera, from: pose(camera.from), to: pose(camera.to) };
}

/** The time a scene needs so that every text can be read in every language
 * between its entrance and its exit. */
function neededTime(
  board: CalqoArtboard,
  locales: readonly LocaleCode[],
  animationOf: (id: string) => LayerAnimation | undefined,
  scene: number,
): number {
  let needed = readingTime(board, [...locales]);
  for (const layer of flattenLayers(board.layers)) {
    if (!layer.visible || (layer.type !== 'text' && layer.type !== 'list'))
      continue;
    const longest = Math.max(
      ...locales.map((locale) => readingMs(textOf(layer, locale))),
    );
    const animation = animationOf(layer.id);
    if (animation?.mode !== 'preset') continue;
    const { enter, exit } = animation;
    const hidden =
      (enter ? enter.delay + enter.duration : 0) +
      (exit ? exit.delay + exit.duration : 0);
    // The entrance and the exit grow with the scene.
    const share = 1 - hidden / scene;
    if (share > 0.05) needed = Math.max(needed, longest / share);
  }
  return needed;
}

export interface FormatMotionPlan {
  artboardId: string;
  animations: Map<string, LayerAnimation>;
  duration: number;
  camera?: Camera;
  /** The scene got longer for its texts. */
  longer: boolean;
}

/** Plan giving a board the motion of the same layers on another board. */
export function planFormatMotion(
  source: CalqoArtboard,
  target: CalqoArtboard,
  locales: readonly LocaleCode[],
): FormatMotionPlan | null {
  if (source.id === target.id) return null;
  const pairs = matchDeep(source.layers, target.layers).filter(
    ({ from, to }) => from.animation && !to.locked,
  );
  if (!pairs.length && !source.camera) return null;
  const fromScene = source.timing?.duration ?? DEFAULT_SCENE_DURATION_MS;
  const offsetScale = formatOffsetScale(source, target);
  const adapt = (toScene: number) => {
    const animations = new Map<string, LayerAnimation>();
    for (const { from, to } of pairs) {
      const next = adaptAnimation(from.animation!, {
        fromScene,
        toScene,
        mode: 'fit',
        offsetScale,
        layerKind: to.type as PresetLayerKind,
        layer: to,
      });
      if (next) animations.set(to.id, next);
    }
    return animations;
  };
  const first = adapt(fromScene);
  if (!first.size && !source.camera) return null;
  const needed = neededTime(target, locales, (id) => first.get(id), fromScene);
  const duration = Math.min(
    MAX_SCENE_DURATION_MS,
    Math.max(fromScene, Math.ceil(needed / 100) * 100),
  );
  return {
    artboardId: target.id,
    animations: duration === fromScene ? first : adapt(duration),
    duration,
    longer: duration > fromScene,
    ...(source.camera
      ? { camera: scaleCamera(source.camera, offsetScale) }
      : {}),
  };
}

/** A resized board moves in proportion to its new size. `copy` has the same
 * layers in the same order. */
export function scaleBoardMotion(
  source: CalqoArtboard,
  copy: CalqoArtboard,
): void {
  const scale = formatOffsetScale(source, copy);
  const originals = flattenLayers(source.layers);
  flattenLayers(copy.layers).forEach((layer, i) => {
    const animation = originals[i]?.animation;
    if (!animation) return;
    layer.animation = structuredClone(animation);
    scaleMotion(layer, scale, scale);
  });
  if (source.camera) copy.camera = scaleCamera(source.camera, scale);
}
