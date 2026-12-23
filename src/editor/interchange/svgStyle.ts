import type { Matrix } from './model';
import { IDENTITY, multiply } from './model';

/** CSS and attribute parsing for the SVG reader. */

export const INHERITED = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'color',
  'visibility',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'letter-spacing',
  'text-anchor',
  'text-decoration',
  'marker-start',
  'marker-mid',
  'marker-end',
] as const;
const OWN = [
  'opacity',
  'display',
  'mix-blend-mode',
  'clip-path',
  'mask',
  'filter',
  'stop-color',
  'stop-opacity',
  'dominant-baseline',
  'overflow',
  'text-decoration-line',
] as const;
const PROPERTIES = new Set<string>([...INHERITED, ...OWN]);
export type Style = Partial<Record<string, string>>;

function declarations(text: string): [string, string, boolean][] {
  return text.split(/;(?![^(]*\))/).flatMap((part) => {
    const at = part.indexOf(':');
    if (at < 0) return [];
    const name = part.slice(0, at).trim().toLowerCase();
    const raw = part.slice(at + 1).trim();
    const value = raw.replace(/\s*!important$/i, '');
    return PROPERTIES.has(name) && value
      ? [[name, value, value !== raw] as [string, string, boolean]]
      : [];
  });
}

function specificity(selector: string): number {
  const count = (pattern: RegExp) => selector.match(pattern)?.length ?? 0;
  return (
    count(/#[\w-]+/g) * 10_000 +
    count(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) * 100 +
    count(/(?:^|[\s>+~])[a-z][\w-]*/gi)
  );
}

/** Rules outside at-rules such as `@media` and `@font-face`. */
function rules(css: string): [string, string][] {
  const text = css.replace(/\/\*[\s\S]*?\*\/|<!--|-->/g, '');
  const out: [string, string][] = [];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf('{', at);
    if (open < 0) break;
    const selector = text
      .slice(at, open)
      .replace(/@[^;{]*;/g, '')
      .trim();
    let depth = 1;
    let end = open + 1;
    while (end < text.length && depth) {
      if (text[end] === '{') depth++;
      if (text[end] === '}') depth--;
      end++;
    }
    if (!selector.startsWith('@'))
      out.push([selector, text.slice(open + 1, end - 1)]);
    at = end;
  }
  return out;
}

/** Write style sheets and `style` attributes into plain attributes, in cascade
 * order. The sanitizer removes style sheets, and Illustrator puts every color
 * in one. */
export function inlineStyles(root: Element): void {
  const matched = new Map<
    Element,
    { name: string; value: string; rank: number }[]
  >();
  let order = 0;
  for (const sheet of [...root.querySelectorAll('style')]) {
    for (const [selectors, body] of rules(sheet.textContent ?? '')) {
      const found = declarations(body);
      if (!found.length) continue;
      for (const selector of selectors.split(',')) {
        let elements: Element[];
        try {
          elements = [...root.querySelectorAll(selector.trim())];
          if (root.matches(selector.trim())) elements.push(root);
        } catch {
          continue; // Not a selector this browser knows.
        }
        const rank = specificity(selector) * 1e6 + order++;
        for (const element of elements) {
          const list = matched.get(element) ?? [];
          for (const [name, value, important] of found)
            list.push({ name, value, rank: rank + (important ? 1e15 : 0) });
          matched.set(element, list);
        }
      }
    }
    sheet.remove();
  }
  for (const element of [root, ...root.querySelectorAll('[style]')]) {
    const inline = declarations(element.getAttribute('style') ?? '');
    if (!inline.length) continue;
    const list = matched.get(element) ?? [];
    for (const [name, value, important] of inline)
      list.push({ name, value, rank: important ? 2e15 : 1e14 });
    matched.set(element, list);
  }
  for (const [element, list] of matched) {
    element.removeAttribute('style');
    for (const { name, value } of list.sort((a, b) => a.rank - b.rank)) {
      // The sanitizer keeps this one only as CSS.
      if (name === 'mix-blend-mode')
        element.setAttribute('style', `${name}:${value}`);
      else element.setAttribute(name, value);
    }
  }
}

/** The element's own style on top of what it inherits. */
export function styleOf(element: Element, parent: Style): Style {
  const style: Style = {};
  for (const name of INHERITED) {
    const value = element.getAttribute(name)?.trim();
    const kept = value && value !== 'inherit' ? value : parent[name];
    if (kept !== undefined) style[name] = kept;
  }
  for (const name of OWN) {
    const value = element.getAttribute(name)?.trim();
    if (value) style[name] = value === 'inherit' ? parent[name] : value;
  }
  const blend = /mix-blend-mode:\s*([\w-]+)/.exec(
    element.getAttribute('style') ?? '',
  )?.[1];
  if (blend) style['mix-blend-mode'] = blend;
  const size = element.getAttribute('font-size')?.trim();
  const base = parseFloat(parent['font-size'] ?? '16');
  const relative = size && /^([\d.]+)(em|%)$/.exec(size);
  if (relative)
    style['font-size'] = String(
      (Number(relative[1]) * base) / (relative[2] === '%' ? 100 : 1),
    );
  return style;
}

export function parseTransform(value: string | null): Matrix {
  let result: Matrix = IDENTITY;
  if (!value) return result;
  for (const [, name, args] of value.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const n = args
      .trim()
      .split(/[\s,]+/)
      .map(parseFloat);
    if (n.some((v) => !Number.isFinite(v))) continue;
    const angle = ((n[0] ?? 0) * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    let step: Matrix | null = null;
    if (name === 'matrix' && n.length === 6) step = n as unknown as Matrix;
    else if (name === 'translate') step = [1, 0, 0, 1, n[0], n[1] ?? 0];
    else if (name === 'scale') step = [n[0], 0, 0, n[1] ?? n[0], 0, 0];
    else if (name === 'rotate') {
      const [cx, cy] = [n[1] ?? 0, n[2] ?? 0];
      step = [
        cos,
        sin,
        -sin,
        cos,
        cx - cos * cx + sin * cy,
        cy - sin * cx - cos * cy,
      ];
    } else if (name === 'skewX') step = [1, 0, Math.tan(angle), 1, 0, 0];
    else if (name === 'skewY') step = [1, Math.tan(angle), 0, 1, 0, 0];
    if (step) result = multiply(result, step);
  }
  return result;
}

/** Fit a `viewBox` (or a picture) into a viewport by `preserveAspectRatio`. */
export function fitBox(
  box: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
  aspect: string | null,
): { matrix: Matrix; slice: boolean } {
  let sx = width / box.width;
  let sy = height / box.height;
  const value = aspect?.trim() || 'xMidYMid meet';
  const slice = /\bslice\b/.test(value);
  if (!/^none\b/.test(value))
    sx = sy = slice ? Math.max(sx, sy) : Math.min(sx, sy);
  const place = (key: string, free: number) =>
    new RegExp(`${key}Min`).test(value)
      ? 0
      : new RegExp(`${key}Max`).test(value)
        ? free
        : free / 2;
  return {
    matrix: [
      sx,
      0,
      0,
      sy,
      place('x', width - box.width * sx) - box.x * sx,
      place('Y', height - box.height * sy) - box.y * sy,
    ],
    slice,
  };
}
