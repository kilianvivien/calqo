import {
  TEXT_PRESET_KINDS,
  type CalqoLayer,
  type Easing,
  type LocaleCode,
  type PresetKind,
} from '@/lib/schema';
import type { TextMetricsProvider } from '@/editor/typography/richText';
import { resolvePreset, type ResolvedPreset } from './presets';
import { textPieces, type TextPiece } from './textPieces';
import type {
  CompiledFragment,
  CompiledFragmentAnimation,
  CompiledTrack,
  CompiledWindow,
} from './types';

/**
 * Fragment compiler for text-reveal presets (AN-3.5). Given a text/list layer's
 * *final* per-locale layout, it produces runtime-only per-fragment reveal
 * tracks: `typewriter` shows the pieces one after the other in reading order;
 * `word-rise` lifts and fades them in with a stagger; `letter-turn` folds them
 * up from their base line. A piece is a line, a word or
 * a letter. Both live in the enter slot.
 *
 * Fragments are never persisted (they depend on line layout, font metrics, and
 * locale — plan §4.3/§8). The compiled output feeds the same evaluator the
 * transform presets use, so live playback, MP4, and CSS/HTML all consume one IR.
 *
 * Text reveals ship enabled (AN-3.5): the schema accepts them in the enter slot
 * for text/list layers and `TEXT_REVEALS_ENABLED` gates only the catalog/UI +
 * fragment compilation as a kill-switch.
 */

/** Per-character crisp reveal cap (ms): a short ramp reads as a typewriter cut
 * rather than a slow fade even when few characters share a long window. */
const TYPEWRITER_MAX_STEP_MS = 70;
/** Floor for the same ramp: below ~1 frame at 60 fps a glyph pops so hard it
 * reads as a strobe when a whole line lands at once. */
const TYPEWRITER_MIN_STEP_MS = 16;
/** Share of one cadence tick a glyph spends ramping in. */
const TYPEWRITER_STEP_FRACTION = 0.5;

/** Fraction of the word-rise window one word spends moving; the rest is stagger. */
const WORD_RISE_TRAVEL_FRACTION = 0.5;
const WORD_RISE_MIN_TRAVEL_MS = 180;
/** Cap on one word's travel. Without it a long reveal stretches every word into
 * the same slow drift; capped, extra duration becomes stagger and the line
 * cascades word by word however long it runs. */
const WORD_RISE_MAX_TRAVEL_MS = 700;
/** Share of a word's travel spent fading in: it is legible well before it has
 * finished settling, which reads far better than a fade over the full travel. */
const WORD_RISE_FADE_FRACTION = 0.6;
/** Scale a word lifts from, so the rise reads as depth rather than a slide. */
const WORD_RISE_START_SCALE = 0.94;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function trackOf(prop: CompiledTrack['prop'], points: readonly [number, number][], easing: Easing): CompiledTrack {
  return {
    prop,
    keyframes: points.map(([t, value], i) => ({ t, value, easing: i === 0 ? 'linear' : easing })),
  };
}

/** Rise travel distance for word-rise, derived from font size and capped. */
function riseDistance(fontSize: number): number {
  return Math.min(Math.max(fontSize * 0.9, 12), 120);
}

/** Compile character fragments into a typewriter reveal. Each glyph holds hidden
 * (opacity 0) until its slice, ramps to 1 over a short step, then holds visible.
 *
 * Two things keep the rhythm right at any duration: the cadence counts the
 * spaces and line breaks between words (`TextPiece.tick`), so words are not
 * typed into each other; and the slice is sized so the *last* glyph lands
 * exactly on the window end, which makes `duration` mean "fully typed by then"
 * whether the text is five characters or five hundred. */
function compileTypewriter(chars: TextPiece[], preset: ResolvedPreset, sceneDuration: number): CompiledFragment[] {
  const n = chars.length;
  if (n === 0) return [];
  const start = Math.min(preset.delay, sceneDuration);
  const span = Math.max(0, Math.min(preset.duration, sceneDuration - start));
  const ticks = chars[n - 1].tick + 1;
  const step = Math.min(
    clamp((span / ticks) * TYPEWRITER_STEP_FRACTION, TYPEWRITER_MIN_STEP_MS, TYPEWRITER_MAX_STEP_MS),
    Math.max(span, 1),
  );
  const slice = ticks > 1 ? Math.max(0, span - step) / (ticks - 1) : 0;
  return chars.map((frag) => {
    const charStart = start + frag.tick * slice;
    const window: CompiledWindow = {
      start: charStart,
      // Never ramp past the scene end: a glyph cut short there would hold a
      // partial opacity for the rest of the scene.
      duration: Math.max(Math.min(step, sceneDuration - charStart), 1),
      tracks: [trackOf('opacity', [[0, 0], [1, 1]], 'linear')],
    };
    return fragmentFrom(frag, [window]);
  });
}

/** Compile word fragments into a staggered rise+fade. Words start in reading
 * order; the last word finishes exactly at the window end. One word's travel is
 * capped, so a longer duration buys more stagger rather than slower words. */
