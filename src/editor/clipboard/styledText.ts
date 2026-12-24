import type { TextRun } from '@/lib/schema';
import { TEXT_RUN_LIMIT } from '@/lib/schema/budgets';

/** Text copied from another app, reduced to what a Calqo text layer keeps. */
export interface StyledText {
  text: string;
  runs: TextRun[];
  /** Style of the first characters, used for the whole layer. */
  base: Omit<TextRun, 'start' | 'end'>;
  align?: 'left' | 'center' | 'right';
}

type Style = StyledText['base'];

const MAX_TEXT = 20_000;
const BLOCK =
  /^(address|article|blockquote|div|dl|dt|dd|h[1-6]|header|footer|li|ol|p|pre|section|table|tr|ul)$/;
const SKIP = /^(head|meta|script|style|title|template|noscript)$/;

function hexColor(value: string): string | undefined {
  const hex = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex)
    return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`.toUpperCase();
  const rgb = value.match(
    /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)$/,
  );
  if (!rgb || Number(rgb[4] ?? 1) === 0) return undefined;
  return `#${rgb
    .slice(1, 4)
    .map((c) => Math.min(255, Number(c)).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();
}

function styleOf(element: HTMLElement, inherited: Style): Style {
  const style = { ...inherited };
  const tag = element.localName;
  if (tag === 'b' || tag === 'strong' || /^h[1-6]$/.test(tag))
    style.fontWeight = 700;
  if (tag === 'i' || tag === 'em') style.fontStyle = 'italic';
  if (tag === 'u') style.textDecoration = 'underline';
  const css = element.style;
  const weight = css.fontWeight;
  if (weight === 'bold') style.fontWeight = 700;
  else if (weight === 'normal') style.fontWeight = 400;
  else if (/^\d{3}$/.test(weight)) style.fontWeight = Number(weight);
  if (css.fontStyle)
    style.fontStyle = /italic|oblique/.test(css.fontStyle) ? 'italic' : 'normal';
  const decoration = css.textDecorationLine || css.textDecoration;
  if (decoration)
    style.textDecoration = decoration.includes('underline') ? 'underline' : 'none';
  const color = css.color && hexColor(css.color);
  if (color) style.color = color;
  const family = css.fontFamily.split(',')[0].replace(/["']/g, '').trim();
  // System aliases mean nothing on another machine.
  if (family && !/^(-|\.|inherit|initial|system-ui|sans-serif|serif)/.test(family))
    style.fontFamily = family.slice(0, 120);
  return style;
}

const same = (a: Style, b: Style) =>
  a.fontFamily === b.fontFamily &&
  a.fontWeight === b.fontWeight &&
  a.fontStyle === b.fontStyle &&
  a.textDecoration === b.textDecoration &&
  a.color === b.color;

/** Read HTML from the clipboard. The document is parsed but never attached, so
 * scripts do not run and images do not load. Returns null without text. */
export function parseStyledText(html: string): StyledText | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let text = '';
  const spans: { start: number; end: number; style: Style }[] = [];
  let align: StyledText['align'];

  const newline = () => {
    text = text.replace(/ +$/, '');
    if (text && !text.endsWith('\n')) text += '\n';
  };
  const append = (value: string, style: Style) => {
    if (!value || text.length >= MAX_TEXT) return;
    const start = text.length;
    text += value.slice(0, MAX_TEXT - text.length);
    const last = spans.at(-1);
    if (last && last.end === start && same(last.style, style))
      last.end = text.length;
    else spans.push({ start, end: text.length, style });
  };
  const visit = (node: Node, style: Style, pre: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      let value = node.nodeValue ?? '';
      if (!pre) {
        value = value.replace(/[ \t\r\n\f]+/g, ' ');
        if (/(^|\s)$/.test(text)) value = value.replace(/^ /, '');
      }
      append(value.replace(/\u00a0/g, ' '), style);
      return;
    }
    if (!(node instanceof HTMLElement) || SKIP.test(node.localName)) return;
    if (node.localName === 'br') {
      text += '\n';
      return;
    }
    const block = BLOCK.test(node.localName);
    if (block) newline();
    const css = node.style;
    if (!align && /^(left|center|right)$/.test(css.textAlign))
      align = css.textAlign as StyledText['align'];
    const next = styleOf(node, style);
    const keep = pre || node.localName === 'pre' || css.whiteSpace.startsWith('pre');
    for (const child of node.childNodes) visit(child, next, keep);
    if (block) newline();
  };
  visit(doc.body, {}, false);
  const trimmed = text.replace(/\s+$/, '');
  if (!trimmed.trim()) return null;

  const base = spans[0]?.style ?? {};
  const runs = spans
    .map(({ start, end, style }) => {
      const run: TextRun = { start, end: Math.min(end, trimmed.length) };
      // A run lists only what differs from the layer, including resets.
      if ((style.fontWeight ?? 400) !== (base.fontWeight ?? 400))
        run.fontWeight = style.fontWeight ?? 400;
      if ((style.fontStyle ?? 'normal') !== (base.fontStyle ?? 'normal'))
        run.fontStyle = style.fontStyle ?? 'normal';
      if ((style.textDecoration ?? 'none') !== (base.textDecoration ?? 'none'))
        run.textDecoration = style.textDecoration ?? 'none';
      if (style.color !== base.color) run.color = style.color ?? '#111827';
      if (style.fontFamily && style.fontFamily !== base.fontFamily)
        run.fontFamily = style.fontFamily;
      return run;
    })
    .filter((run) => run.end > run.start && Object.keys(run).length > 2)
    .slice(0, TEXT_RUN_LIMIT);
  return { text: trimmed, runs, base, ...(align ? { align } : {}) };
}
