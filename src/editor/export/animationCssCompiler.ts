import type {
  CompiledClip,
  CompiledFragmentAnimation,
} from '@/editor/animation/types';
import {
  evaluateFragment,
  evaluateLayerInto,
  momentOf,
} from '@/editor/animation/evaluator';
import {
  SHINE_ANGLE_DEG,
  SHINE_LIGHT,
  isShining,
  shineMask,
} from '@/editor/animation/shine';
import {
  IDENTITY_OVERRIDE,
  type WrapperOverride,
} from '@/editor/animation/types';
import { wipeClipRect, type LayerBox } from '@/editor/animation/wrapperNode';
import { frameCountFor } from './animatedFrameExport';
import { poseCss } from '@/editor/animation/space';
import { round } from './styleConversions';

/**
 * CSS animation compiler (plan §6.3 / AN-3.1). Converts the runtime keyframe IR
 * (the same {@link CompiledClip} the evaluator uses for MP4/GIF) into scoped
 * `@keyframes` rules for the editable HTML export. The evaluator remains the
 * single source of truth: this compiler *samples the evaluator on the clip's own
 * fps frame grid*, so an animated HTML file is frame-identical to the MP4 at
 * every sampled timestamp (§6.2 "the CSS compiled for the HTML export is a second
 * implementation of the same IR … conformance tests sample both at identical
 * timestamps"). Composition (§4.2): the wrapper element carries the animation
 * transform around the layer centre; the inner element keeps document geometry.
 *
 * Reveal props map to CSS: `wipe-progress` → `clip-path`, `blur` → `filter`,
 * `shine` → a white copy of the layer behind a moving mask.
 * Both are always expressible, so the CSS path itself never downgrades; the only
 * animated-HTML downgrade is a rasterized group swallowing child animation, which
 * the HTML exporter (not this compiler) reports.
 *
 * All animation is gated behind `@media (prefers-reduced-motion: no-preference)`.
 * Outside that query no animation applies and the wrapper renders at identity, so
 * reduced-motion viewers see the finished design with no flash of hidden content
 * (plan §9 / AN-3.1).
 */

/** The canvas blurs with a triangle of this radius. CSS wants the standard
 * deviation, which is the radius over the square root of six. */
const CSS_BLUR = 1 / Math.sqrt(6);

export interface AnimationCssInput {
  clip: CompiledClip;
  /** Layer box in its own containing-block coordinates (artboard-local for
   * top-level layers, group-local for children — the HTML export nests children
   * inside the group element, so stored x/y/w/h are exactly right). */
  boxes: Map<string, LayerBox>;
  /** Where tilted layers stand when nothing moves. */
  rests?: Map<string, WrapperOverride>;
  sceneDurationMs: number;
  /** Stable, collision-resistant scope for keyframe/class names across the whole
   * exported document (derived from project/artboard/locale). */
  scopeId: string;
}

export interface AnimationCssBinding {
  /** Class applied to the wrapper element (also the keyframes name). */
  wrapperClass: string;
  /** Classes of the two sides of a card that turns, and whether its back is
   * reached over the top. */
  sides?: { front: string; back: string; upsideDown: boolean };
  /** Class of the white copy that makes the light sweep, when there is one. */
  shineClass?: string;
}

export interface AnimationCssResult {
  /** Ready-to-embed CSS: always-on wrapper origin rules plus a reduced-motion-
   * gated block of keyframes + animation assignments. Empty when nothing animates. */
  css: string;
  /** layerId → wrapper binding, for layers that actually animate. */
  bindings: Map<string, AnimationCssBinding>;
}

/** djb2 → base36, a short deterministic hash for collision-resistant names. */
function shortHash(input: string): string {
  let h = 5381;
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) + h + input.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(36);
}

/** CSS-identifier-safe suffix from a layer id (ids are arbitrary strings). */
export function sanitizeId(layerId: string): string {
  const cleaned = layerId.replace(/[^a-zA-Z0-9_-]/g, '-');
  // Keep it short but collision-resistant by appending a hash of the raw id.
  return `${cleaned.slice(0, 32)}-${shortHash(layerId)}`;
}

