import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import { DesignReadError } from './model';

/** Unpack a compressed SVG, stopping when it grows too large. */
async function gunzip(file: Blob): Promise<Uint8Array<ArrayBuffer>> {
  const reader = file
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > LIMITS.expandedBytes) throw new DesignReadError('tooLarge');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof DesignReadError) throw error;
    throw new DesignReadError('damaged');
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

export type Detected =
  | { format: 'svg'; text: string }
  | { format: 'pdf' | 'ai' | 'psd' | 'figma'; bytes: Uint8Array<ArrayBuffer> };

/** What a file is, from its content. The name only tells Illustrator files
 * from other PDFs. */
export async function detectDesign(
  file: File,
  maxBytes: number,
): Promise<Detected> {
  if (!file.size) throw new DesignReadError('empty');
  if (file.size > maxBytes)
    throw new DesignReadError(
      file.size > LIMITS.fileBytes ? 'tooLarge' : 'needsDesktop',
    );
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const latin = String.fromCharCode(...head);
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);

  // The PDF header may follow some other bytes.
  if (latin.slice(0, 1024).includes('%PDF-')) {
    const illustrator =
      /\.ait?$/i.test(file.name) || latin.includes('Adobe Illustrator');
    return {
      format: illustrator ? 'ai' : 'pdf',
      bytes: new Uint8Array(await file.arrayBuffer()),
    };
  }
  if (latin.startsWith('%!PS') || starts(0xc5, 0xd0, 0xd3, 0xc6))
    throw new DesignReadError(
      /\.ait?$/i.test(file.name) || latin.includes('Adobe Illustrator')
        ? 'aiWithoutPdf'
        : 'eps',
    );
  if (latin.startsWith('8BPS'))
    return { format: 'psd', bytes: new Uint8Array(await file.arrayBuffer()) };
  if (latin.startsWith('fig-kiwi')) throw new DesignReadError('figmaFile');
  if (starts(0x50, 0x4b, 3, 4)) {
    // Figma saves its own files as ZIP archives too.
    if (/\.fig$/i.test(file.name)) throw new DesignReadError('figmaFile');
    if (/\.sketch$/i.test(file.name)) throw new DesignReadError('later');
    return { format: 'figma', bytes: new Uint8Array(await file.arrayBuffer()) };
  }
  if (
    starts(0x89, 0x50, 0x4e, 0x47) ||
    starts(0xff, 0xd8, 0xff) ||
    latin.startsWith('GIF8') ||
    (latin.startsWith('RIFF') && latin.slice(8, 12) === 'WEBP')
  )
    throw new DesignReadError('image');

  const bytes = starts(0x1f, 0x8b)
    ? await gunzip(file)
    : new Uint8Array(await file.arrayBuffer());
  const utf16 =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8';
  const text = new TextDecoder(utf16).decode(bytes);
  const start = text.slice(0, 200_000).trimStart();
  if (/^</.test(start) && /<(?:\w+:)?svg[\s>]/i.test(start))
    return { format: 'svg', text };
  if (/^\{/.test(start) && start.includes('"schemaVersion"'))
    throw new DesignReadError('calqo');
  throw new DesignReadError('unknown');
}
