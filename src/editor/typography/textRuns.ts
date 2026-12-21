import type { TextRun, TextStyle } from '@/lib/schema';
import { resolveRunStyle, type ResolvedRunStyle } from './richText';

/** Editing helpers for styled ranges (1.2). Runs are kept canonical: sorted,
 * non-overlapping, and only carrying properties that differ from the layer
 * style, so equal styling always serializes the same way. */

export type RunPatch = Partial<Omit<TextRun, 'start' | 'end'>>;
const RUN_KEYS = [
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'textDecoration',
  'color',
  'letterSpacing',
] as const;

function overrides(style: TextStyle, resolved: ResolvedRunStyle): RunPatch {
  const out: RunPatch = {};
  if (resolved.fontFamily !== style.fontFamily) out.fontFamily = resolved.fontFamily;
  if (String(resolved.fontWeight) !== String(style.fontWeight)) out.fontWeight = resolved.fontWeight;
  if (resolved.fontStyle !== style.fontStyle) out.fontStyle = resolved.fontStyle;
  if (resolved.textDecoration !== style.textDecoration) out.textDecoration = resolved.textDecoration;
  if (resolved.color !== undefined && resolved.color !== style.color) out.color = resolved.color;
  if (resolved.letterSpacing !== style.letterSpacing) out.letterSpacing = resolved.letterSpacing;
  return out;
}

const same = (a: RunPatch, b: RunPatch) =>
  RUN_KEYS.every((key) => String(a[key] ?? '') === String(b[key] ?? ''));

/** Rebuild runs as the minimal set that renders the same. Newlines never
 * carry a style of their own, so a run may span them. */
export function normalizeRuns(style: TextStyle, value: string, runs: TextRun[]): TextRun[] {
  if (!runs.length) return [];
  const patches: (RunPatch | null | 'nl')[] = [];
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    // Low surrogates belong to the character before them.
    if (code >= 0xdc00 && code <= 0xdfff && i > 0) patches.push(patches[i - 1]);
    else if (value[i] === '\n') patches.push('nl');
    else {
      const patch = overrides(style, resolveRunStyle(style, runs, i));
      patches.push(Object.keys(patch).length ? patch : null);
    }
  }
  const out: TextRun[] = [];
  let k = 0;
  while (k < patches.length) {
    const current = patches[k];
    if (current === null || current === 'nl') {
      k++;
      continue;
    }
    let end = k + 1;
    for (let j = k + 1; j < patches.length; j++) {
      const next = patches[j];
      if (next === 'nl') continue;
      if (next && same(next, current)) end = j + 1;
      else break;
    }
    out.push({ start: k, end, ...current } as TextRun);
    k = end;
  }
  return out;
}

/** Apply a style patch to [start, end). */
export function styleRange(
  style: TextStyle,
  value: string,
  runs: TextRun[],
  start: number,
  end: number,
  patch: RunPatch,
): TextRun[] {
  const a = Math.max(0, Math.min(start, end));
  const b = Math.min(value.length, Math.max(start, end));
  if (b <= a) return runs;
  return normalizeRuns(style, value, [...runs, { start: a, end: b, ...patch } as TextRun]);
}

/** Remove the given properties (or all) from [start, end). */
export function clearRange(
  style: TextStyle,
  value: string,
  runs: TextRun[],
  start: number,
  end: number,
  keys: readonly (keyof RunPatch)[] = RUN_KEYS,
): TextRun[] {
  const reset: RunPatch = {};
  for (const key of keys) {
    if (key === 'color') reset.color = style.color;
    else (reset as Record<string, unknown>)[key] = style[key as keyof TextStyle];
  }
  return styleRange(style, value, runs, start, end, reset);
}

/** Whether every character of [start, end) resolves to `test`. */
export function rangeHas(
  style: TextStyle,
  value: string,
  runs: TextRun[],
  start: number,
  end: number,
  test: (resolved: ResolvedRunStyle) => boolean,
): boolean {
  const a = Math.min(start, end);
  const b = Math.max(start, end);
  for (let i = a; i < b; i++) {
    if (value[i] === '\n' || value[i] === ' ') continue;
    if (!test(resolveRunStyle(style, runs, i))) return false;
  }
  return b > a;
}

export function isBold(weight: number | string): boolean {
  const n = typeof weight === 'number' ? weight : weight === 'bold' ? 700 : Number(weight);
  return Number.isFinite(n) && n >= 600;
}

/** Move runs through a text edit. The edit is found as the span between the
 * common prefix and suffix; typing at the end of a run extends it, like a
 * word processor. */
export function remapRuns(runs: TextRun[], before: string, after: string): TextRun[] {
  if (before === after) return runs;
  let p = 0;
  const max = Math.min(before.length, after.length);
  while (p < max && before[p] === after[p]) p++;
  let q = 0;
  while (
    q < max - p &&
    before[before.length - 1 - q] === after[after.length - 1 - q]
  )
    q++;
  const oldEnd = before.length - q;
  const inserted = after.length - q - p;
  const delta = after.length - before.length;
  const mapStart = (s: number) => (s < p ? s : s >= oldEnd ? s + delta : p);
  const mapEnd = (e: number) => (e < p ? e : e >= oldEnd ? e + delta : p + inserted);
  const out: TextRun[] = [];
  for (const run of runs) {
    const start = Math.min(after.length, mapStart(run.start));
    const end = Math.min(after.length, mapEnd(run.end));
    if (end > start) out.push({ ...run, start, end });
  }
  return out;
}

/** Best-effort emphasis for a new translation: runs covering the whole
 * string cover the whole translation, and a styled word that appears
 * unchanged in the translation (a brand, a number) keeps its style there. */
export function carryRuns(source: string, runs: TextRun[], target: string): TextRun[] {
  const out: TextRun[] = [];
  const trimmed = source.trim();
  const lead = source.indexOf(trimmed);
  for (const run of runs) {
    const { start, end, ...rest } = run;
    if (start <= lead && end >= lead + trimmed.length) {
      out.push({ ...rest, start: 0, end: target.length } as TextRun);
      continue;
    }
    const piece = source.slice(start, end).trim();
    if (!piece) continue;
    const at = target.indexOf(piece);
    if (at >= 0 && target.indexOf(piece, at + 1) < 0)
      out.push({ ...rest, start: at, end: at + piece.length } as TextRun);
  }
  return out.filter((run) => run.end > run.start);
}
