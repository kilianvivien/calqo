import { assertRasterBudget } from '@/lib/schema/budgets';
import type { CalqoProject, LocaleCode } from '@/lib/schema';
import { compileClipCached } from '@/editor/animation/compiler';
import { canvasTextMetrics } from '@/editor/typography/richText';
import { applyEasing } from '@/editor/animation/easing';
import {
  affine,
  boardPlane,
  multiply,
  type Homography,
} from '@/editor/animation/space';
import { paintPlane } from '@/editor/canvas/planePaint';
import { createClipFrames } from './clipFrames';
import { createSceneRenderer } from './createSceneRenderer';
import {
  type CreateOffscreenScene,
  type FrameSource,
  type OffscreenScene,
} from './offscreenScene';
import {
  resolveSequence,
  sampleSequence,
  type ResolvedScene,
  type ResolvedSequence,
} from '@/editor/animation/sceneSequence';

/**
 * Multi-scene sequence renderer (plan AN-4.2). Composites the resolved scene
 * timeline onto one stable output canvas the video/GIF exporters capture from.
 *
 * Memory (§6.3 "reuse/dispose offscreen scenes under a measured budget"): each
 * scene owns a full offscreen Konva stage, so only a bounded number are kept
 * alive — an LRU of size 2, the most a single sampled time can need (a
 * transition renders both its outgoing and incoming scene). Passing a scene
 * boundary evicts and disposes the scene that is no longer reachable.
 *
 * Transition composition: `cut` produces no transition frames (0 ms window);
 * `fade` crossfades the incoming scene over the outgoing; `slide` moves the
 * outgoing off one edge while the incoming enters from the other, tiling exactly
 * so no gap shows. `flip`, `cube` and `stack` draw each board as a plane in space.
 */

/** Injectable 2D compositor so the renderer is unit-testable without a real
 * canvas context (jsdom has none). The default writes to an offscreen canvas. */
export interface SceneCompositor {
  readonly canvas: FrameSource;
  /** Clear/opaque-fill the whole frame. */
  clear(): void;
  /** Draw a scene surface at a horizontal pixel offset and alpha. */
  draw(source: FrameSource, offsetX: number, alpha: number): void;
  /** Draw a scene surface as a plane in space. `plane` places a board of the
   * size of the frame. */
  plane(source: FrameSource, plane: Homography, alpha: number): void;
}

export interface SceneSequenceRendererInput {
  project: CalqoProject;
  locale: LocaleCode;
  /** Even output dimensions (H.264 requires even width/height). */
  outputWidth: number;
  outputHeight: number;
  /** Max offscreen scenes kept alive at once (default 2). */
  memoryBudgetScenes?: number;
  createScene?: CreateOffscreenScene;
  createCompositor?: (width: number, height: number) => SceneCompositor;
}

export interface SceneSequenceRenderer {
  readonly canvas: FrameSource;
  readonly sequence: ResolvedSequence;
  /** Composite the frame at an absolute clip time onto {@link canvas}. */
  renderAt(globalMs: number): Promise<void>;
  /** Number of distinct offscreen scenes currently held (diagnostics/tests). */
  liveSceneCount(): number;
  dispose(): void;
}

interface LoadedScene {
  scene: OffscreenScene;
  frames: ReturnType<typeof createClipFrames>;
}

/** Default compositor backed by a real 2D canvas. */
function defaultCompositor(width: number, height: number): SceneCompositor {
  assertRasterBudget(width, height, 1);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable for scene compositing');
  return {
    canvas,
    clear() {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
    },
    draw(source, offsetX, alpha) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.drawImage(source as CanvasImageSource, offsetX, 0, width, height);
      ctx.restore();
    },
    plane(source, plane, alpha) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      const picture = {
        canvas: source as HTMLCanvasElement,
        width: source.width,
        height: source.height,
      };
      const fit = affine([width / source.width, 0, 0, height / source.height, 0, 0]);
      paintPlane(ctx, picture, multiply(plane, fit));
      ctx.restore();
    },
  };
}

