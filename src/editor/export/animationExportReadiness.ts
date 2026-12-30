import type { CalqoArtboard } from '@/lib/schema';
import { flattenLayers } from '@/editor/utils/layers';
import type { ImageFormat } from './frames/frame';
import type {
  VideoCapabilities,
  VideoCodecId,
} from '@/lib/adapters/video/VideoExportAdapter';

/**
 * Structured animation-export warnings (plan §6.3 / AN-2.1). The exporter and
 * adapter return **codes + params only**; the UI localizes them (EN + FR
 * catalogs under `export.animWarnings.*`). This mirrors the HTML export's
 * structured-warning model rather than the readiness path's raw strings.
 */

export type AnimExportWarningCode =
  | 'unsupportedCodec'
  | 'softwareEncoding'
  | 'oddDimensionAdjusted'
  | 'imageCaps'
  | 'unsupportedEffect'
  | 'missingAsset'
  | 'memoryFallback'
  | 'cancellation'
  | 'partialOutputCleanup';

export interface AnimExportWarning {
  code: AnimExportWarningCode;
  /** Interpolation params for the localized message (dimensions, names, …). */
  params?: Record<string, string | number>;
}

export function animWarningIdentity(warning: AnimExportWarning): string {
  return `${warning.code}:${JSON.stringify(warning.params ?? {})}`;
}

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

/** True when any layer in the artboard carries an animation block, or the camera
 * moves, or a surface loops. Shared by playback and export. */
export function isArtboardAnimatable(artboard: CalqoArtboard): boolean {
  return (
    !!artboard.camera ||
    flattenLayers(artboard.layers).some((l) => l.animation !== undefined || !!l.space?.surface)
  );
}

// ---------------------------------------------------------------------------
// Limits of animated images
// ---------------------------------------------------------------------------

export const IMAGE_CAPS: Record<
  ImageFormat,
  { maxDurationMs: number; maxLongEdge: number; maxFps: number }
> = {
  gif: { maxDurationMs: 15_000, maxLongEdge: 720, maxFps: 15 },
  webp: { maxDurationMs: 30_000, maxLongEdge: 1080, maxFps: 30 },
  // Exact colors make large files.
  apng: { maxDurationMs: 15_000, maxLongEdge: 720, maxFps: 20 },
};

export interface ImageOutputPlan {
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  frameCount: number;
  /** Set when a limit changed the request (surfaced as an `imageCaps` note). */
  adjusted: boolean;
}

/** Bring a request within the limits of the format, keep the proportions, and
 * say whether anything was reduced. */
export function planImageOutput(
  format: ImageFormat,
  srcWidth: number,
  srcHeight: number,
  srcFps: number,
  srcDurationMs: number,
): ImageOutputPlan {
  const caps = IMAGE_CAPS[format];
  const fps = Math.max(1, Math.min(srcFps, caps.maxFps));
  const durationMs = Math.min(srcDurationMs, caps.maxDurationMs);
  const scale = Math.min(1, caps.maxLongEdge / Math.max(srcWidth, srcHeight));
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
    fps,
    durationMs,
    frameCount: Math.max(1, Math.round((durationMs / 1000) * fps)),
    adjusted: fps !== srcFps || durationMs !== srcDurationMs || scale !== 1,
  };
}

// ---------------------------------------------------------------------------
// Capability → warnings
// ---------------------------------------------------------------------------

/** Whether the requested MP4 codec is usable given probed capabilities. */
export function isCodecUsable(
  capabilities: VideoCapabilities,
  codec: VideoCodecId,
): boolean {
  return capabilities.codecs[codec]?.supported === true;
}

/** Even output dimensions (H.264 requires even width/height) plus a note when a
 * dimension had to grow. */
export function evenDimensions(width: number, height: number): {
  width: number;
  height: number;
  adjusted: boolean;
} {
  const even = (v: number) => (v % 2 === 0 ? v : v + 1);
  const w = even(width);
  const h = even(height);
  return { width: w, height: h, adjusted: w !== width || h !== height };
}

/** Pre-export warnings derived from the requested MP4 config and capabilities:
 * codec fallback, software (non-power-efficient) encoding, and dimension
 * padding. Missing-asset / effect / memory / cancellation warnings are emitted
 * by the frame loop and adapter at run time. */
export function mp4ConfigWarnings(
  capabilities: VideoCapabilities,
  codec: VideoCodecId,
  srcWidth: number,
  srcHeight: number,
): AnimExportWarning[] {
  const warnings: AnimExportWarning[] = [];
  const cap = capabilities.codecs[codec];
  if (!cap?.supported) {
    warnings.push({ code: 'unsupportedCodec', params: { codec } });
  } else if (cap.powerEfficient === false) {
    warnings.push({ code: 'softwareEncoding', params: { codec } });
  }
  const { width, height, adjusted } = evenDimensions(srcWidth, srcHeight);
  if (adjusted) {
    warnings.push({ code: 'oddDimensionAdjusted', params: { width, height } });
  }
  return warnings;
}
