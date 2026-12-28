import type { VideoCapabilities } from '@/lib/adapters/video/VideoExportAdapter';
import type { ExportJobRecord } from '@/lib/adapters/exports/ExportQueueAdapter';
import type { ImageFormat } from '../frames/frame';

export type MotionFormat = ExportJobRecord['format'];

interface FormatInfo {
  label: string;
  extension: string;
  codec?: 'h264' | 'hevc-alpha' | 'prores-4444';
  /** Can leave out the background, or always does. */
  alpha?: 'optional' | 'always';
}

export const MOTION_FORMATS: Record<MotionFormat, FormatInfo> = {
  mp4: { label: 'MP4', extension: 'mp4', codec: 'h264' },
  gif: { label: 'GIF', extension: 'gif' },
  webp: { label: 'WebP', extension: 'webp', alpha: 'optional' },
  // Sites and apps know animated PNGs by the ordinary ending.
  apng: { label: 'APNG', extension: 'png', alpha: 'optional' },
  hevc: {
    label: 'HEVC',
    extension: 'mov',
    codec: 'hevc-alpha',
    alpha: 'always',
  },
  prores: {
    label: 'ProRes 4444',
    extension: 'mov',
    codec: 'prores-4444',
    alpha: 'always',
  },
};

/** Whether this browser can write an animated image. */
function canEncodeImage(format: ImageFormat): boolean {
  if (format === 'gif') return true;
  if (format === 'apng') return typeof CompressionStream !== 'undefined';
  if (typeof OffscreenCanvas === 'undefined') return false;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  return canvas.toDataURL('image/webp').startsWith('data:image/webp');
}

/** Whether this device can write a format. MP4 counts until it was probed. */
export function canExportMotion(
  format: MotionFormat,
  capabilities: VideoCapabilities | null,
): boolean {
  if (format === 'gif' || format === 'webp' || format === 'apng')
    return canEncodeImage(format);
  const codec = MOTION_FORMATS[format].codec!;
  return capabilities ? capabilities.codecs[codec].supported : format === 'mp4';
}
