import type { CalqoArtboard, CalqoProject, LocaleCode } from '@/lib/schema';
import { compileClipCached } from '@/editor/animation/compiler';
import { canvasTextMetrics } from '@/editor/typography/richText';
import { createClipDrawer } from '@/editor/rendering/loopFade';
import { createSceneRenderer } from '@/editor/rendering/createSceneRenderer';
import type {
  CreateOffscreenScene,
  FrameSource,
} from '@/editor/rendering/offscreenScene';
import { createSceneSequenceRenderer } from '@/editor/rendering/sceneSequenceRenderer';
import { resolveSequence } from '@/editor/animation/sceneSequence';
import {
  planImageOutput,
  type AnimExportWarning,
  type ImageOutputPlan,
} from './animationExportReadiness';
import type { ImageFormat } from './frames/frame';
import { defaultFrameEncoder, type FrameEncoder } from './frames/frameEncoder';

/**
 * Animated images: GIF, WebP and APNG. Draws the frames of a board or of a whole
 * clip, scales them down to the limits of the format, and gives the pixels to an
 * encoder. Cancelling releases the scene and the encoder.
 */

export const IMAGE_MIME: Record<ImageFormat, string> = {
  gif: 'image/gif',
  webp: 'image/webp',
  apng: 'image/apng',
};

export interface ImageExportProgress {
  completedFrames: number;
  totalFrames: number;
  locale: LocaleCode;
}

interface ImageExportOptions {
  project: CalqoProject;
  locale: LocaleCode;
  /** GIF by default. */
  format?: ImageFormat;
  signal?: AbortSignal;
  onProgress?: (progress: ImageExportProgress) => void;
  createEncoder?: () => FrameEncoder;
  /** Tests replace it; it scales a frame down and reads it. */
  sampleFrame?: (
    source: FrameSource,
    width: number,
    height: number,
  ) => Uint8ClampedArray;
}

export interface AnimatedImageExportOptions extends ImageExportOptions {
  artboard: CalqoArtboard;
  /** Leave out the background. WebP and APNG only. */
  transparent?: boolean;
  createScene?: CreateOffscreenScene;
}

export interface SceneImageExportOptions extends ImageExportOptions {
  createRenderer?: typeof createSceneSequenceRenderer;
}

export interface AnimatedImageExportResult {
  blob: Blob;
  byteLength: number;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  warnings: AnimExportWarning[];
}

function sampler() {
  let ctx: CanvasRenderingContext2D | null = null;
  return (source: FrameSource, width: number, height: number) => {
    if (!ctx) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!ctx) throw new Error('2D canvas context unavailable for the image');
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  };
}

/** The frames of a drawing, as one file. */
async function encodeFrames(
  {
    locale,
    format = 'gif',
    signal,
    onProgress,
    createEncoder = defaultFrameEncoder,
    sampleFrame = sampler(),
  }: ImageExportOptions,
  plan: ImageOutputPlan,
  transparent: boolean,
  /** Draws a moment of the clip and returns the picture. */
  draw: (tMs: number) => Promise<FrameSource>,
): Promise<AnimatedImageExportResult> {
  const { width, height, fps, frameCount } = plan;
  const encoder = createEncoder();
  try {
    encoder.init({ format, width, height, fps, transparent });
    for (let i = 0; i < frameCount; i++) {
      signal?.throwIfAborted();
      const source = await draw((i / fps) * 1000);
      await encoder.addFrame(sampleFrame(source, width, height));
      onProgress?.({ completedFrames: i + 1, totalFrames: frameCount, locale });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const bytes = await encoder.finish();
    return {
      blob: new Blob([bytes], { type: IMAGE_MIME[format] }),
      byteLength: bytes.byteLength,
      width,
      height,
      fps,
      frameCount,
      warnings: plan.adjusted
        ? [
            {
              code: 'imageCaps',
              params: {
                format: format === 'webp' ? 'WebP' : format.toUpperCase(),
                width,
                height,
                fps,
                seconds: (plan.durationMs / 1000).toFixed(1),
              },
            },
          ]
        : [],
    };
  } catch (error) {
    encoder.cancel();
    throw error;
  }
}

/** One board. */
export async function exportAnimatedImage(
  options: AnimatedImageExportOptions,
): Promise<AnimatedImageExportResult> {
  const {
    project,
    artboard,
    locale,
    format = 'gif',
    signal,
    createScene = createSceneRenderer,
  } = options;
  const transparent = !!options.transparent && format !== 'gif';
  const fps = project.clipSettings?.fps ?? 30;
  const plan = planImageOutput(
    format,
    artboard.width,
    artboard.height,
    fps,
    artboard.timing?.duration ?? 5_000,
  );
  signal?.throwIfAborted();
  const { clip } = compileClipCached({
    projectId: project.id,
    artboard,
    locale,
    fps,
    textMetrics: canvasTextMetrics(),
  });
  const scene = await createScene({
    artboard,
    locale,
    opaqueBackground: !transparent,
    fragments: clip.fragments,
  });
  try {
    const frames = createClipDrawer(
      scene,
      clip,
      project.clipSettings?.loopFade,
      transparent,
    );
    return await encodeFrames(options, plan, transparent, async (tMs) => {
      await frames.draw(tMs);
      return frames.capture().source;
    });
  } finally {
    scene.dispose();
  }
}

/** All scenes of the clip. */
export async function exportAnimatedSceneImage(
  options: SceneImageExportOptions,
): Promise<AnimatedImageExportResult & { sceneCount: number }> {
  const {
    project,
    locale,
    format = 'gif',
    signal,
    createRenderer = createSceneSequenceRenderer,
  } = options;
  signal?.throwIfAborted();
  const sequence = resolveSequence(project);
  if (!sequence) throw new Error('project has no multi-scene clip to export');
  const plan = planImageOutput(
    format,
    sequence.width,
    sequence.height,
    project.clipSettings?.fps ?? 30,
    sequence.totalMs,
  );
  const renderer = await createRenderer({
    project,
    locale,
    outputWidth: sequence.width,
    outputHeight: sequence.height,
  });
  try {
    const result = await encodeFrames(options, plan, false, async (tMs) => {
      await renderer.renderAt(tMs);
      return renderer.canvas;
    });
    return { ...result, sceneCount: sequence.scenes.length };
  } finally {
    renderer.dispose();
  }
}