function compileWordRise(words: TextPiece[], preset: ResolvedPreset, fontSize: number, sceneDuration: number): CompiledFragment[] {
  const n = words.length;
  if (n === 0) return [];
  const start = Math.min(preset.delay, sceneDuration);
  const span = Math.max(0, Math.min(preset.duration, sceneDuration - start));
  const travel = Math.min(
    clamp(span * WORD_RISE_TRAVEL_FRACTION, WORD_RISE_MIN_TRAVEL_MS, WORD_RISE_MAX_TRAVEL_MS),
    span,
  );
  const perWordDelay = n > 1 ? (span - travel) / (n - 1) : 0;
  const distance = riseDistance(fontSize);
  const { easing } = preset;
  return words.map((frag) => {
    const wordStart = start + frag.index * perWordDelay;
    const window: CompiledWindow = {
      start: wordStart,
      duration: Math.max(travel, 1),
      tracks: [
        trackOf('dy', [[0, distance], [1, 0]], easing),
        trackOf('scaleX', [[0, WORD_RISE_START_SCALE], [1, 1]], easing),
        trackOf('scaleY', [[0, WORD_RISE_START_SCALE], [1, 1]], easing),
        // The fade resolves early and always eases out, whatever easing drives
        // the movement: an overshoot/bounce curve on opacity clamps at 0/1 and
        // makes a word flash on its way in.
        trackOf('opacity', [[0, 0], [WORD_RISE_FADE_FRACTION, 1], [1, 1]], 'ease-out'),
      ],
    };
    return fragmentFrom(frag, [window]);
  });
}

/** The kinds that this compiler owns. */
export const isTextReveal = (kind: PresetKind) =>
  (TEXT_PRESET_KINDS as readonly PresetKind[]).includes(kind);

/** Pieces stand up one after another, each on its own base line. */
function compileLetterTurn(
  pieces: TextPiece[],
  preset: ResolvedPreset,
  sceneDuration: number,
): CompiledFragment[] {
  const start = Math.min(preset.delay, sceneDuration);
  const span = Math.max(0, Math.min(preset.duration, sceneDuration - start));
  const each = Math.max(1, Math.min(span, clamp(span * 0.45, 200, 700)));
  const step = pieces.length > 1 ? (span - each) / (pieces.length - 1) : 0;
  return pieces.map((piece, i) =>
    fragmentFrom(piece, [
      {
        start: start + Math.max(0, step) * i,
        duration: each,
        tracks: [
          trackOf('tiltX', [[0, 90], [1, 0]], preset.easing),
          trackOf('opacity', [[0, 0], [0.2, 1], [1, 1]], 'linear'),
        ],
        pivot: { x: 0.5, y: 0.85 },
      },
    ]),
  );
}

function fragmentFrom(frag: TextPiece, windows: CompiledWindow[]): CompiledFragment {
  return { part: frag.part, x: frag.x, y: frag.y, w: frag.w, h: frag.h, text: frag.text, windows };
}

/** How long a highlight or a bullet takes to appear next to the first piece of
 * its line. A letter's own ramp would make a whole box flash. */
const COMPANION_FADE_MS = 200;

/** A box that appears with the text it belongs to: it moves along when that text
 * comes in as one piece, and only fades otherwise. */
function companion(
  part: CompiledFragment['part'],
  pieces: readonly CompiledFragment[],
  sceneDuration: number,
): CompiledFragment {
  const [first] = pieces;
  if (pieces.length === 1) return { ...first, part, text: '' };
  const { start } = first.windows[0];
  return {
    ...first,
    part,
    text: '',
    windows: [
      {
        start,
        duration: Math.max(1, Math.min(COMPANION_FADE_MS, sceneDuration - start)),
        tracks: [trackOf('opacity', [[0, 0], [1, 1]], 'ease-out')],
      },
    ],
  };
}

export interface FragmentCompileInput {
  layer: CalqoLayer;
  /** The resolved enter-slot text-reveal preset. */
  preset: ResolvedPreset;
  locale: LocaleCode;
  sceneDuration: number;
  metrics: TextMetricsProvider;
}

/** Compile one text/list layer's text-reveal enter preset into fragment
 * animation. Returns null when the layer carries no reveal-eligible text. */
export function compileFragmentAnimation(input: FragmentCompileInput): CompiledFragmentAnimation | null {
  const { layer, preset, locale, sceneDuration, metrics } = input;
  if (layer.type !== 'text' && layer.type !== 'list') return null;
  if (!isTextReveal(preset.kind)) return null;
  const pieces = textPieces(layer, locale, preset.split, metrics);
  if (pieces.length === 0) return null;
  const glyphs =
    preset.kind === 'typewriter'
      ? compileTypewriter(pieces, preset, sceneDuration)
      : preset.kind === 'letter-turn'
        ? compileLetterTurn(pieces, preset, sceneDuration)
        : compileWordRise(pieces, preset, layer.style.fontSize, sceneDuration);
  const behind: CompiledFragment[] = [];
  const together = (key: (piece: TextPiece) => number) => {
    const groups = new Map<number, CompiledFragment[]>();
    pieces.forEach((piece, i) => {
      const group = groups.get(key(piece));
      if (group) group.push(glyphs[i]);
      else groups.set(key(piece), [glyphs[i]]);
    });
    return groups;
  };
  if (layer.type === 'list') {
    if (layer.marker.kind !== 'none')
      for (const [row, group] of together((piece) => piece.part.row))
        behind.push(companion({ kind: 'marker', row }, group, sceneDuration));
  } else if (layer.textEffects?.highlight && !layer.textEffects.shape) {
    for (const [line, group] of together((piece) => piece.line))
      behind.push(companion({ kind: 'highlight', line }, group, sceneDuration));
  }
  return {
    layerId: layer.id,
    unit: preset.split,
    fragments: [...behind, ...glyphs],
  };
}

/** Whether a layer's enter slot is a text-reveal preset that the fragment
 * compiler owns. Reads the persisted preset instance directly; returns the
 * resolved preset for text/list layers only. */
export function textRevealEnterPreset(layer: CalqoLayer): ResolvedPreset | null {
  if (layer.type !== 'text' && layer.type !== 'list') return null;
  const anim = layer.animation;
  if (!anim || anim.mode !== 'preset' || !anim.enter) return null;
  const kind = anim.enter.kind;
  if (!isTextReveal(kind)) return null;
  return resolvePreset(anim.enter);
}
