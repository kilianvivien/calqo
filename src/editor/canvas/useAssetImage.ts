import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useUiStore } from '@/lib/state/uiStore';
import { acquirePreview, type Preview } from './imagePreviews';

/** A picture may be closed only after the canvas has stopped drawing it. */
const RELEASE_MS = 250;

/** Screen pixels per artboard unit, where a miniature draws the shared layers.
 * The editor's own canvas leaves it unset and follows the zoom. */
export const PreviewScaleContext = createContext<number | null>(null);

/** An asset at its full size. */
export function useAssetImage(
  assetId: string | null,
  /** When set and the asset is an SVG, re-tint its fills/strokes before render. */
  tint?: string,
): {
  image: HTMLImageElement | null;
  missing: boolean;
} {
  const [preview, missing] = usePreview(assetId, tint, null);
  return { image: (preview?.image as HTMLImageElement) ?? null, missing };
}

/** The next of `steps` values between two powers of two. */
const roundUp = (value: number, steps: number) =>
  2 ** (Math.ceil(Math.log2(Math.max(0.01, value)) * steps) / steps);

/** An asset for a box of `width` × `height` artboard units. A large photo is
 * loaded at the size it appears on screen, and again when zooming in needs
 * more; until then the earlier picture stays. */
export function useAssetPreview(
  assetId: string,
  width: number,
  height: number,
  crop?: { w: number; h: number },
): { preview: Preview | null; missing: boolean } {
  const fixed = useContext(PreviewScaleContext);
  // Fixed steps, so an ordinary zoom does not render the layer again.
  const scale = useUiStore((s) =>
    roundUp((fixed ?? s.zoom) * devicePixelRatio || 1, 2),
  );
  const [preview, missing] = usePreview(assetId, undefined, {
    // Resizing a layer also moves in steps.
    width: roundUp(width, 4) * scale,
    height: roundUp(height, 4) * scale,
    crop: crop && { w: crop.w, h: crop.h },
  });
  return { preview, missing };
}

function usePreview(
  assetId: string | null,
  tint: string | undefined,
  size: { width: number; height: number; crop?: { w: number; h: number } } | null,
): [Preview | null, boolean] {
  const key = `${assetId}|${tint ?? ''}`;
  const [state, setState] = useState<{
    key: string;
    preview: Preview | null;
    missing: boolean;
  }>({ key, preview: null, missing: false });
  /** Releases the picture on screen. It outlives its replacement's loading. */
  const shown = useRef<{ key: string; release: () => void } | null>(null);
  const { width, height, crop } = size ?? {};

  useEffect(() => {
    if (!assetId) return undefined;
    let pending = true;
    const release = acquirePreview(
      assetId,
      tint,
      width && height ? { width, height, crop: crop && { w: crop.w, h: crop.h } } : null,
      (preview) => {
        pending = false;
        const previous = shown.current;
        shown.current = { key, release };
        setState({ key, preview, missing: !preview });
        if (previous) setTimeout(previous.release, RELEASE_MS);
      },
    );
    return () => {
      if (pending) release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetId, tint, width, height, crop?.w, crop?.h]);

  useEffect(
    () => () => {
      const last = shown.current;
      shown.current = null;
      if (last) setTimeout(last.release, RELEASE_MS);
    },
    [],
  );

  return state.key === key && assetId
    ? [state.preview, state.missing]
    : [null, false];
}
