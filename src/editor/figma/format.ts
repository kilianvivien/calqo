import { z } from 'zod';
import { BLEND_MODES } from '@/lib/schema/schema';
import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import { PACKAGE_FORMAT, PACKAGE_VERSION } from './version';

/**
 * The package that carries a design between Figma and Calqo. It is a ZIP file
 * with `manifest.json`, the pictures under `images/` named after their SHA-256,
 * and a reference picture of each frame under `render/`. The Calqo plugin for
 * Figma reads and writes the same files. It never holds a token or a link to an
 * account.
 */

const key = z.string().min(1).max(512);
const name = z.string().max(1000);
const n = z.number().min(-1e7).max(1e7);
const size = z.number().min(0).max(1e6);
const share = z.number().min(0).max(1);
const color = z.string().regex(/^#[0-9a-f]{6}$/);
export const DIGEST = /^[0-9a-f]{64}$/;
const digest = z.string().regex(DIGEST);
/** Aspect hashes, see `hash.ts`. */
const aspects = z.string().regex(/^[0-9a-f]{12}(\.[0-9a-f]{12}){3}$/);
const matrix = z.tuple([n, n, n, n, n, n]).readonly();

const paint = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('solid'),
    color,
    opacity: share,
    variable: key.optional(),
  }),
  z.object({
    type: z.literal('gradient'),
    shape: z.enum(['linear', 'radial', 'angular', 'diamond']),
    /** From the box as a unit square to the gradient's own unit square, as
     * Figma stores it. */
    transform: matrix,
    stops: z
      .array(z.object({ offset: share, color, opacity: share }))
      .min(1)
      .max(256),
    opacity: share,
  }),
  z.object({
    type: z.literal('image'),
    image: digest,
    fit: z.enum(['fill', 'fit', 'crop', 'tile']),
    /** `crop`: from the box as a unit square to the picture's. */
    transform: matrix.optional(),
    /** `tile`: size of the picture. */
    scale: z.number().min(0.001).max(1000).optional(),
    opacity: share,
  }),
]);
export type FigPaint = z.infer<typeof paint>;

const stroke = z.object({
  paints: z.array(paint).max(64),
  weight: size,
  align: z.enum(['center', 'inside', 'outside']),
  dash: z.array(size).max(64).optional(),
  cap: z.enum(['butt', 'round', 'square']).optional(),
  join: z.enum(['miter', 'bevel', 'round']).optional(),
  /** Sides of a box: top, right, bottom, left. */
  sides: z.tuple([size, size, size, size]).optional(),
});
export type FigStroke = z.infer<typeof stroke>;

const effect = z.discriminatedUnion('type', [
  z.object({
    type: z.enum(['drop-shadow', 'inner-shadow']),
    x: n,
    y: n,
    blur: size,
    spread: n.optional(),
    color,
    opacity: share,
  }),
  z.object({
    type: z.enum(['layer-blur', 'background-blur', 'other']),
    blur: size,
  }),
]);
export type FigEffect = z.infer<typeof effect>;

const anchor = z.enum(['start', 'center', 'end', 'stretch', 'scale']);
const sizing = z.enum(['fixed', 'hug', 'fill']);

/** Things in Figma that have no equal here, for the report. */
export const FIG_NOTES = [
  'prototype',
  'detached',
  'variant',
  'remoteComponent',
  'layoutGrid',
  'unsupported',
  'blendMode',
  'fillLost',
  // Only from Sketch.
  'combined',
  'symbolOverride',
  'symbolMissing',
  'layerStyle',
  'missingImage',
  'colorProfile',
] as const;

/** What Calqo wrote on a node it sent, so that the node can find its layer
 * again when it comes back. */
const link = z.object({
  /** Layer that this node shows. */
  layer: key.optional(),
  /** The layer and the node when they were sent. */
  local: aspects.optional(),
  remote: aspects.optional(),
  /** Layer drawn as the frame's own fill. */
  fill: z.object({ layer: key, local: aspects }).optional(),
  /** Only holds a layer and its mask, and is no layer itself. */
  wrap: z.boolean().optional(),
  /** How far the picture of a layer reaches past its box. */
  pad: z.tuple([n, n, n, n]).optional(),
});
export type FigLink = z.infer<typeof link>;

const base = {
  id: key,
  name,
  hidden: z.literal(true).optional(),
  locked: z.literal(true).optional(),
  opacity: share.optional(),
  /** Absent for `normal`, except on frames and groups, where absent means that
   * layers inside blend with what is behind. */
  blend: z.enum(BLEND_MODES).optional(),
  /** Masks the siblings that follow. */
  mask: z.enum(['alpha', 'vector', 'luminance']).optional(),
  /** Relative to the parent in this file, group or frame. */
  matrix,
  w: size,
  h: size,
  effects: z.array(effect).max(64).optional(),
  constraints: z.tuple([anchor, anchor]).optional(),
  item: z
    .object({
      width: sizing.optional(),
      height: sizing.optional(),
      absolute: z.literal(true).optional(),
    })
    .optional(),
  /** Inside an instance: the node of the component this one follows. */
  part: key.optional(),
  notes: z
    .array(z.object({ code: z.enum(FIG_NOTES), detail: name.optional() }))
    .max(16)
    .optional(),
  link: link.optional(),
};

