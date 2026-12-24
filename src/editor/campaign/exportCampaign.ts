import type { CalqoProject, Campaign } from '@/lib/schema';
import { exportAnimatedVideo } from '@/editor/export/animatedFrameExport';
import { isArtboardAnimatable } from '@/editor/export/animationExportReadiness';
import {
  exportArchive,
  type ArchiveOptions,
  type ArchiveResult,
} from '@/editor/export/exportArchive';
import { exportArtboardRaster } from '@/editor/export/rasterExport';
import {
  fileState,
  manifest,
  revisionOf,
  safeSegment,
  type CampaignFile,
  type FileState,
  type Output,
} from './files';

/** Exports the posts of a campaign. It can stop and go on later, and one
 * failure does not lose the other files (1.3). */

export interface TrackedFile {
  file: CampaignFile;
  revision: string;
  state: FileState;
}

export async function trackFiles(
  project: CalqoProject,
  campaign: Campaign,
  files: CampaignFile[],
  output: Output,
  signal?: AbortSignal,
): Promise<TrackedFile[]> {
  const out: TrackedFile[] = [];
  let rest = performance.now();
  for (const file of files) {
    if (performance.now() - rest > 40) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      rest = performance.now();
    }
    signal?.throwIfAborted();
    const revision = revisionOf(project, file.board, file.locale, output);
    out.push({ file, revision, state: fileState(campaign, file, revision) });
  }
  return out;
}

export type FileResults = NonNullable<Campaign['files']>;

/** Renders one file. Posts without movement have no video. */
async function render(
  project: CalqoProject,
  { board, locale, name }: CampaignFile,
  output: Output,
  signal: AbortSignal,
): Promise<{ name: string; blob: Blob }> {
  if (output.type === 'mp4') {
    if (!isArtboardAnimatable(board))
      throw new Error('This post has no animation to export as a video.');
    const { blob } = await exportAnimatedVideo({
      project,
      artboard: board,
      locale,
      codec: 'h264',
      signal,
    });
    if (!blob) throw new Error('The video has no content.');
    return { name, blob };
  }
  return {
    name,
    blob: await exportArtboardRaster({
      artboard: board,
      locale,
      format: output.type,
      pixelRatio: output.scale,
      transparent: false,
      quality: 0.92,
    }),
  };
}

export async function exportCampaign({
  project,
  campaign,
  output,
  files,
  only,
  signal,
  onProgress,
  onResults,
  savePart,
  renderFile = render,
  ...rest
}: {
  project: CalqoProject;
  campaign: Campaign;
  output: Output;
  /** Every file of the campaign, for the manifest. */
  files: TrackedFile[];
  /** Keys to export now. */
  only: ReadonlySet<string>;
  /** Called when files are safe with the user, or have failed. */
  onResults: (results: FileResults) => void;
  /** Tests replace the renderer. */
  renderFile?: typeof render;
} & Pick<
  ArchiveOptions,
  'signal' | 'onProgress' | 'savePart' | 'partBytes' | 'openSink'
>): Promise<ArchiveResult & { failed: string[] }> {
  const jobs = files.filter(({ file }) => only.has(file.key));
  const results: FileResults = { ...campaign.files };
  const failed: string[] = [];
  const now = () => new Date().toISOString();
  const entry = (
    { file, revision }: TrackedFile,
    status: 'saved' | 'failed',
  ) => ({ name: file.name, status, revision, at: now() });
  const pixels = jobs.reduce(
    (sum, { file }) => sum + file.board.width * file.board.height,
    0,
  );
  const result = await exportArchive({
    ...rest,
    files: jobs.map(
      ({ file }) =>
        () =>
          renderFile(project, file, output, signal),
    ),
    name: `${safeSegment(campaign.name) || 'campaign'}.zip`,
    // A rough half byte per pixel, as for busy photos.
    expectedBytes: (pixels * output.scale ** 2) / 2,
    signal,
    keepPartial: true,
    onProgress,
    savePart,
    onFailed(job, error) {
      console.error(`[Calqo] ${jobs[job].file.name} failed`, error);
      failed.push(jobs[job].file.key);
      const change = { [jobs[job].file.key]: entry(jobs[job], 'failed') };
      Object.assign(results, change);
      onResults(change);
    },
    onSaved(done) {
      const change = Object.fromEntries(
        done.map((job) => [jobs[job].file.key, entry(jobs[job], 'saved')]),
      );
      Object.assign(results, change);
      onResults(change);
    },
    trailer(done) {
      const inside = new Set(done.map((job) => jobs[job].file.key));
      const at = now();
      const next: Campaign = {
        ...campaign,
        files: {
          ...results,
          ...Object.fromEntries(
            files
              .filter(({ file }) => inside.has(file.key))
              .map((item) => [item.file.key, { ...entry(item, 'saved'), at }]),
          ),
        },
      };
      return {
        name: 'manifest.csv',
        blob: manifest(
          next,
          files.map((item) => ({
            ...item,
            state: fileState(next, item.file, item.revision),
          })),
        ),
      };
    },
  });
  return { ...result, failed };
}
