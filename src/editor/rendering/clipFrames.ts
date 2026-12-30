import {
  evaluateClipInto,
  evaluateFragmentsInto,
} from '@/editor/animation/evaluator';
import { paintValuesAt, type PaintValues } from '@/editor/animation/paint';
import type { CompiledClip, WrapperOverride } from '@/editor/animation/types';

/** What a renderer can do with one moment of a clip. */
export interface ClipTarget {
  applyPaint(values: ReadonlyMap<string, PaintValues>): void;
  applyOverrides(overrides: ReadonlyMap<string, WrapperOverride>): void;
  applyFragmentOverrides(
    overrides: ReadonlyMap<string, readonly WrapperOverride[]>,
  ): void;
}

/** Puts a scene at a time of its clip. Keeps its buffers between frames. */
export function createClipFrames(clip: CompiledClip) {
  const overrides = new Map<string, WrapperOverride>();
  const fragments = new Map<string, WrapperOverride[]>();
  const paint = new Map<string, PaintValues>();
  return {
    apply(target: ClipTarget, tMs: number): void {
      if (clip.paint) {
        for (const { layerId, tracks } of clip.paint)
          paint.set(layerId, paintValuesAt(tracks, tMs / clip.sceneDuration));
        target.applyPaint(paint);
      }
      target.applyOverrides(evaluateClipInto(clip, tMs, overrides));
      if (clip.fragments) {
        for (const own of clip.fragments) {
          let buffer = fragments.get(own.layerId);
          if (!buffer) fragments.set(own.layerId, (buffer = []));
          evaluateFragmentsInto(own, tMs, buffer);
        }
        target.applyFragmentOverrides(fragments);
      }
    },
  };
}