/** Round a unitless factor (scale/opacity) to a stable, compact precision. */
function factor(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** Whether an override composes to the document-geometry identity. */
function isIdentity(o: WrapperOverride): boolean {
  return (
    o.dx === 0 &&
    o.dy === 0 &&
    o.scaleX === 1 &&
    o.scaleY === 1 &&
    o.rotation === 0 &&
    o.opacity === 1 &&
    o.wipeProgress === 1 &&
    o.blur === 0 &&
    !o.plane
  );
}

/** The declaration body (no braces) realizing one override over a layer box.
 * `transform-origin` is carried by the always-on wrapper rule, not repeated per
 * keyframe. Order matches the Konva wrapper: translate, then rotate, then scale,
 * all about the centre origin (§4.2 / wrapperNode.ts). */
function overrideDeclarations(
  override: WrapperOverride,
  box: LayerBox,
  space?: SpaceCss,
): string {
  const parts: string[] = [];

  const transforms: string[] = [];
  if (space) {
    // The functions of a pose count from the corner of the board, the others
    // from the middle of the layer.
    const x = round(box.x + box.w / 2);
    const y = round(box.y + box.h / 2);
    transforms.push(
      `translate(${-x}px, ${-y}px)`,
      poseCss(override.pose ?? { turn: null, camera: null }, space),
      `translate(${x}px, ${y}px)`,
    );
  }
  if (space || override.dx !== 0 || override.dy !== 0) {
    transforms.push(`translate(${round(override.dx)}px, ${round(override.dy)}px)`);
  }
  if (space || override.rotation !== 0) {
    transforms.push(`rotate(${round(override.rotation)}deg)`);
  }
  if (space || override.scaleX !== 1 || override.scaleY !== 1) {
    transforms.push(`scale(${factor(override.scaleX)}, ${factor(override.scaleY)})`);
  }
  parts.push(`transform:${transforms.length ? transforms.join(' ') : 'none'};`);

  parts.push(`opacity:${factor(override.opacity)};`);

  if (override.blur > 0) {
    parts.push(`filter:blur(${round(override.blur * CSS_BLUR)}px);`);
  } else {
    parts.push('filter:none;');
  }

  const clip = wipeClipRect(box, override.wipeProgress, override.wipeDirection);
  if (clip) {
    const x1 = round(clip.x);
    const y1 = round(clip.y);
    const x2 = round(clip.x + clip.width);
    const y2 = round(clip.y + clip.height);
    parts.push(
      `clip-path:polygon(${x1}px ${y1}px, ${x2}px ${y1}px, ${x2}px ${y2}px, ${x1}px ${y2}px);`,
    );
  } else {
    parts.push('clip-path:none;');
  }

  return parts.join('');
}

/** The transform of a tilted layer at rest, for an origin in its middle. */
export function restCss(
  rest: WrapperOverride | undefined,
  box: LayerBox,
): string {
  if (!rest?.pose) return '';
  const { lens = 1 } = rest.pose.turn ?? {};
  const shape = { turns: true, seen: false, cx: 0, cy: 0, lens };
  const own = overrideDeclarations(rest, box, shape);
  return ` ${own.slice(0, own.indexOf(';') + 1)}${rest.opacity === 0 ? 'opacity:0;' : ''}`;
}

/**
 * Sample a per-frame override function on the clip's fps grid into a collapsed
 * `@keyframes` body. Consecutive frames with identical declarations collapse
 * into one stop, so a long hold (or a static gap) costs a single keyframe rather
 * than one per frame. Returns null when the value never leaves identity.
 *
 * `sampleAt(tMs)` returns the override at that time, or `undefined` if the
 * subject is absent (bails the whole layer, as before).
 */
function sampleKeyframes(
  sampleAt: (tMs: number) => WrapperOverride | undefined,
  box: LayerBox,
  fps: number,
  sceneDurationMs: number,
  space?: SpaceCss,
): string | null {
  const frames = frameCountFor(sceneDurationMs, fps);
  const samples: { pct: number; decls: string }[] = [];
  let sawNonIdentity = false;

  // Sample i = 0 … frames inclusive so the final sample lands exactly on the
  // settled scene-end state (100%), matching the MP4's last rendered frame.
  for (let i = 0; i <= frames; i++) {
    const tMs = Math.min((i / fps) * 1000, sceneDurationMs);
    const override = sampleAt(tMs);
    if (!override) return null;
    if (!isIdentity(override)) sawNonIdentity = true;
    const decls = overrideDeclarations(override, box, space);
    // 6 decimal places of percent: enough that reconstructing the timestamp from
    // the percentage is lossless for conformance and steep-ramp fidelity.
    const pct = Math.round((tMs / sceneDurationMs) * 1e8) / 1e6;
    samples.push({ pct, decls });
  }

  if (!sawNonIdentity) return null;

  // Run-length collapse: keep the first and last sample of every constant run
  // (and every singleton). Linear interpolation between the endpoints of a flat
  // run reproduces a hold; the endpoints of a changing run reproduce the ramp.
  const stops: { pct: number; decls: string }[] = [];
  for (let k = 0; k < samples.length; k++) {
    const changedFromPrev = k === 0 || samples[k - 1].decls !== samples[k].decls;
    const changesToNext =
      k === samples.length - 1 || samples[k + 1].decls !== samples[k].decls;
    if (changedFromPrev || changesToNext) stops.push(samples[k]);
  }

  return stops.map((s) => `  ${s.pct}% { ${s.decls} }`).join('\n');
}

/** Keyframes that move the light sweep across one layer. Null without one. */
function shineKeyframes(
  shineAt: (tMs: number) => number,
  box: LayerBox,
  fps: number,
  sceneDurationMs: number,
): string | null {
  const frames = frameCountFor(sceneDurationMs, fps);
  const times = Array.from({ length: frames + 1 }, (_, i) =>
    Math.min((i / fps) * 1000, sceneDurationMs),
  );
  const progress = times.map(shineAt);
  if (!progress.some(isShining)) return null;
  const mask = shineMask(box);
  const stops: string[] = [];
  progress.forEach((p, i) => {
    if (i > 0 && i < frames && progress[i - 1] === p && progress[i + 1] === p)
      return;
    const { x, y } = mask.position(p);
    const position = `${round(x)}px ${round(y)}px`;
    // The band starts over out of sight; it must not slide back.
    const jumps = i < frames && progress[i + 1] < p;
    stops.push(
      `  ${Math.round((times[i] / sceneDurationMs) * 1e8) / 1e6}% { -webkit-mask-position:${position};mask-position:${position};${jumps ? 'animation-timing-function:step-end;' : ''} }`,
    );
  });
  return stops.join('\n');
}

type SpaceCss = Parameters<typeof poseCss>[1];

/** Which transform functions a layer needs over the whole clip. The list has to
 * stay the same, or a browser cannot blend from one frame to the next. */
function spaceCss(
  sampleAt: (tMs: number) => WrapperOverride | undefined,
  frame: { w: number; h: number; lens: number },
  fps: number,
  sceneDurationMs: number,
): SpaceCss | undefined {
  const frames = frameCountFor(sceneDurationMs, fps);
  let turns = false;
  let seen = false;
  for (let i = 0; i <= frames; i++) {
    const pose = sampleAt(Math.min((i / fps) * 1000, sceneDurationMs))?.pose;
    turns ||= !!pose?.turn;
    seen ||= !!pose?.camera;
  }
  return turns || seen
    ? { turns, seen, cx: frame.w / 2, cy: frame.h / 2, lens: frame.lens }
    : undefined;
}

/** The two sides of a card. Each frame shows the one that faces the viewer. */
function sideKeyframes(
  sampleAt: (tMs: number) => WrapperOverride,
  fps: number,
  sceneDurationMs: number,
): { front: string; back: string; upsideDown: boolean } | null {
  const frames = frameCountFor(sceneDurationMs, fps);
  const stops: { pct: number; back: boolean }[] = [];
  let upsideDown = false;
  for (let i = 0; i <= frames; i++) {
    const tMs = Math.min((i / fps) * 1000, sceneDurationMs);
    const own = sampleAt(tMs);
    const back = !!own.back;
    if (back && own.upsideDown) upsideDown = true;
    if (stops.at(-1)?.back !== back)
      stops.push({ pct: Math.round((tMs / sceneDurationMs) * 1e8) / 1e6, back });
  }
  if (stops.length === 1 && !stops[0].back) return null;
  const body = (side: boolean) =>
    [...stops, { pct: 100, back: stops.at(-1)!.back }]
      .map(
        ({ pct, back }) =>
          `  ${pct}% { visibility:${back === side ? 'visible' : 'hidden'};animation-timing-function:step-end; }`,
      )
      .join('\n');
  return { front: body(false), back: body(true), upsideDown };
}

/** Compile one layer's sampled frames into a `@keyframes` body. Returns null
 * when the layer never leaves identity. */
function keyframesBody(
  clip: CompiledClip,
  layerId: string,
  box: LayerBox,
  sceneDurationMs: number,
): string | null {
  const layerAnim = clip.layers.find((own) => own.layerId === layerId);
  if (!layerAnim) return null;
  const out: WrapperOverride = { ...IDENTITY_OVERRIDE };
  const sampleAt = (tMs: number) =>
    evaluateLayerInto(layerAnim, momentOf(clip, tMs), out);
  const board = clip.camera;
  return sampleKeyframes(
    sampleAt,
    box,
    clip.fps,
    sceneDurationMs,
    layerAnim.space && board
      ? spaceCss(
          sampleAt,
          layerAnim.space.onBoard
            ? { w: board.width, h: board.height, lens: board.lens }
            : { w: 2 * box.x + box.w, h: 2 * box.y + box.h, lens: board.lens },
          clip.fps,
          sceneDurationMs,
        )
      : undefined,
  );
}

/** Compile a clip into scoped animated-HTML CSS. Pure and deterministic. */
export function compileAnimationCss(input: AnimationCssInput): AnimationCssResult {
  const { clip, boxes, rests, sceneDurationMs, scopeId } = input;
  const bindings = new Map<string, AnimationCssBinding>();
  const baseRules: string[] = [];
  const keyframeBlocks: string[] = [];
  const animationRules: string[] = [];

  for (const layerAnim of clip.layers) {
    const box = boxes.get(layerAnim.layerId);
    if (!box) continue;
    const body = keyframesBody(clip, layerAnim.layerId, box, sceneDurationMs);
    const swept: WrapperOverride = { ...IDENTITY_OVERRIDE };
    const shine = layerAnim.windows.some((w) =>
      w.tracks.some((t) => t.prop === 'shine'),
    )
      ? shineKeyframes(
          (tMs) =>
            evaluateLayerInto(layerAnim, momentOf(clip, tMs), swept).shine,
          box,
          clip.fps,
          sceneDurationMs,
        )
      : null;
    if (!body && !shine) continue;
    const sides = body && layerAnim.space
      ? sideKeyframes(
          (tMs) => evaluateLayerInto(layerAnim, momentOf(clip, tMs), swept),
          clip.fps,
          sceneDurationMs,
        )
      : null;

    const name = `calqo-a${scopeId}-${sanitizeId(layerAnim.layerId)}`;
    bindings.set(layerAnim.layerId, {
      wrapperClass: name,
      ...(shine ? { shineClass: `${name}-shine` } : {}),
      ...(sides
        ? {
            sides: {
              front: `${name}-front`,
              back: `${name}-back`,
              upsideDown: sides.upsideDown,
            },
          }
        : {}),
    });
    if (sides)
      for (const side of ['front', 'back'] as const) {
        keyframeBlocks.push(`@keyframes ${name}-${side} {\n${sides[side]}\n}`);
        animationRules.push(
          `  .${name}-${side} { animation:${name}-${side} ${round(sceneDurationMs)}ms linear both; }`,
        );
      }

    const cx = round(box.x + box.w / 2);
    const cy = round(box.y + box.h / 2);
    // Always-on: position + centre origin so identity (reduced-motion / no-JS)
    // renders exactly like the un-animated layer.
    baseRules.push(
      `.${name} { position:absolute; inset:0; pointer-events:none; transform-origin:${cx}px ${cy}px;${restCss(rests?.get(layerAnim.layerId), box)} }`,
    );
    if (shine) {
      // A white copy of the layer, seen through the band.
      const { width, height, from, middle, to } = shineMask(box);
      const image = `linear-gradient(${SHINE_ANGLE_DEG}deg, transparent ${round(from)}px, #000 ${round(middle)}px, transparent ${round(to)}px)`;
      const size = `${round(width)}px ${round(height)}px`;
      baseRules.push(
        `.${name}-shine { display:none; position:absolute; inset:0; opacity:${SHINE_LIGHT}; filter:brightness(0) invert(1); -webkit-mask:${image} 0 0 / ${size} no-repeat; mask:${image} 0 0 / ${size} no-repeat; }`,
      );
      keyframeBlocks.push(`@keyframes ${name}-shine {\n${shine}\n}`);
      animationRules.push(
        `  .${name}-shine { display:block; animation:${name}-shine ${round(sceneDurationMs)}ms linear both; }`,
      );
    }
    if (!body) continue;
    keyframeBlocks.push(`@keyframes ${name} {\n${body}\n}`);
    animationRules.push(
      `  .${name} { animation:${name} ${round(sceneDurationMs)}ms linear both; will-change:transform, opacity; }`,
    );
  }

  if (bindings.size === 0) {
    return { css: '', bindings };
  }

  const css = [
    '/* Calqo animation (AN-3). Reduced-motion viewers see the settled design. */',
    baseRules.join('\n'),
    '@media (prefers-reduced-motion: no-preference) {',
    keyframeBlocks.join('\n'),
    animationRules.join('\n'),
    '}',
  ].join('\n');

  return { css, bindings };
}

// ---------------------------------------------------------------------------
// Text-reveal fragment CSS (AN-3.5)
//
// A text-reveal preset (typewriter / word-rise) animates per-fragment, so the
// CSS path emits one `@keyframes` rule per fragment. Fragments only ever
// translate and fade, so their declarations reuse `overrideDeclarations` over
// the fragment's own box. Gated off in production; complete and tested so the
// HTML export needs no new logic when the flag flips (§4.5).
// ---------------------------------------------------------------------------

/** Per-fragment CSS binding: the class carrying the fragment's animation. */
export interface FragmentCssBinding {
  /** Fragment index → wrapper class (also the `@keyframes` name). Absent index
   * = fragment never leaves identity (unanimated), rendered without a class. */
  classes: (string | null)[];
}

export interface FragmentCssResult {
  css: string;
  /** layerId → per-fragment class bindings, for layers with fragment animation. */
  bindings: Map<string, FragmentCssBinding>;
}

/** Compile a clip's text-reveal fragments into scoped animated-HTML CSS. Pure and
 * deterministic; empty when the clip has no fragment animation. */
export function compileFragmentCss(
  fragments: CompiledFragmentAnimation[] | undefined,
  fps: number,
  sceneDurationMs: number,
  scopeId: string,
): FragmentCssResult {
  const bindings = new Map<string, FragmentCssBinding>();
  if (!fragments || fragments.length === 0) return { css: '', bindings };

  const baseRules: string[] = [];
  const keyframeBlocks: string[] = [];
  const animationRules: string[] = [];

  for (const layerAnim of fragments) {
    const classes: (string | null)[] = [];
    layerAnim.fragments.forEach((fragment, fi) => {
      const sampleAt = (tMs: number) => evaluateFragment(fragment, tMs);
      const box: LayerBox = { x: fragment.x, y: fragment.y, w: fragment.w, h: fragment.h };
      const body = sampleKeyframes(
        sampleAt,
        box,
        fps,
        sceneDurationMs,
        spaceCss(sampleAt, { w: 0, h: 0, lens: 1 }, fps, sceneDurationMs),
      );
      if (!body) {
        classes.push(null);
        return;
      }
      const name = `calqo-f${scopeId}-${sanitizeId(layerAnim.layerId)}-${fi}`;
      classes.push(name);
      const cx = round(fragment.x + fragment.w / 2);
      const cy = round(fragment.y + fragment.h / 2);
      baseRules.push(`.${name} { transform-origin:${cx}px ${cy}px; }`);
      keyframeBlocks.push(`@keyframes ${name} {\n${body}\n}`);
      animationRules.push(
        `  .${name} { animation:${name} ${round(sceneDurationMs)}ms linear both; will-change:transform, opacity; }`,
      );
    });
    if (classes.some((c) => c !== null)) {
      bindings.set(layerAnim.layerId, { classes });
    }
  }

  if (bindings.size === 0) return { css: '', bindings };

  const css = [
    '/* Calqo text-reveal fragments (AN-3.5). */',
    baseRules.join('\n'),
    '@media (prefers-reduced-motion: no-preference) {',
    keyframeBlocks.join('\n'),
    animationRules.join('\n'),
    '}',
  ].join('\n');

  return { css, bindings };
}
