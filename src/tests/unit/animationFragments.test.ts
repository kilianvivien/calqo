import { describe, it, expect } from 'vitest';
import type { CalqoLayer, TextStyle } from '@/lib/schema';
import { textStyleSchema } from '@/lib/schema';
import { textPieces } from '@/editor/animation/textPieces';
import type { TextMetricsProvider } from '@/editor/typography/richText';
import {
  compileFragmentAnimation,
  textRevealEnterPreset,
} from '@/editor/animation/fragmentCompiler';
import { buildFragmentContainer } from '@/editor/animation/fragmentNodes';
import { resolvePreset } from '@/editor/animation/presets';
import { compileClip } from '@/editor/animation/compiler';
import {
  evaluateFragment,
  evaluateFragmentsInto,
} from '@/editor/animation/evaluator';
import { createIdentityOverride } from '@/editor/animation/evaluator';

/** Deterministic monospace metrics: every glyph advances a fixed width, so
 * layout is reproducible without a canvas. */
const metrics: TextMetricsProvider = {
  width: (text) => Array.from(text).length * 10,
};

const style: TextStyle = textStyleSchema.parse({ fontSize: 40, lineHeight: 1.5 });

function textLayer(text: string, w = 200, h = 200): CalqoLayer {
  return {
    id: 't1',
    name: 't',
    type: 'text',
    x: 0,
    y: 0,
    w,
    h,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text: { en: text },
    style,
  } as unknown as CalqoLayer;
}

