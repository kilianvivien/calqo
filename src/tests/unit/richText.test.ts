import { describe, expect, it } from 'vitest';
import { textLayerSchema, type TextLayer } from '@/lib/schema';
import {
  isRichText,
  layoutRichText,
  runsFor,
  type TextMetricsProvider,
} from '@/editor/typography/richText';
import {
  carryRuns,
  clearRange,
  normalizeRuns,
  remapRuns,
  styleRange,
} from '@/editor/typography/textRuns';
import { applyRunAction, shortcutAction } from '@/editor/typography/runActions';
import { textNodeSpecs } from '@/editor/typography/textEffectsRender';
import { textEffectsSvg } from '@/editor/export/textEffectsSvg';

/** 10 px per character, bold 12 px: easy to reason about. */
const metrics: TextMetricsProvider = {
  width: (text, font) => Array.from(text).length * (/ 700 /.test(font) ? 12 : 10),
};

function text(value: string, style: Partial<TextLayer['style']> = {}, extra: Partial<TextLayer> = {}): TextLayer {
  return textLayerSchema.parse({
    id: 't',
    name: 'Headline',
    type: 'text',
    x: 0,
    y: 0,
    w: 200,
    h: 400,
    text: { en: value },
    style: { fontSize: 20, lineHeight: 1.5, ...style },
    ...extra,
  });
}

describe('typographic text layout', () => {
  it('only switches layers that use 1.2 features', () => {
    expect(isRichText(text('Hi'))).toBe(false);
    expect(isRichText(text('Hi', { paragraphSpacing: 8 }))).toBe(true);
    expect(isRichText(text('Hi', { textWrap: 'balance' }))).toBe(true);
    expect(isRichText(text('Hi', { opticalAlign: true }))).toBe(true);
    expect(isRichText(text('Hi', { kerningPairs: [{ pair: 'AV', value: -50 }] }))).toBe(true);
    expect(isRichText(text('Hi', {}, { runs: { en: [{ start: 0, end: 1, fontWeight: 700 }] } }))).toBe(true);
    expect(isRichText(text('Hi', {}, { runs: { en: [] } }))).toBe(false);
  });

  it('wraps by words and places middle baselines like Konva', () => {
    const layer = text('aaaa bbbb cccc dddd');
    const layout = layoutRichText(layer, layer.text.en, [], { metrics });
    // 200 px fits "aaaa bbbb cccc" (140) but not with "dddd" (190 + space).
    expect(layout.lines.map((l) => l.text)).toEqual(['aaaa bbbb cccc dddd']);
    const narrow = layoutRichText({ ...layer, w: 100 }, layer.text.en, [], { metrics });
    expect(narrow.lines.map((l) => l.text)).toEqual(['aaaa bbbb', 'cccc dddd']);
    expect(narrow.runs[0].y).toBe(15);
    expect(narrow.runs[1].y).toBe(45);
  });

  it('balances a headline so the last line is not a single word', () => {
    const layer = text('Summer sale starts today', { textWrap: 'balance' }, { w: 210 });
    const plain = layoutRichText({ ...layer, style: { ...layer.style, textWrap: 'wrap' } }, layer.text.en, [], { metrics });
    expect(plain.lines.map((l) => l.text)).toEqual(['Summer sale starts', 'today']);
    const balanced = layoutRichText(layer, layer.text.en, [], { metrics });
    expect(balanced.lines.map((l) => l.text)).toEqual(['Summer sale', 'starts today']);
  });

  it('adds paragraph spacing between paragraphs only', () => {
    const layer = text('One\nTwo three four five six', { paragraphSpacing: 12 }, { w: 100 });
    const layout = layoutRichText(layer, layer.text.en, [], { metrics, height: null });
    // "Two three / four five / six": spacing only after the first paragraph.
    expect(layout.lines.map((l) => l.y)).toEqual([0, 42, 72, 102]);
    expect(layout.contentHeight).toBe(132);
  });

  it('applies kerning pairs and range tracking per character', () => {
    const layer = text('AVA', { kerningPairs: [{ pair: 'AV', value: -100 }] });
    const layout = layoutRichText(layer, 'AVA', [], { metrics });
    expect(layout.runs[0].charX).toEqual([0, 8, 18]);
    const tracked = layoutRichText(text('abcd'), 'abcd', [{ start: 1, end: 3, letterSpacing: 4 }], {
      metrics,
    });
    expect(tracked.runs.map((r) => r.text)).toEqual(['a', 'bc', 'd']);
    expect(tracked.runs[1].charX).toEqual([0, 14]);
    expect(tracked.runs[2].x).toBe(10 + 28);
  });

  it('resolves mixed styles into runs with their own font and colour', () => {
    const layer = text('Save 30% today');
    const layout = layoutRichText(layer, layer.text.en, [
      { start: 5, end: 8, fontWeight: 700, color: '#FF0000' },
    ], { metrics });
    expect(layout.runs.map((r) => r.text)).toEqual(['Save ', '30%', ' today']);
    expect(layout.runs[1].font).toBe('normal 700 20px Inter');
    expect(layout.runs[1].color).toBe('#FF0000');
    expect(layout.runs[2].x).toBe(50 + 36);
  });

  it('hangs punctuation with optical alignment', () => {
    const layer = text('“Quote”', { opticalAlign: true });
    const layout = layoutRichText(layer, layer.text.en, [], { metrics });
    expect(layout.lines[0].x).toBe(-10);
    const right = layoutRichText(
      text('Done.', { opticalAlign: true, align: 'right' }),
      'Done.',
      [],
      { metrics },
    );
    expect(right.lines[0].x).toBe(200 - 50 + 10);
  });

  it('clips lines that leave the box but measures them all', () => {
    const layer = text('aaaa bbbb cccc', {}, { w: 50, h: 60 });
    const layout = layoutRichText(layer, layer.text.en, [], { metrics });
    expect(layout.lines).toHaveLength(2);
    expect(layout.hiddenLines).toBe(1);
    expect(layout.contentHeight).toBe(90);
  });

  it('falls back to the first locale’s runs when the locale is missing', () => {
    const layer = text('Hi', {}, { runs: { en: [{ start: 0, end: 1, fontStyle: 'italic' }] } });
    expect(runsFor(layer, 'fr')).toHaveLength(1);
    expect(runsFor({ ...layer, text: { en: 'Hi', fr: 'Salut' } }, 'fr')).toEqual([]);
  });

  it('draws rich layers through the shared node specs and SVG', () => {
    const layer = text('Save 30%', {}, {
      runs: { en: [{ start: 5, end: 8, fontWeight: 700, color: '#FF0000' }] },
    });
    const specs = textNodeSpecs(layer, 'en');
    expect(specs.map((s) => s.kind)).toEqual(['rich']);
    const svg = textEffectsSvg(layer, 'en', []);
    expect(svg).toContain('font-weight="700"');
    expect(svg).toContain('fill="#FF0000"');
    expect(svg).toContain('>30%</tspan>');
  });
});

