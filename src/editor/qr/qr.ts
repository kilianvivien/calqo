import { encode } from 'uqr';
import type { QrContent, QrSpec } from '@/lib/schema';
import { contrastRatio, parseColor } from '@/editor/preflight/color';

/** Light modules that scanners need around a code. They are part of the
 * artwork, so nothing on the artboard can take them away. */
export const QUIET_ZONE = 4;
/** Dark on light, as a contrast ratio, that phones read reliably. */
export const QR_CONTRAST = 4.5;
/** Side of one module, in exported pixels, below which phones struggle. */
export const QR_MODULE_PX = 4;

const escapeCard = (value: string) =>
  value
    .trim()
    .replace(/([\\;,])/g, '\\$1')
    .replace(/\r?\n/g, '\\n');

/** The text a scanner reads. Empty when there is nothing to encode yet. */
export function qrText(content: QrContent): string {
  if (content.kind === 'text') return content.text.trim();
  if (content.kind === 'link') {
    const url = content.url.trim();
    // Without a scheme, phones show an address as plain text.
    return !url || /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
  }
  const name = content.name.trim();
  const lines = [
    ['ORG', content.organization],
    ['TEL', content.phone],
    ['EMAIL', content.email],
    ['URL', content.url],
  ].flatMap(([key, value]) =>
    value?.trim() ? [`${key}:${escapeCard(value)}`] : [],
  );
  if (!name && !lines.length) return '';
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:;${escapeCard(name)};;;`,
    `FN:${escapeCard(name || content.organization || '')}`,
    ...lines,
    'END:VCARD',
  ].join('\r\n');
}

/** Dark modules without a quiet zone, or null when it is empty or too long. */
export function qrModules(
  spec: Pick<QrSpec, 'content' | 'level'>,
): boolean[][] | null {
  const text = qrText(spec.content);
  if (!text) return null;
  try {
    const bytes = [...new TextEncoder().encode(text)];
    // Plain ASCII lets the encoder pick its compact modes.
    const data = bytes.every((byte) => byte < 128) ? text : bytes;
    return encode(data, { ecc: spec.level, border: 0, boostEcc: true }).data;
  } catch {
    return null;
  }
}

/** Trace the outline of the dark modules. Separate squares would leave hairline
 * gaps between them when a renderer smooths their edges. */
function outline(modules: boolean[][], offset: number): string {
  const size = modules.length;
  const dark = (x: number, y: number) => modules[y]?.[x] === true;
  // Edges run clockwise, with the dark side on the right.
  const edges = new Map<string, [number, number][]>();
  const add = (x: number, y: number, dx: number, dy: number) => {
    const key = `${x},${y}`;
    edges.set(key, [...(edges.get(key) ?? []), [dx, dy]]);
  };
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!dark(x, y)) continue;
      if (!dark(x, y - 1)) add(x, y, 1, 0);
      if (!dark(x + 1, y)) add(x + 1, y, 0, 1);
      if (!dark(x, y + 1)) add(x + 1, y + 1, -1, 0);
      if (!dark(x - 1, y)) add(x, y + 1, 0, -1);
    }
  let path = '';
  for (const [key, from] of edges) {
    while (from.length) {
      let [x, y] = key.split(',').map(Number);
      let [dx, dy] = from.pop()!;
      path += `M${x + offset} ${y + offset}`;
      for (;;) {
        let run = 0;
        let next: [number, number][];
        while (true) {
          x += dx;
          y += dy;
          run++;
          next = edges.get(`${x},${y}`) ?? [];
          const ahead = next.findIndex(([a, b]) => a === dx && b === dy);
          if (ahead < 0) break;
          next.splice(ahead, 1);
        }
        if (!next.length) break;
        path += dx ? `h${run * dx}` : `v${run * dy}`;
        // Where two corners touch, turn right to keep the shapes apart.
        const right = next.findIndex(([a, b]) => a === -dy && b === dx);
        [dx, dy] = next.splice(Math.max(0, right), 1)[0];
      }
      path += 'z';
    }
  }
  return path;
}

const attribute = (value: string) =>
  value.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

/** The code with its quiet zone, as SVG markup. */
export function qrSvg(spec: QrSpec): string | null {
  const modules = qrModules(spec);
  if (!modules) return null;
  const side = modules.length + 2 * QUIET_ZONE;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 ${side} ${side}">` +
    `<rect width="${side}" height="${side}" fill="${attribute(spec.light)}"/>` +
    `<path fill="${attribute(spec.dark)}" d="${outline(modules, QUIET_ZONE)}"/></svg>`
  );
}

export type QrProblem = 'empty' | 'tooLong' | 'inverted' | 'contrast';

/** Why phones may not read a code, worst first. */
export function qrProblem(spec: QrSpec): QrProblem | null {
  if (!qrText(spec.content)) return 'empty';
  if (!qrModules(spec)) return 'tooLong';
  const dark = parseColor(spec.dark);
  const light = parseColor(spec.light);
  if (!dark || !light || dark.a < 1 || light.a < 1) return 'contrast';
  const white = { r: 255, g: 255, b: 255, a: 1 };
  if (contrastRatio(dark, white) < contrastRatio(light, white))
    return 'inverted';
  return contrastRatio(dark, light) < QR_CONTRAST ? 'contrast' : null;
}

/** What the code is about, for layer names and lists. */
export const qrLabel = (content: QrContent): string =>
  (content.kind === 'link'
    ? content.url.replace(/^https?:\/\//i, '')
    : content.kind === 'text'
      ? content.text
      : content.name
  )
    .trim()
    .slice(0, 60);
