import type { CalqoArtboard, CalqoProject, LocaleCode } from '@/lib/schema';
import { compileClipCached } from '@/editor/animation/compiler';
import { canvasTextMetrics } from '@/editor/typography/richText';
import { createClipDrawer, type ClipDrawer } from '@/editor/rendering/loopFade';
import { createSceneRenderer } from '@/editor/rendering/createSceneRenderer';
import type { CreateOffscreenScene } from '@/editor/rendering/offscreenScene';
import {
  planGifOutput,
  type AnimExportWarning,
  type GifOutputPlan,
} from '../animationExportReadiness';
import {
  createGifStream,
  joinGifFrames,
  type GifStreamOptions,
} from './gifEncode';
import type { GifWorkerRequest, GifWorkerResponse } from './gifWorkerProtocol';

/**
 * GIF export orchestrator (plan §6.3 / AN-2.4). Renders capped frames through
 * the reusable offscreen scene, downscales each to the GIF plan size, and feeds
 * RGBA to an encoder — the dedicated worker in the browser, an inline encoder in
 * tests / no-Worker runtimes. Hard caps (duration/size/fps) come from
 * {@link planGifOutput}. One `AbortSignal` threads through; cancel releases the
 * scene and encoder.
 */

export interface GifExportProgress {
  completedFrames: number;
  totalFrames: number;
  locale: LocaleCode;
}

/** A minimal, injectable encoder client so tests can drive the loop without a
 * real Worker/canvas. */
export interface GifEncoderClient {
  init(width: number, height: number, frameDelayMs: number, repeat?: number): void;
  /** Resolves once the encoder is ready for more (backpressure). */
  addFrame(rgba: Uint8ClampedArray): Promise<void>;
  finish(): Promise<Uint8Array>;
  cancel(): void;
}

export interface AnimatedGifExportOptions {
  project: CalqoProject;
  artboard: CalqoArtboard;
  locale: LocaleCode;
  signal?: AbortSignal;
  onProgress?: (progress: GifExportProgress) => void;
  createScene?: CreateOffscreenScene;
  createEncoder?: () => GifEncoderClient;
  /** Injectable pixel sampler (tests); defaults to a downscale 2D canvas. */
  sampleFrame?: (scene: Pick<ClipDrawer, 'capture'>, plan: GifOutputPlan) => Uint8ClampedArray;
}

export interface AnimatedGifExportResult {
  blob: Blob;
  byteLength: number;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  warnings: AnimExportWarning[];
}

function fps(project: CalqoProject): 24 | 30 | 60 {
  return project.clipSettings?.fps ?? 30;
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// --- Encoders --------------------------------------------------------------

/** Inline encoder — runs the pure stream on the calling thread. Used in tests
 * and where `Worker` is unavailable. */
export function createInlineGifEncoder(): GifEncoderClient {
  let stream: ReturnType<typeof createGifStream> | null = null;
  return {
    init(width, height, frameDelayMs, repeat) {
      stream = createGifStream({ width, height, frameDelayMs, repeat });
    },
    async addFrame(rgba) {
      if (!stream) throw new Error('gif encoder not initialized');
      stream.addFrame(rgba);
    },
    async finish() {
      if (!stream) throw new Error('gif encoder not initialized');
      const bytes = stream.finish();
      stream = null;
      return bytes;
    },
    cancel() {
      stream = null;
    },
  };
}

/** At most this many threads, leaving one for drawing the frames. */
const gifWorkerCount = () =>
  Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));

/** Encodes frames on several workers at once. `addFrame` waits while every
 * worker has a frame and another one queued, so few frames are in memory. */
