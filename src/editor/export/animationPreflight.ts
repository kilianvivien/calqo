import type { CalqoArtboard, CalqoLayer } from '@/lib/schema';
import { compileClip } from '@/editor/animation/compiler';
import { GIF_CAPS } from './animationExportReadiness';
import { rasterReasonForLayer } from './htmlLayoutExport';

/**
 * Static checks run before an animated export (roadmap 1.2, Phase 1 §3). They
 * read the document only — nothing is rendered — so the dialog can show them
 * as soon as a format is picked. `blocking` issues lose motion in the chosen
 * format: the dialog offers a format that keeps it, or asks the author to
 * accept the named fallback explicitly. Notes are shown but never block.
 */

export type AnimExportFormat = 'mp4' | 'gif' | 'html';

export type AnimPreflightCode =
  | 'gifTooLong'
  | 'gifFrameRate'
  | 'htmlMotionFlattened'
  | 'timingConflict';

export interface AnimPreflightIssue {
  code: AnimPreflightCode;
  /** Formats the issue affects. */
  formats: AnimExportFormat[];
  blocking: boolean;
  /** A format that keeps the motion, when one exists. */
  suggest?: AnimExportFormat;
  layerName?: string;
  params?: Record<string, string | number>;
}

function walk(
  layers: CalqoLayer[],
  visit: (layer: CalqoLayer, rasterAncestor: boolean) => void,
  rasterAncestor = false,
): void {
  for (const layer of layers) {
    if (!layer.visible) continue;
    visit(layer, rasterAncestor);
    if (layer.type === 'group') {
      walk(
        layer.children,
        visit,
        rasterAncestor || rasterReasonForLayer(layer) !== null,
      );
    }
  }
}

export function animationPreflight(
  artboard: CalqoArtboard,
  fps: number,
): AnimPreflightIssue[] {
  const issues: AnimPreflightIssue[] = [];
  const duration = artboard.timing?.duration ?? 5000;
  let animated = false;

  walk(artboard.layers, (layer, rasterAncestor) => {
    if (!layer.animation) return;
    animated = true;
    if (rasterAncestor) {
      issues.push({
        code: 'htmlMotionFlattened',
        formats: ['html'],
        blocking: true,
        suggest: 'mp4',
        layerName: layer.name,
      });
    }
  });

  if (!animated) return issues;

  if (duration > GIF_CAPS.maxDurationMs) {
    issues.push({
      code: 'gifTooLong',
      formats: ['gif'],
      blocking: true,
      suggest: 'mp4',
      params: {
        seconds: (duration / 1000).toFixed(1),
        max: GIF_CAPS.maxDurationMs / 1000,
      },
    });
  }
  if (fps > GIF_CAPS.maxFps) {
    issues.push({
      code: 'gifFrameRate',
      formats: ['gif'],
      blocking: false,
      suggest: 'mp4',
      params: { fps, max: GIF_CAPS.maxFps },
    });
  }

  const { issues: compileIssues } = compileClip({
    projectId: 'preflight',
    artboard,
    locale: 'en',
    fps,
  });
  const names = new Map<string, string>();
  walk(artboard.layers, (layer) => names.set(layer.id, layer.name));
  for (const issue of compileIssues) {
    issues.push({
      code: 'timingConflict',
      formats: ['mp4', 'gif', 'html'],
      blocking: false,
      layerName: names.get(issue.layerId) ?? issue.layerId,
    });
  }

  const seen = new Set<string>();
  return issues.filter((issue) => {
    const id = `${issue.code}:${issue.layerName ?? ''}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function preflightForFormat(
  issues: AnimPreflightIssue[],
  format: AnimExportFormat,
): AnimPreflightIssue[] {
  return issues.filter((issue) => issue.formats.includes(format));
}
