import type { FigNode } from './format';

/**
 * Hashes that tell whether a layer changed since the last transfer. The Figma
 * plugin runs this file too, in a sandbox without the browser's crypto, text
 * encoding or DOM, so it only uses plain JavaScript.
 */

const K = new Uint32Array(64);
const START = new Uint32Array(8);
{
  // The constants are the first bits of the roots of the first primes.
  const bits = (value: number) => ((value % 1) * 0x100000000) >>> 0;
  let count = 0;
  for (let n = 2; count < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
    if (!prime) continue;
    if (count < 8) START[count] = bits(Math.sqrt(n));
    K[count++] = bits(Math.cbrt(n));
  }
}

function utf8(text: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(text.length * 3);
  let at = 0;
  for (const char of text) {
    let code = char.codePointAt(0)!;
    // Half of a surrogate pair has no UTF-8 form.
    if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd;
    if (code < 0x80) out[at++] = code;
    else {
      const tail = code < 0x800 ? 1 : code < 0x10000 ? 2 : 3;
      out[at++] = [0, 0xc0, 0xe0, 0xf0][tail] | (code >> (6 * tail));
      for (let i = tail - 1; i >= 0; i--)
        out[at++] = 0x80 | ((code >> (6 * i)) & 63);
    }
  }
  return out.slice(0, at);
}

