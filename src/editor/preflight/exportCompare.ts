import type { CalqoArtboard } from '@/lib/schema';
import { defaultBitrate } from '@/lib/adapters/video/webCodecsVideoExportAdapter';
import { IMAGE_CAPS } from '@/editor/export/animationExportReadiness';
import type { RasterExportOptions } from '@/editor/export/rasterExport';

/** Compare export settings for one artboard (1.2, Phase 5). Still formats
 * are encoded for real, so sizes are exact and the images can be compared;
 * animated formats get an estimate from the encoder's bitrate policy. */

export interface StillSetting {
  id: string;
  format: 'png' | 'jpeg' | 'webp';
  quality?: number;
  pixelRatio: number;
}

export const STILL_SETTINGS: StillSetting[] = [
  { id: 'png-1x', format: 'png', pixelRatio: 1 },
  { id: 'png-2x', format: 'png', pixelRatio: 2 },
  { id: 'jpeg-92', format: 'jpeg', quality: 0.92, pixelRatio: 1 },
  { id: 'jpeg-75', format: 'jpeg', quality: 0.75, pixelRatio: 1 },
  { id: 'webp-90', format: 'webp', quality: 0.9, pixelRatio: 1 },
  { id: 'webp-70', format: 'webp', quality: 0.7, pixelRatio: 1 },
];

export interface StillResult {
  setting: StillSetting;
  bytes: number;
  width: number;
  height: number;
  blob: Blob;
}

export async function compareStillExports(
  artboard: CalqoArtboard,
  locale: string,
  render: (options: RasterExportOptions) => Promise<Blob>,
  settings: StillSetting[] = STILL_SETTINGS,
): Promise<StillResult[]> {
  const out: StillResult[] = [];
  for (const setting of settings) {
    const blob = await render({
      artboard,
      locale,
      format: setting.format,
      quality: setting.quality,
      pixelRatio: setting.pixelRatio,
      transparent: false,
    });
    out.push({
      setting,
      bytes: blob.size,
      width: Math.round(artboard.width * setting.pixelRatio),
      height: Math.round(artboard.height * setting.pixelRatio),
      blob,
    });
  }
  return out;
}

export interface MotionEstimate {
  id: 'mp4-h264' | 'mp4-h265' | 'gif';
  width: number;
  height: number;
  /** Estimated bytes. */
  bytes: number;
}

/** Estimated sizes for animated exports of an artboard. */
export function estimateMotionExports(
  artboard: Pick<CalqoArtboard, 'width' | 'height' | 'timing'>,
  fps = 30,
): MotionEstimate[] {
  const seconds = (artboard.timing?.duration ?? 5000) / 1000;
  const { width, height } = artboard;
  const video = (codec: 'h264' | 'h265') => ({
    id: `mp4-${codec}` as const,
    width,
    height,
    bytes: Math.round((defaultBitrate(codec, width, height) * seconds) / 8),
  });
  const scale = Math.min(1, IMAGE_CAPS.gif.maxLongEdge / Math.max(width, height));
  const gw = Math.round(width * scale);
  const gh = Math.round(height * scale);
  const frames = Math.ceil(seconds * Math.min(fps, IMAGE_CAPS.gif.maxFps));
  // Palette GIF frames compress to roughly a third of a byte per pixel on
  // typical social graphics; the first frame costs about a full byte.
  const gif = Math.round(gw * gh * (1 + (frames - 1) * 0.35));
  return [video('h264'), video('h265'), { id: 'gif', width: gw, height: gh, bytes: gif }];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