/** Draws one moment of a transition in space. */
function drawInSpace(
  compositor: SceneCompositor,
  kind: 'flip' | 'cube' | 'stack',
  from: FrameSource,
  to: FrameSource,
  progress: number,
  width: number,
  height: number,
): void {
  const at = applyEasing('ease-in-out', progress);
  const plane = (pose: Parameters<typeof boardPlane>[2]) =>
    boardPlane(width, height, pose);
  if (kind === 'flip') {
    const angle = 180 * at;
    // It steps back while it turns, so no edge comes too close.
    const z = -(width / 2) * Math.sin((angle * Math.PI) / 180);
    if (angle < 90) compositor.plane(from, plane({ tiltY: -angle, z }), 1);
    else compositor.plane(to, plane({ tiltY: 180 - angle, z }), 1);
  } else if (kind === 'cube') {
    const depth = width / 2;
    const face = (tiltY: number) => plane({ tiltY, depth, z: -depth });
    // The face that points at the viewer comes last.
    const faces = [
      { source: from, tiltY: -90 * at },
      { source: to, tiltY: 90 * (1 - at) },
    ].sort((a, b) => Math.abs(b.tiltY) - Math.abs(a.tiltY));
    for (const { source, tiltY } of faces)
      compositor.plane(source, face(tiltY), 1);
  } else {
    // The next board lands on the one before, which sinks away.
    compositor.plane(from, plane({ z: -0.35 * width * at }), 1 - 0.7 * at);
    compositor.plane(
      to,
      plane({ y: height * 1.25 * (1 - at), tiltX: -35 * (1 - at) }),
      1,
    );
  }
}

export async function createSceneSequenceRenderer(
  input: SceneSequenceRendererInput,
): Promise<SceneSequenceRenderer> {
  const sequence = resolveSequence(input.project);
  if (!sequence) throw new Error('project has no multi-scene clip to render');

  const {
    project,
    locale,
    outputWidth,
    outputHeight,
    memoryBudgetScenes = 2,
    createScene = createSceneRenderer,
    createCompositor = defaultCompositor,
  } = input;
  const fps = project.clipSettings?.fps ?? 30;
  const compositor = createCompositor(outputWidth, outputHeight);

  // LRU of loaded scenes keyed by artboard id (Map keeps insertion order).
  const loaded = new Map<string, LoadedScene>();

  const ensure = async (scene: ResolvedScene): Promise<LoadedScene> => {
    const existing = loaded.get(scene.artboardId);
    if (existing) {
      // Refresh recency.
      loaded.delete(scene.artboardId);
      loaded.set(scene.artboardId, existing);
      return existing;
    }
    const { clip } = compileClipCached({
      projectId: project.id,
      artboard: scene.artboard,
      locale,
      fps,
      textMetrics: canvasTextMetrics(),
    });
    const offscreen = await createScene({
      artboard: scene.artboard,
      locale,
      outputWidth,
      outputHeight,
      opaqueBackground: true,
      fragments: clip.fragments,
    });
    const entry: LoadedScene = {
      scene: offscreen,
      frames: createClipFrames(clip),
    };
    loaded.set(scene.artboardId, entry);
    while (loaded.size > memoryBudgetScenes) {
      const oldestKey = loaded.keys().next().value as string | undefined;
      if (oldestKey === undefined || oldestKey === scene.artboardId) break;
      loaded.get(oldestKey)?.scene.dispose();
      loaded.delete(oldestKey);
    }
    return entry;
  };

  /** Render one loaded scene at a local time to its own surface. */
  const drawScene = async (
    entry: LoadedScene,
    localMs: number,
  ): Promise<FrameSource> => {
    entry.frames.apply(entry.scene, localMs);
    await entry.scene.render();
    return entry.scene.capture().source;
  };

  return {
    canvas: compositor.canvas,
    sequence,
    async renderAt(globalMs) {
      const sample = sampleSequence(sequence, globalMs);
      if (sample.kind === 'scene') {
        const entry = await ensure(sample.scene);
        const source = await drawScene(entry, sample.localMs);
        compositor.clear();
        compositor.draw(source, 0, 1);
        return;
      }
      // Transition: outgoing at its final frame, incoming at its first.
      const fromEntry = await ensure(sample.from);
      const toEntry = await ensure(sample.to);
      const fromSource = await drawScene(fromEntry, sample.from.durationMs);
      const toSource = await drawScene(toEntry, 0);
      compositor.clear();
      const { kind } = sample.transition;
      if (kind === 'flip' || kind === 'cube' || kind === 'stack') {
        drawInSpace(
          compositor,
          kind,
          fromSource,
          toSource,
          sample.progress,
          outputWidth,
          outputHeight,
        );
      } else if (kind === 'slide') {
        compositor.draw(fromSource, -outputWidth * sample.progress, 1);
        compositor.draw(toSource, outputWidth * (1 - sample.progress), 1);
      } else {
        // fade (and any non-slide): crossfade incoming over outgoing.
        compositor.draw(fromSource, 0, 1);
        compositor.draw(toSource, 0, sample.progress);
      }
    },
    liveSceneCount() {
      return loaded.size;
    },
    dispose() {
      for (const entry of loaded.values()) entry.scene.dispose();
      loaded.clear();
    },
  };
}
