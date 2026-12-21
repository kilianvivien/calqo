import type { TextRun, TextStyle } from '@/lib/schema';
import { clearRange, isBold, rangeHas, styleRange } from './textRuns';
import { resolveRunStyle } from './richText';

/** Styled-range actions (1.2), shared by the canvas editor and the
 * inspector. Each takes the current string and selection and returns the new
 * runs for that locale. */

export type RunAction =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'trackIn'
  | 'trackOut'
  | 'clear'
  | { color: string }
  | { letterSpacing: number };

export function applyRunAction(
  style: TextStyle,
  value: string,
  runs: TextRun[],
  start: number,
  end: number,
  action: RunAction,
): TextRun[] {
  if (end <= start) return runs;
  if (action === 'bold') {
    const all = rangeHas(style, value, runs, start, end, (s) => isBold(s.fontWeight));
    const off = isBold(style.fontWeight) ? 400 : style.fontWeight;
    return styleRange(style, value, runs, start, end, { fontWeight: all ? off : 700 });
  }
  if (action === 'italic') {
    const all = rangeHas(style, value, runs, start, end, (s) => s.fontStyle === 'italic');
    return styleRange(style, value, runs, start, end, { fontStyle: all ? 'normal' : 'italic' });
  }
  if (action === 'underline') {
    const all = rangeHas(style, value, runs, start, end, (s) => s.textDecoration === 'underline');
    return styleRange(style, value, runs, start, end, {
      textDecoration: all ? 'none' : 'underline',
    });
  }
  if (action === 'trackIn' || action === 'trackOut') {
    const current = resolveRunStyle(style, runs, start).letterSpacing;
    const step = Math.max(0.5, Math.round(style.fontSize * 0.01 * 2) / 2);
    const next = Math.max(-100, Math.min(400, current + (action === 'trackOut' ? step : -step)));
    return styleRange(style, value, runs, start, end, { letterSpacing: next });
  }
  if (action === 'clear') return clearRange(style, value, runs, start, end);
  return styleRange(style, value, runs, start, end, action);
}

/** ⌘B, ⌘I and ⌘U on a selection, or null for any other key. */
export function shortcutAction(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}): RunAction | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === 'b') return 'bold';
  if (key === 'i') return 'italic';
  if (key === 'u') return 'underline';
  return null;
}
