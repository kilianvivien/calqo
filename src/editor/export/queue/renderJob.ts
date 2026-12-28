import { videoExport } from '@/lib/adapters';
import type {
  ExportBatchRecord,
  ExportJobRecord,
} from '@/lib/adapters/exports/ExportQueueAdapter';
import { carouselView } from '@/editor/carousel';
import { exportAnimatedVideo } from '../animatedFrameExport';
import {
  exportAnimatedImage,
  exportAnimatedSceneImage,
} from '../animatedImageExport';
import { exportAnimatedSceneVideo } from '../animatedSceneExport';
import { canExportMotion, MOTION_FORMATS } from './motionFormats';

export interface RenderedJob {
  blob: Blob;
  width: number;
  height: number;
}

/** Draws one file of the queue from the project as it was when asked for. */
export async function renderJob(
  job: ExportJobRecord,
  { project: source }: ExportBatchRecord,
  signal: AbortSignal,
  onFrame: (done: number, total: number) => void,
): Promise<RenderedJob> {
  const { format, locale, transparent } = job;
  const project = {
    ...source,
    artboards: source.artboards.map((board) => carouselView(source, board)),
  };
  const artboard = project.artboards.find(({ id }) => id === job.artboardId);
  if (job.artboardId && !artboard) throw new Error('The artboard is missing.');
  const { codec } = MOTION_FORMATS[format];
  // The probe also decides which encoder is used.
  const capabilities = codec
    ? await videoExport.capabilities({
        width: (artboard ?? project.artboards[0]).width,
        height: (artboard ?? project.artboards[0]).height,
        fps: project.clipSettings?.fps ?? 30,
      })
    : null;
  if (!canExportMotion(format, capabilities))
    throw Object.assign(new Error('This device cannot write this format.'), {
      name: 'UnavailableError',
    });
  const common = {
    project,
    locale,
    signal,
    onProgress: (p: { completedFrames: number; totalFrames: number }) =>
      onFrame(p.completedFrames, p.totalFrames),
  };
  const result = codec
    ? artboard
      ? await exportAnimatedVideo({ ...common, artboard, codec })
      : await exportAnimatedSceneVideo({ ...common, codec })
    : format === 'gif' || format === 'webp' || format === 'apng'
      ? artboard
        ? await exportAnimatedImage({
            ...common,
            artboard,
            format,
            transparent,
          })
        : await exportAnimatedSceneImage({ ...common, format })
      : null;
  if (!result?.blob) throw new Error('The encoder returned no file.');
  return { blob: result.blob, width: result.width, height: result.height };
}
