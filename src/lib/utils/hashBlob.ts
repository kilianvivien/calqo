/** SHA-256 of a file as hex. Undefined on pages without the browser's crypto,
 * where files are matched by name instead. */
export async function hashBlob(blob: Blob): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle) return undefined;
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new Uint8Array(await blob.arrayBuffer()),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
