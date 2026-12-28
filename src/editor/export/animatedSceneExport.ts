import type { CalqoProject, LocaleCode } from '@/lib/schema';
import {
  createSceneSequenceRenderer,
  type SceneSequenceRenderer,
} from '@/editor/rendering/sceneSequenceRenderer';
import { resolveSequence, sampleSequence } from '@/editor/animation/sceneSequence';
import { videoExport } from '@/lib/adapters';
import type {
  VideoCodecId,
  VideoExportAdapter,
  VideoSink,
} from '@/lib/adapters/video/VideoExportAdapter';
import { evenDimensions, type AnimExportWarning } from './animationExportReadiness';
import { frameCountFor, frameTimestampMicros } from './animatedFrameExport';

/**
 * Multi-scene ("clip") export (plan AN-4.2). Composes an ordered set of
 * artboards — each compiled independently, joined by cut/fade/slide transitions
 * — into one MP4. Frames are sampled from the {@link SceneSequenceRenderer}
 * by absolute clip time on integer frame indices (no cumulative float drift).
 * One `AbortSignal` threads through; on cancel/error the session/encoder is
 * cancelled and the renderer disposed, so no partial output or leaked stage
 * survives. Per-scene progress lets the UI show "scene x / N".
 */

export type SceneExportPhase = 'preparing' | 'rendering' | 'finalizing';

export interface SceneExportProgress {
  phase: SceneExportPhase;
  completedFrames: number;
  totalFrames: number;
  /** 0-based index of the scene active at the current frame. */
  sceneIndex: number;
  sceneCount: number;
  locale: LocaleCode;
}

type CreateRenderer = typeof createSceneSequenceRenderer;

export interface SceneVideoExportOptions {
  project: CalqoProject;
  locale: LocaleCode;
  codec: VideoCodecId;
  bitrate?: number;
  sink?: VideoSink;
  signal?: AbortSignal;
  onProgress?: (progress: SceneExportProgress) => void;
  adapter?: VideoExportAdapter;
  createRenderer?: CreateRenderer;
}

export interface SceneVideoExportResult {
  blob?: Blob;
  streamed: boolean;
  byteLength: number;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  sceneCount: number;
  warnings: AnimExportWarning[];
}

const YIELD_EVERY_FRAMES = 4;

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function fpsOf(project: CalqoProject): 24 | 30 | 60 {
  return project.clipSettings?.fps ?? 30;
}

function activeSceneIndex(renderer: SceneSequenceRenderer, globalMs: number): number {
  const sample = sampleSequence(renderer.sequence, globalMs);
  return sample.kind === 'scene' ? sample.scene.index : sample.to.index;
}

/** Render + encode a multi-scene clip at one locale to an MP4. */
export async function exportAnimatedSceneVideo(
  options: SceneVideoExportOptions,
): Promise<SceneVideoExportResult> {
  const {
    project,
    locale,
    codec,
    bitrate,
    signal,
    onProgress,
    adapter = videoExport,
    createRenderer = createSceneSequenceRenderer,
    sink = { kind: 'buffer' } as VideoSink,
  } = options;

  const fps = fpsOf(project);
  const throwIfAborted = () => {
    if (signal?.aborted) throw new DOMException('Export aborted', 'AbortError');
  };

  onProgress?.({ phase: 'preparing', completedFrames: 0, totalFrames: 0, sceneIndex: 0, sceneCount: 0, locale });
  throwIfAborted();

  const sequence = resolveSequence(project);
  if (!sequence) throw new Error('project has no multi-scene clip to export');
  const { width, height } = evenDimensions(sequence.width, sequence.height);
  const sceneCount = sequence.scenes.length;
  const totalFrames = frameCountFor(sequence.totalMs, fps);
  const frameDurationUs = Math.round(1_000_000 / fps);

  const scene = await createRenderer({ project, locale, outputWidth: width, outputHeight: height });

  let session: Awaited<ReturnType<VideoExportAdapter['begin']>> | null = null;
  try {
    session = await adapter.begin({
      codec,
      width,
      height,
      fps,
      bitrate,
      canvas: scene.canvas,
      sink,
      signal,
    });

    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted();
      const globalMs = (i / fps) * 1000;
      await scene.renderAt(globalMs);
      await session.addFrame(frameTimestampMicros(i, fps), frameDurationUs);
      onProgress?.({
        phase: 'rendering',
        completedFrames: i + 1,
        totalFrames,
        sceneIndex: activeSceneIndex(scene, globalMs),
        sceneCount,
        locale,
      });
      if ((i + 1) % YIELD_EVERY_FRAMES === 0) await yieldToMain();
    }

    onProgress?.({ phase: 'finalizing', completedFrames: totalFrames, totalFrames, sceneIndex: sceneCount - 1, sceneCount, locale });
    const result = await session.finalize();
    return {
      blob: result.blob,
      streamed: result.streamed,
      byteLength: result.byteLength,
      width,
      height,
      fps,
      frameCount: totalFrames,
      sceneCount,
      warnings: [],
    };
  } catch (error) {
    await session?.cancel();
    throw error;
  } finally {
    scene.dispose();
  }
}