export function createWorkerGifEncoder(
  count = gifWorkerCount(),
): GifEncoderClient {
  const workers = Array.from(
    { length: count },
    () =>
      new Worker(new URL('./gifWorker.ts', import.meta.url), {
        type: 'module',
      }),
  );
  const parts: Uint8Array[] = [];
  let options: GifStreamOptions | null = null;
  let sent = 0;
  let received = 0;
  let failure: Error | null = null;
  let wake: (() => void) | null = null;

  const stop = () => workers.forEach((worker) => worker.terminate());
  const fail = (message: string) => {
    failure ??= new Error(message);
    wake?.();
  };
  for (const worker of workers) {
    worker.onmessage = ({ data }: MessageEvent<GifWorkerResponse>) => {
      if ('error' in data) return fail(data.error);
      parts[data.index] = new Uint8Array(data.bytes);
      received += 1;
      wake?.();
    };
    worker.onerror = (event) => fail(event.message || 'GIF worker failed');
  }
  const waitUntilPending = async (most: number) => {
    while (!failure && sent - received > most)
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    if (failure) throw failure;
  };

  return {
    init(width, height, frameDelayMs, repeat) {
      options = { width, height, frameDelayMs, repeat };
    },
    async addFrame(rgba) {
      if (!options) throw new Error('gif encoder not initialized');
      if (failure) throw failure;
      const { buffer } = rgba.slice();
      const request: GifWorkerRequest = { index: sent, options, data: buffer };
      workers[sent % count].postMessage(request, [buffer]);
      sent += 1;
      await waitUntilPending(count * 2 - 1);
    },
    async finish() {
      try {
        await waitUntilPending(0);
        return joinGifFrames(parts);
      } finally {
        stop();
      }
    },
    cancel: stop,
  };
}

export function defaultGifEncoder(): GifEncoderClient {
  return typeof Worker !== 'undefined'
    ? createWorkerGifEncoder()
    : createInlineGifEncoder();
}

// --- Pixel sampling --------------------------------------------------------

/** Downscale the scene's current frame into a plan-sized RGBA buffer. */
function downscaleSampler(): (
  scene: Pick<ClipDrawer, 'capture'>,
  plan: GifOutputPlan,
) => Uint8ClampedArray {
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  return (scene, plan) => {
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = plan.width;
      canvas.height = plan.height;
      ctx = canvas.getContext('2d');
    }
    if (!ctx) throw new Error('2D canvas context unavailable for GIF downscale');
    const frame = scene.capture();
    ctx.clearRect(0, 0, plan.width, plan.height);
    ctx.drawImage(frame.source, 0, 0, plan.width, plan.height);
    return ctx.getImageData(0, 0, plan.width, plan.height).data;
  };
}

// --- Orchestrator ----------------------------------------------------------

export async function exportAnimatedGif(
  options: AnimatedGifExportOptions,
): Promise<AnimatedGifExportResult> {
  const {
    project,
    artboard,
    locale,
    signal,
    onProgress,
    createScene = createSceneRenderer,
    createEncoder = defaultGifEncoder,
    sampleFrame = downscaleSampler(),
  } = options;

  const framesPerSecond = fps(project);
  const sceneDurationMs = artboard.timing?.duration ?? 5_000;
  const plan = planGifOutput(
    artboard.width,
    artboard.height,
    framesPerSecond,
    sceneDurationMs,
  );

  const throwIfAborted = () => {
    if (signal?.aborted) throw new DOMException('Export aborted', 'AbortError');
  };
  throwIfAborted();

  const { clip } = compileClipCached({
    projectId: project.id,
    artboard,
    locale,
    fps: framesPerSecond,
    textMetrics: canvasTextMetrics(),
  });

  const scene = await createScene({
    artboard,
    locale,
    opaqueBackground: true,
    fragments: clip.fragments,
  });
  const encoder = createEncoder();
  const frames = createClipDrawer(scene, clip, project.clipSettings?.loopFade);

  try {
    encoder.init(plan.width, plan.height, plan.frameDelayMs);
    for (let i = 0; i < plan.frameCount; i++) {
      throwIfAborted();
      const tMs = (i / plan.fps) * 1000;
      await frames.draw(tMs);
      await encoder.addFrame(sampleFrame(frames, plan));
      onProgress?.({ completedFrames: i + 1, totalFrames: plan.frameCount, locale });
      await yieldToMain();
    }
    const bytes = await encoder.finish();
    // Copy into a fresh ArrayBuffer so the Blob owns contiguous bytes.
    const blob = new Blob([bytes.slice()], { type: 'image/gif' });
    const warnings: AnimExportWarning[] = [];
    if (plan.adjusted) {
      warnings.push({
        code: 'gifCaps',
        params: {
          width: plan.width,
          height: plan.height,
          fps: plan.fps,
          seconds: (plan.durationMs / 1000).toFixed(1),
        },
      });
    }
    return {
      blob,
      byteLength: bytes.byteLength,
      width: plan.width,
      height: plan.height,
      fps: plan.fps,
      frameCount: plan.frameCount,
      warnings,
    };
  } catch (error) {
    encoder.cancel();
    throw error;
  } finally {
    scene.dispose();
  }
}
