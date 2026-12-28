import type { CompiledClip } from '@/editor/animation/types';
import { loopFadeAt } from '@/editor/animation/loopMotion';
import { createClipFrames } from './clipFrames';
import type {
  CapturedFrame,
  FrameSource,
  OffscreenScene,
} from './offscreenScene';

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable for the loop');
  return { canvas, ctx };
}

/** A still copy of a frame. */
export function copyFrame(
  source: FrameSource,
  width: number,
  height: number,
): HTMLCanvasElement {
  const { canvas, ctx } = surface(width, height);
  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

export interface ClipDrawer {
  /** Draw the clip at a time. `capture` then has the frame. */
  draw(tMs: number): Promise<void>;
  /** Always the same canvas. */
  capture(): CapturedFrame;
}

/** Draws the frames of one board, with the fade into the first frame at the end
 * when the clip has one. */
export function createClipDrawer(
  scene: OffscreenScene,
  clip: CompiledClip,
  loopFade: number | undefined,
  /** The board has no background, so what fades out must leave. */
  transparent = false,
): ClipDrawer {
  const frames = createClipFrames(clip);
  const render = async (tMs: number) => {
    frames.apply(scene, tMs);
    await scene.render();
  };
  if (!loopFade) return { draw: render, capture: () => scene.capture() };

  const { width, height } = scene;
  const { canvas, ctx } = surface(width, height);
  let first: HTMLCanvasElement | null = null;
  return {
    async draw(tMs) {
      const alpha = loopFadeAt(tMs, clip.sceneDuration, loopFade);
      if (alpha > 0 && !first) {
        await render(0);
        first = copyFrame(scene.capture().source, width, height);
      }
      await render(tMs);
      ctx.clearRect(0, 0, width, height);
      if (transparent) ctx.globalAlpha = 1 - alpha;
      ctx.drawImage(scene.capture().source, 0, 0, width, height);
      if (alpha > 0 && first) {
        ctx.globalAlpha = alpha;
        if (transparent) ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(first, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.globalAlpha = 1;
    },
    capture: () => ({ width, height, source: canvas }),
  };
}
