/** Decode a picture in the worker and shrink it to a fraction of its size. */
export async function decodePreview(
  { blob, scale }: { blob: Blob; scale: number },
  signal: AbortSignal,
) {
  const full = await createImageBitmap(blob);
  try {
    signal.throwIfAborted();
    const { width, height } = full;
    const image = await createImageBitmap(full, {
      resizeWidth: Math.max(1, Math.round(width * scale)),
      resizeHeight: Math.max(1, Math.round(height * scale)),
      resizeQuality: 'high',
    });
    return { image, width, height };
  } finally {
    full.close();
  }
}
