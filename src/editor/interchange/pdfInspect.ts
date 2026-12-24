import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import type { DesignNote } from './model';

/** Facts about color and protection that the renderer does not report. */
export async function inspectPdf(bytes: Uint8Array): Promise<{
  encrypted: boolean;
  colors: string[];
  notes: DesignNote[];
}> {
  const colors = new Set<string>();
  const spots = new Set<string>();
  const profiles = new Set<string>();
  let overprint = false;
  try {
    const doc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    });
    if (doc.isEncrypted) return { encrypted: true, colors: [], notes: [] };
    const { context } = doc;
    const name = (value: unknown) =>
      value instanceof PDFName ? value.decodeText() : null;
    const visit = (value: unknown, depth: number) => {
      if (depth > 8) return;
      const spaces: Record<string, string> = {
        DeviceCMYK: 'CMYK',
        DeviceRGB: 'RGB',
        DeviceGray: 'Gray',
        CalRGB: 'RGB',
        Lab: 'Lab',
      };
      const own = name(value);
      if (own && spaces[own]) colors.add(spaces[own]);
      if (value instanceof PDFArray) {
        const kind = name(value.get(0));
        if (kind === 'Separation' || kind === 'DeviceN') {
          const names = value.lookup(1);
          for (const entry of names instanceof PDFArray
            ? names.asArray()
            : [names]) {
            const color = name(entry);
            if (color && !/^(All|None|Cyan|Magenta|Yellow|Black)$/.test(color))
              spots.add(color);
          }
        }
        if (kind === 'ICCBased') {
          const profile = value.lookup(1);
          const n =
            profile instanceof PDFRawStream
              ? Number(String(profile.dict.get(PDFName.of('N')) ?? ''))
              : 0;
          const space = { 1: 'Gray', 3: 'RGB', 4: 'CMYK' }[n];
          if (space) colors.add(space);
        }
        for (const entry of value.asArray())
          if (!(entry instanceof PDFRef)) visit(entry, depth + 1);
      } else if (value instanceof PDFRawStream) visit(value.dict, depth + 1);
      else if (value instanceof PDFDict) {
        for (const [key, entry] of value.entries()) {
          const label = key.decodeText();
          if ((label === 'OP' || label === 'op') && entry === PDFBool.True)
            overprint = true;
          if (
            label === 'OutputConditionIdentifier' ||
            label === 'OutputCondition'
          ) {
            if (entry instanceof PDFString || entry instanceof PDFHexString)
              profiles.add(entry.decodeText().slice(0, 80));
          }
          if (!(entry instanceof PDFRef)) visit(entry, depth + 1);
        }
      }
    };
    for (const [, object] of context.enumerateIndirectObjects())
      visit(object, 0);
  } catch {
    // The renderer decides whether a file this library cannot read is usable.
    return { encrypted: false, colors: [], notes: [] };
  }
  const notes: DesignNote[] = [];
  if (spots.size)
    notes.push({
      code: 'spotColor',
      outcome: 'converted',
      detail: [...spots].slice(0, 6).join(', '),
    });
  if (overprint) notes.push({ code: 'overprint', outcome: 'skipped' });
  if (colors.has('CMYK') || colors.has('Lab') || profiles.size)
    notes.push({
      code: 'colorProfile',
      outcome: 'converted',
      detail: [...profiles, ...colors].join(', '),
    });
  return { encrypted: false, colors: [...profiles, ...colors], notes };
}
