import type { CompiledCamera, CompiledSpace, Homography, LayerPose } from './space';
import type { AnimProp, Easing, PaintTrack, RevealSplit } from '@/lib/schema';

/**
 * Runtime-only animation types. None of these are persisted — they are the
 * compiled form of the preset/custom document produced deterministically at
 * load/edit/export time (docs/calqo-animation-extension-plan.md §4.1). The
 * persisted contract lives in `src/lib/schema/`.
 */

/** Bumped whenever compiled output for the same input could change. Part of the
 * cache key so stale compiled clips are never served across a compiler change. */
export const COMPILER_VERSION = 4 as const;

/** The wrapper-node identity: transforms compose over this (§4.2). */
export interface WrapperOverride {
  /** Additive px offset from document x. */
  dx: number;
  /** Additive px offset from document y. */
  dy: number;
  /** Multiplicative scale around the layer center. */
  scaleX: number;
  scaleY: number;
  /** Additive degrees around the layer center. */
  rotation: number;
  /** Multiplies document opacity. */
  opacity: number;
  /** Clip reveal 0 (hidden) → 1 (fully revealed). */
  wipeProgress: number;
  /** Blur radius in px (0 = none). */
  blur: number;
  /** A band of light crossing the layer, 0–1. It is outside at both ends. */
  shine: number;
  /** Added degrees around the horizontal and the vertical axis. */
  tiltX: number;
  tiltY: number;
  /** px towards the viewer. */
  depth: number;
  /** The point to turn around, when an effect brings its own. */
  pivotX?: number;
  pivotY?: number;
  /** Where the flat layer lands when it is not flat on the board. It holds the
   * whole movement, and replaces the transform of the wrapper. */
  plane?: Homography;
  /** The same as `plane`, in steps. */
  pose?: LayerPose;
  /** The viewer sees the back, and it got there over the top. */
  back?: boolean;
  upsideDown?: boolean;
  /** Reveal edge for a wipe, when `wipeProgress < 1`. */
  wipeDirection?: WipeDirection;
}

export type WipeDirection = 'up' | 'down' | 'left' | 'right';

/** Identity override — a layer at rest composes to its document geometry. */
export const IDENTITY_OVERRIDE: Readonly<WrapperOverride> = Object.freeze({
  dx: 0,
  dy: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  opacity: 1,
  wipeProgress: 1,
  blur: 0,
  shine: 0,
  tiltX: 0,
  tiltY: 0,
  depth: 0,
});

export interface CompiledKeyframe {
  /** 0–1, normalized within the owning window. */
  t: number;
  value: number;
  /** Easing into this keyframe (defaults resolved at compile time). */
  easing: Easing;
}

export interface CompiledTrack {
  prop: AnimProp;
  keyframes: CompiledKeyframe[];
}

export interface CompiledWindow {
  /** ms from scene start. */
  start: number;
  /** ms, > 0. */
  duration: number;
  tracks: CompiledTrack[];
  /** Reveal edge carried for wipe tracks (renderer hint). */
  wipeDirection?: WipeDirection;
  /** The hinge of an effect that turns, as a share of the box. */
  pivot?: { x: number; y: number };
}

export interface CompiledLayerAnimation {
  layerId: string;
  windows: CompiledWindow[];
  /** Properties animated over the whole scene, on top of the windows. */
  tracks?: CompiledTrack[];
  /** Set when the layer can leave the board. */
  space?: CompiledSpace;
}

/** The colors, masks, outlines and so on that a layer animates. Each frame draws
 * the layer again with their values. */
export interface CompiledPaint {
  layerId: string;
  tracks: PaintTrack[];
}

/** What a text reveal shows at a time. */
export type FragmentUnit = RevealSplit;

/** Characters `from` up to `to` of one run of the laid-out text. For curved text
 * the run is 0 and the characters are its glyphs. */
export interface GlyphRange {
  run: number;
  from: number;
  to: number;
}

/** What a fragment draws. Its place in the layer's text is stored, not its look:
 * color and spacing may be animating too. */
export type FragmentPart =
  | { kind: 'glyphs'; row: number; ranges: GlyphRange[] }
  /** The highlight box behind a line. */
  | { kind: 'highlight'; line: number }
  /** The bullet in front of a list row. */
  | { kind: 'marker'; row: number };

/** One laid-out piece of text (a line, a word or a letter) with its box relative
 * to the layer's top-left and its own reveal windows. Runtime-only, like every
 * other type here — fragments depend on line layout and are never persisted
 * (§4.3). */
export interface CompiledFragment {
  part: FragmentPart;
  /** Box in unrotated layer-local coordinates. */
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  windows: CompiledWindow[];
}

/** Text-reveal animation for one layer, produced by the fragment compiler
 * (AN-3.5). Sits alongside {@link CompiledLayerAnimation}: a text layer can carry
 * both layer-level windows (emphasis/exit) and fragment reveals (typewriter /
 * word-rise in the enter slot). */
export interface CompiledFragmentAnimation {
  layerId: string;
  unit: FragmentUnit;
  fragments: CompiledFragment[];
}

/** The fully compiled clip: everything the evaluator needs, nothing persisted. */
export interface CompiledClip {
  sceneDuration: number;
  fps: number;
  layers: CompiledLayerAnimation[];
  /** Per-layer text-reveal fragments (AN-3.5). Present only when a layer has an
   * enabled text-reveal enter preset; empty/absent for every static or
   * transform-only clip, so non-text paths are unaffected. */
  fragments?: CompiledFragmentAnimation[];
  /** Layers that are drawn again for every frame, parents before children. */
  paint?: CompiledPaint[];
  /** The board as the camera sees it, when something is in space. */
  camera?: CompiledCamera;
  compilerVersion: number;
}

/** A structured problem found while compiling (unsupported combo, overlap …). */
export interface CompileIssue {
  layerId: string;
  slot?: 'enter' | 'emphasis' | 'exit';
  code:
    | 'unsupported-preset-kind'
    | 'unsupported-slot'
    | 'slot-window-overlap'
    | 'window-exceeds-scene';
  message: string;
}

export interface CompileResult {
  clip: CompiledClip;
  issues: CompileIssue[];
}