describe('styled ranges', () => {
  const style = text('').style;

  it('extends a run when typing at its end and shifts later runs', () => {
    const runs = [{ start: 0, end: 4, fontWeight: 700 }, { start: 5, end: 7, fontStyle: 'italic' as const }];
    expect(remapRuns(runs, 'Bold is it', 'Bolder is it')).toEqual([
      { start: 0, end: 6, fontWeight: 700 },
      { start: 7, end: 9, fontStyle: 'italic' },
    ]);
    // Deleting a styled word drops its run.
    expect(remapRuns(runs, 'Bold is it', 'Bold  it')).toEqual([{ start: 0, end: 4, fontWeight: 700 }]);
  });

  it('keeps runs canonical', () => {
    const value = 'one two three';
    const runs = normalizeRuns(style, value, [
      { start: 0, end: 3, fontWeight: 700 },
      { start: 3, end: 7, fontWeight: 700 },
      { start: 8, end: 13, color: style.color },
    ]);
    expect(runs).toEqual([{ start: 0, end: 7, fontWeight: 700 }]);
    expect(clearRange(style, value, runs, 0, 3)).toEqual([{ start: 3, end: 7, fontWeight: 700 }]);
    expect(styleRange(style, value, [], 4, 4, { fontWeight: 700 })).toEqual([]);
  });

  it('toggles bold, italic and underline from the toolbar and shortcuts', () => {
    const value = 'Save big';
    let runs = applyRunAction(style, value, [], 5, 8, 'bold');
    expect(runs).toEqual([{ start: 5, end: 8, fontWeight: 700 }]);
    runs = applyRunAction(style, value, runs, 5, 8, 'bold');
    expect(runs).toEqual([]);
    runs = applyRunAction(style, value, runs, 0, 4, 'underline');
    expect(runs).toEqual([{ start: 0, end: 4, textDecoration: 'underline' }]);
    runs = applyRunAction(style, value, runs, 0, 4, 'trackOut');
    expect(runs[0].letterSpacing).toBeGreaterThan(0);
    expect(shortcutAction({ key: 'b', metaKey: true, ctrlKey: false, altKey: false })).toBe('bold');
    expect(shortcutAction({ key: 'b', metaKey: false, ctrlKey: false, altKey: false })).toBeNull();
  });

  it('carries emphasis into a translation where it can', () => {
    const runs = [{ start: 9, end: 12, fontWeight: 700 }];
    expect(carryRuns('Save now -30%', [{ start: 9, end: 13, fontWeight: 700 }], 'Économisez -30% maintenant')).toEqual([
      { start: 11, end: 15, fontWeight: 700 },
    ]);
    expect(carryRuns('Hello', [{ start: 0, end: 5, fontStyle: 'italic' }], 'Bonjour')).toEqual([
      { start: 0, end: 7, fontStyle: 'italic' },
    ]);
    expect(carryRuns('Big sale today', runs, 'Grosse vente')).toEqual([]);
  });
});