/** SHA-256 as hex digits. */
export function sha256(input: Uint8Array | string): string {
  const data = typeof input === 'string' ? utf8(input) : input;
  const h = START.slice();
  const w = new Uint32Array(64);
  const block = new Uint8Array(64);
  const mix = (bytes: Uint8Array, from: number) => {
    for (let i = 0; i < 16; i++) {
      const p = from + 4 * i;
      w[i] =
        (bytes[p] << 24) |
        (bytes[p + 1] << 16) |
        (bytes[p + 2] << 8) |
        bytes[p + 3];
    }
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15];
      const b = w[i - 2];
      w[i] =
        w[i - 16] +
        (((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)) +
        w[i - 7] +
        (((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10));
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i++) {
      const s1 =
        ((e >>> 6) | (e << 26)) ^
        ((e >>> 11) | (e << 21)) ^
        ((e >>> 25) | (e << 7));
      const t1 = (k + s1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const s0 =
        ((a >>> 2) | (a << 30)) ^
        ((a >>> 13) | (a << 19)) ^
        ((a >>> 22) | (a << 10));
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, k].forEach((value, i) => (h[i] += value));
  };
  let at = 0;
  for (; at + 64 <= data.length; at += 64) mix(data, at);
  block.set(data.subarray(at));
  block[data.length - at] = 0x80;
  if (data.length - at >= 56) {
    mix(block, 0);
    block.fill(0);
  }
  const view = new DataView(block.buffer);
  view.setUint32(56, Math.floor(data.length / 0x20000000));
  view.setUint32(60, data.length << 3);
  mix(block, 0);
  return [...h].map((word) => word.toString(16).padStart(8, '0')).join('');
}

/** JSON with sorted keys and rounded numbers, so equal content gives equal
 * text wherever it was made. */
export function canonical(value: unknown): string {
  if (typeof value === 'number') {
    const rounded = Math.round(value * 1000) / 1000;
    return String(rounded === 0 ? 0 : rounded);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join()}]`;
  if (value && typeof value === 'object') {
    const fields = value as Record<string, unknown>;
    return `{${Object.keys(fields)
      .filter((name) => fields[name] !== undefined)
      .sort()
      .map((name) => `${JSON.stringify(name)}:${canonical(fields[name])}`)
      .join()}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const short = (value: unknown) => sha256(canonical(value)).slice(0, 12);

/** One hash for where a layer is, what it says or shows, how it looks, and the
 * order of the layers inside it, so that a move in one app and a new color in
 * the other do not get in each other's way. */
export const ASPECTS = ['place', 'content', 'look', 'order'] as const;
export type Aspect = (typeof ASPECTS)[number];
export const hashAspects = (values: Record<Aspect, unknown>): string =>
  ASPECTS.map((aspect) => short(values[aspect])).join('.');

export function changedAspects(before: string, after: string): Aspect[] {
  const old = before.split('.');
  return after
    .split('.')
    .flatMap((hash, i) => (hash === old[i] ? [] : [ASPECTS[i]]));
}

type M = FigNode['matrix'];
const multiply = (a: M, b: M): M => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
const HOME: M = [1, 0, 0, 1, 0, 0];

/** Hash a node and everything in it. Sizes and positions that follow from
 * something else, such as the box of a group or a place in a row, are left out,
 * or one edit would seem to change every neighbor. */
export function hashNodes(root: FigNode): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (node: FigNode, parent: FigNode | null, above: M) => {
    const m = multiply(above, node.matrix);
    const inFlow =
      parent?.type === 'frame' && !!parent.layout && !node.item?.absolute;
    const sizes = node.type === 'frame' && node.layout;
    const auto = node.type === 'text' ? node.resize : 'none';
    const width = node.item?.width ?? (sizes ? sizes.width : 'fixed');
    const height = node.item?.height ?? (sizes ? sizes.height : 'fixed');
    const free = node.type === 'group';
    const place = {
      parent: parent?.id,
      turn: m.slice(0, 4),
      at: parent && !inFlow && !free ? m.slice(4) : null,
      w: width === 'fixed' && !free && auto !== 'both' ? node.w : null,
      h:
        height === 'fixed' && !free && !['both', 'height'].includes(auto)
          ? node.h
          : null,
      constraints: node.constraints,
      item: node.item,
    };
    const children = 'children' in node ? node.children : [];
    const whole = node.type === 'frame' && !!node.component && !!parent;
    const { name, hidden, locked, opacity, blend, mask, effects } = node;
    const shared = { name, hidden, locked, opacity, blend, mask, effects };
    let content: unknown = null;
    let look: unknown = shared;
    // An image is content, the fill of a box is its look.
    const pictures = (fills: { type: string }[]) =>
      fills.filter((fill) => fill.type === 'image');
    const colors = (fills: { type: string }[]) =>
      fills.filter((fill) => fill.type !== 'image');
    if (node.type === 'text') {
      const { segments, align, valign, resize, paragraph, stroke } = node;
      const [lead] = segments;
      const styles = segments.map((segment) => ({
        ...segment,
        text: segment.text.length,
      }));
      content = {
        text: segments.map((segment) => segment.text).join(''),
        styles: styles.length > 1 ? styles : null,
      };
      look = {
        ...shared,
        lead: lead && { ...lead, text: null },
        align,
        valign,
        resize,
        paragraph,
        stroke,
      };
    } else if (node.type === 'picture') content = node.image;
    else if (node.type === 'shape') {
      content = pictures(node.fills);
      look = {
        ...shared,
        geometry: node.geometry,
        fills: colors(node.fills),
        stroke: node.stroke,
      };
    } else if (node.type === 'frame') {
      const { fills, stroke, radii, clip, layout, component } = node;
      content = pictures(fills);
      look = {
        ...shared,
        fills: colors(fills),
        stroke,
        radii,
        clip,
        layout,
        component,
      };
    }
    const at = free ? m : HOME;
    for (const child of children) visit(child, node, at);
    // Instances change as a whole. Their parts belong to the component.
    if (whole)
      content = [content, ...children.map((child) => deepHash(child, out))];
    out.set(
      node.id,
      hashAspects({
        place,
        content,
        look,
        order: whole ? null : children.map((child) => child.id),
      }),
    );
  };
  visit(root, null, HOME);
  return out;
}

const deepHash = (node: FigNode, hashes: Map<string, string>): unknown => [
  hashes.get(node.id)!.split('.').slice(0, 3),
  'children' in node
    ? node.children.map((child) => deepHash(child, hashes))
    : null,
];

/** One hash for a node with everything in it. */
export function revisionOf(root: FigNode): string {
  const hashes = hashNodes(root);
  return sha256(canonical(deepHash(root, hashes)));
}