describe('textPieces', () => {
  const pieces = (text: string, split: 'line' | 'word' | 'letter', w = 1000) =>
    textPieces(textLayer(text, w, 400), 'en', split, metrics);

  it('wraps to the box and keeps reading order', () => {
    // 10 per character, width 200: up to 20 characters per line.
    const words = pieces('hello world foo bar baz', 'word', 200);
    expect(words.map((p) => p.text)).toEqual([
      'hello', 'world', 'foo', 'bar', 'baz',
    ]);
    expect(new Set(words.map((p) => p.line)).size).toBe(2);
    expect(words[1].x).toBeGreaterThan(words[0].x);
    expect(pieces('hello world foo bar baz', 'line', 200).map((p) => p.text)).toEqual([
      'hello world foo bar',
      'baz',
    ]);
  });

  it('gives letters a tick for each space and line break', () => {
    const letters = pieces('ab cd\nef', 'letter');
    expect(letters.map((p) => p.text)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(letters.map((p) => p.tick)).toEqual([0, 1, 3, 4, 6, 7]);
    // 40 * 1.5
    expect(letters[4].y - letters[0].y).toBeCloseTo(60);
    const words = pieces('ab cd', 'word');
    expect(words.map((p) => p.tick)).toEqual([0, 1]);
  });

  it('tiles the letters of a word and centres with the text', () => {
    const letters = pieces('ab', 'letter');
    expect(letters.map((p) => p.x)).toEqual([0, 10]);
    const layer = textLayer('ab', 100, 200);
    if (layer.type === 'text') layer.style = { ...style, align: 'center' };
    expect(textPieces(layer, 'en', 'word', metrics)[0].x).toBeCloseTo(40);
  });

  it('keeps accents and emoji sequences in one piece', () => {
    expect(pieces('e\u0301👩‍👩‍👧', 'letter')).toHaveLength(2);
  });

  it('cuts a word that changes style into ranges of both runs', () => {
    const layer = textLayer('one bigword', 1000, 200);
    if (layer.type !== 'text') throw new Error('text expected');
    layer.runs = { en: [{ start: 4, end: 7, fontWeight: 700 }] } as never;
    const words = textPieces(layer, 'en', 'word', metrics);
    expect(words.map((p) => p.text)).toEqual(['one', 'bigword']);
    expect(words[1].part.ranges.length).toBe(2);
  });

  it('cuts curved text by its glyphs', () => {
    const layer = textLayer('ab cd', 400, 200);
    if (layer.type !== 'text') throw new Error('text expected');
    layer.textEffects = {
      shape: { kind: 'arc', radius: 240, direction: 'up' },
    } as never;
    const words = textPieces(layer, 'en', 'word', metrics);
    expect(words.map((p) => p.text)).toEqual(['ab', 'cd']);
  });
});

describe('fragment compiler — typewriter', () => {
  const preset = resolvePreset({ kind: 'typewriter', duration: 1000, delay: 0 });

  it('reveals characters in reading order, each hidden then shown', () => {
    const compiled = compileFragmentAnimation({
      layer: textLayer('abcd', 1000, 200),
      preset,
      sceneDuration: 4000,
      locale: 'en',
      metrics,
    });
    expect(compiled).not.toBeNull();
    expect(compiled!.unit).toBe('letter');
    expect(compiled!.fragments).toHaveLength(4);

    // First char is revealed almost immediately; last only near the window end.
    const first = compiled!.fragments[0];
    const last = compiled!.fragments[3];
    expect(evaluateFragment(first, 0).opacity).toBeCloseTo(0);
    expect(evaluateFragment(first, 500).opacity).toBeCloseTo(1);
    // At t=500ms (half the 1000ms window) the last char is still hidden.
    expect(evaluateFragment(last, 500).opacity).toBeCloseTo(0);
    // By the end of the window every char is fully shown.
    expect(evaluateFragment(last, 1000).opacity).toBeCloseTo(1);
  });

  it('finishes exactly on the window end at any length', () => {
    const long = 'the quick brown fox jumps over the lazy dog';
    const compiled = compileFragmentAnimation({
      layer: textLayer(long, 4000, 200),
      preset: resolvePreset({ kind: 'typewriter', duration: 9000, delay: 500 }),
      sceneDuration: 12_000,
      locale: 'en',
      metrics,
    })!;
    const last = compiled.fragments[compiled.fragments.length - 1];
    // Still hidden a beat before the end, fully typed exactly at delay+duration.
    expect(evaluateFragment(last, 9000).opacity).toBeCloseTo(0);
    expect(evaluateFragment(last, 9500).opacity).toBeCloseTo(1);
  });

  it('keeps each glyph a crisp cut when the duration is long', () => {
    const compiled = compileFragmentAnimation({
      layer: textLayer('abcd', 1000, 200),
      preset: resolvePreset({ kind: 'typewriter', duration: 8000, delay: 0 }),
      sceneDuration: 10_000,
      locale: 'en',
      metrics,
    })!;
    // A 4-glyph reveal over 8s spaces the glyphs ~2.6s apart, but each one still
    // snaps in — no glyph fades for a second and a half.
    for (const fragment of compiled.fragments) {
      expect(fragment.windows[0].duration).toBeLessThanOrEqual(70);
    }
  });

  it('pauses at a word boundary instead of running words together', () => {
    const compiled = compileFragmentAnimation({
      layer: textLayer('ab cd', 1000, 200),
      preset: resolvePreset({ kind: 'typewriter', duration: 1000, delay: 0 }),
      sceneDuration: 4000,
      locale: 'en',
      metrics,
    })!;
    const starts = compiled.fragments.map((f) => f.windows[0].start);
    const withinWord = starts[1] - starts[0];
    const acrossSpace = starts[2] - starts[1];
    expect(acrossSpace).toBeCloseTo(withinWord * 2, 1);
  });
});

describe('fragment compiler — word-rise', () => {
  const preset = resolvePreset({ kind: 'word-rise', duration: 1000, delay: 0 });

  it('lifts and fades in words with a stagger, settling to identity', () => {
    const compiled = compileFragmentAnimation({
      layer: textLayer('one two three', 1000, 200),
      preset,
      sceneDuration: 4000,
      locale: 'en',
      metrics,
    });
    expect(compiled).not.toBeNull();
    expect(compiled!.unit).toBe('word');
    expect(compiled!.fragments).toHaveLength(3);

    const firstWord = compiled!.fragments[0];
    // Starts offset downward and transparent.
    const atStart = evaluateFragment(firstWord, 0);
    expect(atStart.opacity).toBeCloseTo(0);
    expect(atStart.dy).toBeGreaterThan(0);
    // Settles to identity by the window end.
    const settled = evaluateFragment(firstWord, 1000);
    expect(settled.opacity).toBeCloseTo(1);
    expect(settled.dy).toBeCloseTo(0);

    // The last word starts after the first (stagger).
    const lastWord = compiled!.fragments[2];
    expect(evaluateFragment(lastWord, 0).opacity).toBeCloseTo(0);
    expect(evaluateFragment(lastWord, 1000).opacity).toBeCloseTo(1);
  });

  it('spends a long duration on stagger, not on slower words', () => {
    const text = 'one two three four five';
    const compile = (duration: number) =>
      compileFragmentAnimation({
        layer: textLayer(text, 2000, 200),
        preset: resolvePreset({ kind: 'word-rise', duration, delay: 0 }),
        sceneDuration: 12_000,
        locale: 'en',
        metrics,
      })!;
    const short = compile(1500);
    const long = compile(9000);
    const stagger = (c: typeof short) =>
      c.fragments[1].windows[0].start - c.fragments[0].windows[0].start;
    // Six times the duration buys six times the stagger; one word's travel stays
    // inside its cap instead of stretching into a slow drift.
    expect(stagger(long)).toBeGreaterThan(stagger(short) * 4);
    expect(long.fragments[0].windows[0].duration).toBeLessThanOrEqual(700);
    // The last word still lands exactly on the window end.
    const last = long.fragments[long.fragments.length - 1].windows[0];
    expect(last.start + last.duration).toBeCloseTo(9000);
  });

  it('never dips a word back to transparent under a bounce easing', () => {
    const compiled = compileFragmentAnimation({
      layer: textLayer('one two', 1000, 200),
      preset: resolvePreset({ kind: 'word-rise', duration: 1000, delay: 0, easing: 'bounce' }),
      sceneDuration: 4000,
      locale: 'en',
      metrics,
    })!;
    const first = compiled.fragments[0];
    let peak = 0;
    for (let t = 0; t <= 1000; t += 10) {
      const opacity = evaluateFragment(first, t).opacity;
      // Monotonic: once a word has faded up it never fades back down.
      expect(opacity).toBeGreaterThanOrEqual(peak - 1e-9);
      peak = Math.max(peak, opacity);
    }
    // Fully legible well before it finishes settling.
    expect(evaluateFragment(first, 400).opacity).toBeCloseTo(1);
    expect(evaluateFragment(first, 400).dy).toBeGreaterThan(0);
  });

  it('evaluateFragmentsInto reuses caller objects across frames', () => {
    const compiled = compileFragmentAnimation({
      layer: textLayer('a b', 1000, 200),
      preset,
      sceneDuration: 4000,
      locale: 'en',
      metrics,
    })!;
    const out = [createIdentityOverride()];
    evaluateFragmentsInto(compiled, 500, out);
    expect(out).toHaveLength(2);
    const ref = out[0];
    evaluateFragmentsInto(compiled, 700, out);
    expect(out[0]).toBe(ref); // same object reused, not reallocated
  });
});

describe('buildFragmentContainer', () => {
  it('draws every piece in every part of the stack', () => {
    const layer = textLayer('ab cd', 1000, 200);
    if (layer.type !== 'text') throw new Error('text expected');
    layer.textEffects = {
      outlines: [{ color: '#000000', width: 2 }],
      highlight: { color: '#ffee00', padding: 4, radius: 2, opacity: 1 },
    } as never;
    const compiled = compileFragmentAnimation({
      layer,
      preset: resolvePreset({ kind: 'word-rise', duration: 800, delay: 0 }),
      sceneDuration: 4000,
      locale: 'en',
      metrics,
    })!;
    expect(compiled.fragments.map((f) => f.part.kind)).toEqual([
      'highlight', 'glyphs', 'glyphs',
    ]);
    const handles = buildFragmentContainer(
      layer, compiled, { get: () => undefined }, 'en',
    )!;
    // The highlight once; each word in the outline and in the fill.
    expect(handles.wrappers.map((w) => w.length)).toEqual([1, 2, 2]);
  });

  it('keeps list markers, each with its row', () => {
    const base = textLayer('x', 400, 300);
    const layer = {
      ...base,
      type: 'list',
      items: [{ text: { en: 'one two' } }, { text: { en: 'three' } }],
      marker: { kind: 'bullet', scale: 1 },
      markerGap: 8,
    } as unknown as CalqoLayer;
    const compiled = compileFragmentAnimation({
      layer,
      preset: resolvePreset({ kind: 'word-rise', duration: 800, delay: 0 }),
      sceneDuration: 4000,
      locale: 'en',
      metrics,
    })!;
    expect(compiled.fragments.map((f) => f.part.kind)).toEqual([
      'marker', 'marker', 'glyphs', 'glyphs', 'glyphs',
    ]);
    const handles = buildFragmentContainer(
      layer, compiled, { get: () => undefined }, 'en',
    )!;
    expect(handles.wrappers.map((w) => w.length)).toEqual([1, 1, 1, 1, 1]);
  });
});

describe('textRevealEnterPreset detection', () => {
  it('detects a text-reveal enter preset on a text layer', () => {
    const layer = {
      ...textLayer('hi'),
      animation: { mode: 'preset', enter: { kind: 'typewriter', duration: 800, delay: 0 } },
    } as unknown as CalqoLayer;
    expect(textRevealEnterPreset(layer)?.kind).toBe('typewriter');
  });

  it('ignores transform presets and non-text layers', () => {
    const layer = {
      ...textLayer('hi'),
      animation: { mode: 'preset', enter: { kind: 'fade', duration: 500, delay: 0 } },
    } as unknown as CalqoLayer;
    expect(textRevealEnterPreset(layer)).toBeNull();
  });
});

describe('compileClip fragment production (AN-3.5 enabled)', () => {
  function artboardWith(layer: CalqoLayer) {
    return {
      id: 'ab',
      name: 'a',
      preset: 'ig-square',
      width: 1080,
      height: 1080,
      background: { type: 'solid', color: '#ffffff' },
      timing: { duration: 4000 },
      layers: [layer],
    } as never;
  }

  it('emits fragments for a top-level reveal layer when text metrics is supplied', () => {
    const layer = {
      ...textLayer('hello world'),
      animation: { mode: 'preset', enter: { kind: 'word-rise', duration: 800, delay: 0 } },
    } as unknown as CalqoLayer;
    const result = compileClip({
      projectId: 'p',
      artboard: artboardWith(layer),
      locale: 'en',
      fps: 30,
      textMetrics: metrics,
    });
    expect(result.clip.fragments).toHaveLength(1);
    expect(result.clip.fragments?.[0].unit).toBe('word');
    // The reveal is fragment-owned, so no layer-level enter window is emitted.
    expect(result.clip.layers).toHaveLength(0);
  });

  it('emits no fragments without text metrics (e.g. non-canvas contexts)', () => {
    const layer = {
      ...textLayer('hello world'),
      animation: { mode: 'preset', enter: { kind: 'typewriter', duration: 800, delay: 0 } },
    } as unknown as CalqoLayer;
    const result = compileClip({
      projectId: 'p',
      artboard: artboardWith(layer),
      locale: 'en',
      fps: 30,
    });
    expect(result.clip.fragments).toBeUndefined();
  });
});
