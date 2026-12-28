import { useEffect, useRef, useState } from 'react';
import { createSceneSequenceRenderer } from '@/editor/rendering/sceneSequenceRenderer';
import { resolveSequence } from '@/editor/animation/sceneSequence';
import type { CalqoProject } from '@/lib/schema';

/** Building every scene again takes a moment, so wait for a pause in editing. */
const SETTLE_MS = 400;
/** A display rarely shows more, and each frame stays quick to draw. */
const MAX_EDGE = 1920;

const even = (value: number) => Math.max(2, 2 * Math.round(value / 2));

/** The boards of a clip with their transitions, drawn as in an export. */
export function ClipView({
  project,
  maxWidth,
  maxHeight,
  time,
}: {
  project: CalqoProject;
  maxWidth: number;
  maxHeight: number;
  time: () => number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(project);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(project), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [project]);
  const now = useRef(time);
  now.current = time;

  const { width = 1, height = 1 } = resolveSequence(shown) ?? {};
  const scale = Math.min(maxWidth / width, maxHeight / height);
  const box = { width: width * scale, height: height * scale };
  const density = Math.min(
    scale * window.devicePixelRatio,
    MAX_EDGE / Math.max(width, height),
  );
  const outputWidth = even(width * density);
  const outputHeight = even(height * density);

  useEffect(() => {
    let ended = false;
    void (async () => {
      const renderer = await createSceneSequenceRenderer({
        project: shown,
        locale: shown.activeContentLocale,
        outputWidth,
        outputHeight,
        memoryBudgetScenes: 4,
      });
      const canvas = renderer.canvas as HTMLCanvasElement;
      canvas.style.cssText = 'width:100%;height:100%;display:block';
      let drawn = -1;
      try {
        while (!ended) {
          const at = now.current();
          if (at !== drawn) {
            await renderer.renderAt(at);
            // The last clip stays until the first frame of this one is ready.
            if (drawn < 0 && !ended) host.current?.replaceChildren(canvas);
            drawn = at;
          }
          await new Promise((next) => requestAnimationFrame(next));
        }
      } finally {
        renderer.dispose();
      }
    })().catch((error: unknown) =>
      console.error('[Calqo] the clip could not be played', error),
    );
    return () => {
      ended = true;
    };
  }, [shown, outputWidth, outputHeight]);

  return <div ref={host} style={box} />;
}
