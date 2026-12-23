import { withSvgTint } from '@/editor/assets/renderAssets';
import { assetStorage, imageDecoder } from '@/lib/adapters';
import { timeStage } from '@/lib/diagnostics/stageTimings';
import { isPhoneLayout } from '@/lib/hooks/useResponsiveMode';
import { readImageSize } from '@/lib/utils/imageHeader';
import { SVG_MIME } from '@/lib/utils/svg';
import { createDecodeQueue } from './decodeQueue';

/**
 * Decoded pictures for the canvas, shared by every layer that shows the same
 * asset. A photo above {@link FULL_PIXELS} is decoded in a worker and kept at
 * the size it is shown, rounded up to a power of two. Unused pictures stay for
 * a while within a byte limit, so switching tabs is quick. Exports never read
 * this cache: they decode the original again.
 */

export type PreviewImage = HTMLImageElement | ImageBitmap;

export interface Preview {
  image: PreviewImage;
  /** Size of the original, which crops and fits are expressed in. */
  width: number;
  height: number;
}

/** What the canvas needs, in screen pixels per box and original pixels. */
export interface PreviewSize {
  width: number;
  height: number;
  crop?: { w: number; h: number };
}

/** Below this, the original costs too little memory to bother. */
const FULL_PIXELS = 4_000_000;
/** Unused pictures are dropped after this long, whatever their size. */
const KEEP_MS = 60_000;
const megabytes = (n: number) => n * 1024 ** 2;

interface Entry {
  key: string;
  controller: AbortController;
  result: Promise<Preview | null>;
  users: number;
  bytes: number;
  usedAt: number;
  dispose?: () => void;
}

const entries = new Map<string, Entry>();
const enqueue = createDecodeQueue(() =>
  isPhoneLayout() ? 16_000_000 : 50_000_000,
);

function drop(entry: Entry) {
  if (entries.get(entry.key) === entry) entries.delete(entry.key);
  entry.controller.abort();
  entry.dispose?.();
  entry.dispose = undefined;
}

let sweep: ReturnType<typeof setTimeout> | undefined;

/** Drop unused pictures, oldest first, until they fit the limit. */
function evict(limit = isPhoneLayout() ? megabytes(24) : megabytes(128)) {
  const unused = [...entries.values()]
    .filter((entry) => !entry.users)
    .sort((a, b) => b.usedAt - a.usedAt);
  let total = 0;
  const now = Date.now();
  for (const entry of unused) {
    total += entry.bytes;
    if (total > limit || now - entry.usedAt >= KEEP_MS) drop(entry);
  }
  clearTimeout(sweep);
  if (limit && unused.length) sweep = setTimeout(() => evict(), KEEP_MS);
}

/** Release every picture no layer shows, for example after closing a file. */
export function releaseUnusedPreviews(): void {
  evict(0);
}

/** Decoded bytes held now, and how many of them are in use. For tests. */
export function previewCacheUsage() {
  let total = 0,
    used = 0;
  for (const { bytes, users } of entries.values()) {
    total += bytes;
    if (users) used += bytes;
  }
  return { total, used, count: entries.size };
}

/** The smallest fraction of the original, as a power of two, that still has a
 * pixel for every screen pixel. */
export function previewScale(
  original: { width: number; height: number },
  size: PreviewSize,
): number {
  const needed = Math.max(
    size.width / Math.max(1, size.crop?.w ?? original.width),
    size.height / Math.max(1, size.crop?.h ?? original.height),
  );
  if (!(needed > 0)) return 1;
  let scale = 1;
  while (
    scale / 2 >= needed &&
    Math.max(original.width, original.height) * scale > 128
  )
    scale /= 2;
  return scale;
}

function loadElement(blob: Blob, entry: Entry): Promise<Preview | null> {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  entry.dispose = () => URL.revokeObjectURL(url);
  return new Promise((resolve) => {
    image.onload = () => {
      const width = image.naturalWidth || image.width,
        height = image.naturalHeight || image.height;
      entry.bytes = width * height * 4;
      resolve({ image, width, height });
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

async function loadReduced(
  blob: Blob,
  scale: number,
  entry: Entry,
): Promise<Preview | null> {
  const preview = await imageDecoder.run<unknown, Preview & { image: ImageBitmap }>(
    'image.preview',
    { blob, scale },
  );
  entry.bytes = preview.image.width * preview.image.height * 4;
  entry.dispose = () => preview.image.close();
  if (entry.controller.signal.aborted) {
    entry.dispose();
    return null;
  }
  return preview;
}

function create(key: string, blob: Blob, scale: number, pixels: number): Entry {
  const entry: Entry = {
    key,
    controller: new AbortController(),
    result: Promise.resolve(null),
    users: 0,
    bytes: 0,
    usedAt: Date.now(),
  };
  entry.result = enqueue(
    pixels,
    () =>
      timeStage('decode', async () => {
        if (scale < 1)
          try {
            return await loadReduced(blob, scale, entry);
          } catch (error) {
            // An old browser, or a picture only the element can decode.
            console.warn('[Calqo] reduced preview failed', error);
          }
        return loadElement(blob, entry);
      }),
    entry.controller.signal,
  ).then(
    (preview) => {
      // Try again next time, in case the file is repaired.
      if (!preview) drop(entry);
      return preview;
    },
    () => null,
  );
  entries.set(key, entry);
  return entry;
}

/** Load an asset for display. `onReady` receives null when it is missing or
 * unreadable, and is never called after the returned function ran. Without
 * `size`, the original is loaded. */
export function acquirePreview(
  assetId: string,
  tint: string | undefined,
  size: PreviewSize | null,
  onReady: (preview: Preview | null) => void,
): () => void {
  let released = false;
  let entry: Entry | undefined;
  void (async () => {
    const original = await assetStorage.getAssetBlob(assetId).catch(() => null);
    if (released) return;
    if (!original) return onReady(null);
    const blob = await withSvgTint(original, tint).catch(() => original);
    const header =
      blob.type === SVG_MIME
        ? null
        : await blob
            .slice(0, 262_144)
            .arrayBuffer()
            .then((buffer) => readImageSize(new Uint8Array(buffer)))
            .catch(() => null);
    if (released) return;
    const pixels = header ? header.width * header.height : 0;
    const scale =
      size && header && pixels > FULL_PIXELS ? previewScale(header, size) : 1;
    // A restored asset keeps its id, so the file itself is part of the key.
    const key = [assetId, blob.size, blob.type, tint ?? '', scale].join('|');
    entry = entries.get(key) ?? create(key, blob, scale, pixels);
    entry.users++;
    const preview = await entry.result;
    if (!released) onReady(preview);
  })();
  return () => {
    if (released) return;
    released = true;
    if (!entry) return;
    entry.users--;
    entry.usedAt = Date.now();
    // Nobody waits for a picture that is still being decoded.
    if (!entry.users && !entry.bytes) drop(entry);
    evict();
  };
}