const segment = z.object({
  text: z.string().max(200_000),
  family: name,
  weight: z.number().min(1).max(1000),
  italic: z.literal(true).optional(),
  size: z.number().min(0.01).max(10_000),
  /** Pixels. */
  spacing: n.optional(),
  /** Pixels. Absent for the font's own line height. */
  leading: size.optional(),
  decoration: z.enum(['underline', 'strikethrough']).optional(),
  case: z.enum(['upper', 'lower', 'title', 'small-caps']).optional(),
  list: z.enum(['ordered', 'unordered']).optional(),
  fills: z.array(paint).max(64),
  /** A named text style. */
  style: z.object({ id: key, name }).optional(),
});
export type FigSegment = z.infer<typeof segment>;

const radii = z.tuple([size, size, size, size]);
const text = z.object({
  ...base,
  type: z.literal('text'),
  segments: z.array(segment).max(20_000),
  align: z.enum(['left', 'center', 'right', 'justify']),
  valign: z.enum(['top', 'middle', 'bottom']).optional(),
  resize: z.enum(['none', 'height', 'both', 'truncate']),
  paragraph: size.optional(),
  stroke: stroke.optional(),
});
export type FigText = z.infer<typeof text>;

const shape = z.object({
  ...base,
  type: z.literal('shape'),
  geometry: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('rect'), radii: radii.optional() }),
    z.object({ kind: z.literal('ellipse') }),
    z.object({
      kind: z.literal('path'),
      paths: z
        .array(
          z.object({
            rule: z.enum(['nonzero', 'evenodd']),
            data: z.string().max(4_000_000),
          }),
        )
        .max(10_000),
    }),
  ]),
  fills: z.array(paint).max(64),
  stroke: stroke.optional(),
});
export type FigShape = z.infer<typeof shape>;

/** Drawn as it looked, because the other app has nothing like it. */
const picture = z.object({
  ...base,
  type: z.literal('picture'),
  image: digest,
});

const layout = z.object({
  direction: z.enum(['horizontal', 'vertical', 'wrap', 'grid']),
  gap: n,
  /** Top, right, bottom, left. */
  padding: z.tuple([size, size, size, size]),
  align: z.enum(['start', 'center', 'end', 'baseline']),
  justify: z.enum(['start', 'center', 'end', 'between']),
  width: sizing,
  height: sizing,
  gapVariable: key.optional(),
  paddingVariable: key.optional(),
});
export type FigLayout = z.infer<typeof layout>;

const group = z.object({ ...base, type: z.literal('group') });
const frame = z.object({
  ...base,
  type: z.literal('frame'),
  fills: z.array(paint).max(64),
  stroke: stroke.optional(),
  radii: radii.optional(),
  clip: z.literal(true).optional(),
  layout: layout.optional(),
  /** The component this frame defines or shows. */
  component: z.object({ id: key, main: z.literal(true).optional() }).optional(),
});
export type FigGroup = z.infer<typeof group> & { children: FigNode[] };
export type FigFrame = z.infer<typeof frame> & { children: FigNode[] };
export type FigNode =
  FigText | FigShape | z.infer<typeof picture> | FigGroup | FigFrame;

const kids = {
  get children(): z.ZodType<FigNode[]> {
    return z.array(node).max(LIMITS.nodes);
  },
};
const node: z.ZodType<FigNode> = z.lazy(() =>
  z.discriminatedUnion('type', [
    text,
    shape,
    picture,
    group.extend(kids),
    frame.extend(kids),
  ]),
) as z.ZodType<FigNode>;

const pixels = z.number().int().min(1).max(100_000);
export const manifestSchema = z.object({
  format: z.literal(PACKAGE_FORMAT),
  version: z.literal(PACKAGE_VERSION),
  from: z.enum(['figma', 'calqo']),
  /** Set by a companion for another app, which writes the same package. */
  app: z.literal('illustrator').optional(),
  created: z.string().max(64),
  /** Where the design lives: a random ID kept in the Figma file, or the Calqo
   * project's ID. */
  file: z.object({ id: key, name }),
  /** Content language of the text. */
  locale: z
    .string()
    .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
    .optional(),
  pages: z
    .array(
      z.object({
        /** The selected frame. Its own place on the canvas is dropped. */
        node,
        width: z.number().min(0.01).max(100_000),
        height: z.number().min(0.01).max(100_000),
        render: z.object({ width: pixels, height: pixels }).optional(),
        /** Artboard and project this frame was made from. */
        link: z
          .object({
            project: key,
            board: key,
            /** Every layer that was sent, in order, as it was then. */
            layers: z.record(key, aspects),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(LIMITS.pages),
  components: z
    .array(
      z.object({
        id: key,
        name,
        node,
        link: z
          .object({ component: key, local: digest, remote: digest.optional() })
          .optional(),
      }),
    )
    .max(1000)
    .default([]),
  variables: z
    .array(
      z.object({
        id: key,
        name,
        value: z.union([color, z.number().min(-1e6).max(1e6)]),
        /** The project's variable it was made from. */
        link: key.optional(),
      }),
    )
    .max(5000)
    .default([]),
  images: z
    .record(
      digest,
      z.object({
        type: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
        width: pixels,
        height: pixels,
      }),
    )
    .default({}),
});
export type FigManifest = z.infer<typeof manifestSchema>;
export type FigPage = FigManifest['pages'][number];
export type FigComponent = FigManifest['components'][number];
export type FigVariable = FigManifest['variables'][number];

export function childrenOf(node: FigNode): FigNode[] {
  return 'children' in node ? node.children : [];
}
export function* walkFigma(nodes: FigNode[]): Generator<FigNode> {
  for (const node of nodes) {
    yield node;
    yield* walkFigma(childrenOf(node));
  }
}
