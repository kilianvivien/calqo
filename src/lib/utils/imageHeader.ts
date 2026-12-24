/** Pixel size from the first bytes of a PNG, JPEG, WebP or GIF, without
 * decoding it. Null when the header is missing or damaged. JPEG orientation is
 * not applied. */
export function readImageSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number, text: string) =>
    [...text].every((char, i) => bytes[at + i] === char.charCodeAt(0));
  const size = (width: number, height: number) =>
    width > 0 && height > 0 ? { width, height } : null;
  try {
    if (tag(1, 'PNG') && tag(12, 'IHDR'))
      return size(view.getUint32(16), view.getUint32(20));
    if (tag(0, 'GIF8'))
      return size(view.getUint16(6, true), view.getUint16(8, true));
    if (tag(0, 'RIFF') && tag(8, 'WEBP')) {
      if (tag(12, 'VP8X'))
        return size(
          1 + (view.getUint32(24, true) & 0xffffff),
          1 + (view.getUint32(26, true) >>> 8),
        );
      if (tag(12, 'VP8L')) {
        const bits = view.getUint32(21, true);
        return size(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff));
      }
      if (tag(12, 'VP8 '))
        return size(
          view.getUint16(26, true) & 0x3fff,
          view.getUint16(28, true) & 0x3fff,
        );
    }
    if (view.getUint16(0) === 0xffd8)
      for (let at = 2; bytes[at] === 0xff; ) {
        const marker = bytes[at + 1];
        if (marker === 0xff) at++;
        else if (
          marker >= 0xc0 &&
          marker <= 0xcf &&
          ![0xc4, 0xc8, 0xcc].includes(marker)
        )
          return size(view.getUint16(at + 7), view.getUint16(at + 5));
        else at += 2 + view.getUint16(at + 2);
      }
  } catch {
    // The header ends early.
  }
  return null;
}
