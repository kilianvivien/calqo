import type {
  BoardCampaign,
  CalqoArtboard,
  CalqoLayer,
  CampaignAspect,
  GroupLayer,
} from '@/lib/schema';
import { canonical, sha256 } from '@/editor/figma/hash';
import { derived } from '@/editor/figma/layerHash';

/** What a post looks like in parts, so that a refresh can update some and
 * leave alone what was changed by hand (1.3). */

export type Made = BoardCampaign['layers'][string];

export const hash = (value: unknown) => sha256(canonical(value)).slice(0, 16);

/** Fields of each part. Everything else on a layer is its style. */
const PLACE = ['x', 'y', 'w', 'h', 'rotation'] as const;
const LAYOUT = [
  ...PLACE,
  'layoutItem',
  'resizeHints',
  'points',
  'pointWidths',
  'pathSegments',
];
const CROP = ['crop', 'focalPoint', 'fit', 'rasterEdits', 'backgroundRemoval'];
const CONTENT = ['assetId', 'visible', 'qr', 'items', 'text', 'runs'];
/** Identity, or worked out from other fields. */
const SKIP = ['id', 'type', 'children', 'overflow', 'resizeLink', 'expanded'];
const OWN = new Set([...LAYOUT, ...CROP, ...CONTENT, ...SKIP]);

type Fields = Record<string, unknown>;
const pick = (layer: CalqoLayer, names: readonly string[]): Fields =>
  Object.fromEntries(
    names.flatMap((name) => {
      const value = (layer as unknown as Fields)[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
const styleNames = (layer: CalqoLayer) =>
  Object.keys(layer).filter((name) => !OWN.has(name));

/** Asset ids change when a file is relinked, and layer ids when a post is made
 * again. Neither is a change made by hand. */
const withoutIds = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (key, item) =>
      key === 'assetId' || key === 'sourceId' ? undefined : item,
    ),
  );

export const imageOf = (layer: CalqoLayer): string | undefined =>
  layer.type === 'image' || (layer.type === 'svg' && !layer.qr)
    ? layer.assetId
    : layer.type === 'shape' && layer.fill.type === 'image'
      ? layer.fill.assetId
      : undefined;

/** Everything about one layer, as hashes. */
export function measure(
  layer: CalqoLayer,
  parent?: GroupLayer,
): Omit<Made, 'from'> {
  const place = pick(layer, LAYOUT);
  const follows = derived(layer, parent?.layout);
  for (const name of ['x', 'y', 'w', 'h'] as const)
    if (follows[name]) delete place[name];
  const words =
    layer.type === 'text'
      ? Object.fromEntries(
          Object.entries(layer.text).map(([locale, value]) => [
            locale,
            hash([
              value,
              layer.runs?.[locale]?.length ? layer.runs[locale] : 0,
            ]),
          ]),
        )
      : undefined;
  const image = imageOf(layer);
  return {
    ...(words ? { text: words } : {}),
    content: hash([
      layer.visible,
      layer.type === 'svg' ? layer.qr : 0,
      layer.type === 'list' ? layer.items.map((item) => item.text) : 0,
    ]),
    ...(image ? { assetId: image } : {}),
    crop: hash(withoutIds(pick(layer, CROP))),
    layout: hash(place),
    style: hash(withoutIds(pick(layer, styleNames(layer)))),
  };
}

/** Parts that differ. Content counts once, whatever in it changed. */
export function differing(
  made: Omit<Made, 'from'>,
  now: Omit<Made, 'from'>,
): CampaignAspect[] {
  const out: CampaignAspect[] = [];
  if (
    made.content !== now.content ||
    made.assetId !== now.assetId ||
    changedWords(made, now).length
  )
    out.push('content');
  for (const aspect of ['crop', 'layout', 'style'] as const)
    if (made[aspect] !== now[aspect]) out.push(aspect);
  return out;
}

export const changedWords = (
  made: Omit<Made, 'from'>,
  now: Omit<Made, 'from'>,
): string[] =>
  [
    ...new Set([
      ...Object.keys(made.text ?? {}),
      ...Object.keys(now.text ?? {}),
    ]),
  ].filter((locale) => made.text?.[locale] !== now.text?.[locale]);

const replace = (to: CalqoLayer, from: CalqoLayer, names: string[]) => {
  const target = to as unknown as Fields;
  for (const name of names) delete target[name];
  Object.assign(target, structuredClone(pick(from, names)));
};

/** Take one part of a layer from another version of it. Mutates `to`. */
export function carry(
  to: CalqoLayer,
  from: CalqoLayer,
  aspect: CampaignAspect,
  made?: Made,
): void {
  if (to.type !== from.type) return;
  if (aspect === 'layout') replace(to, from, LAYOUT);
  else if (aspect === 'crop') replace(to, from, CROP);
  else if (aspect === 'style') {
    const image = to.type === 'shape' && to.fill.type === 'image' && to.fill;
    replace(to, from, [...new Set([...styleNames(to), ...styleNames(from)])]);
    // The picture in a shape is content, although its fill is style.
    if (image && to.type === 'shape' && to.fill.type === 'image')
      to.fill.assetId = image.assetId;
  } else if (to.type === 'text' && from.type === 'text') {
    // One corrected language does not freeze the others.
    const locales = made
      ? changedWords(made, measure(from))
      : Object.keys(from.text);
    for (const locale of locales) {
      if (from.text[locale] === undefined) delete to.text[locale];
      else to.text[locale] = from.text[locale];
      if (from.runs?.[locale])
        to.runs = { ...to.runs, [locale]: structuredClone(from.runs[locale]) };
      else if (to.runs) delete to.runs[locale];
    }
    to.visible = from.visible;
  } else {
    replace(to, from, CONTENT);
    if (to.type === 'shape' && from.type === 'shape')
      if (to.fill.type === 'image' && from.fill.type === 'image')
        to.fill.assetId = from.fill.assetId;
    // Retouching belongs to the picture it was made on.
    if (to.type === 'image')
      replace(to, from, ['rasterEdits', 'backgroundRemoval', 'layerMask']);
  }
}

/** The artboard itself: background and timing. */
export const measureBoard = (
  board: Pick<CalqoArtboard, 'background' | 'backgroundVariable' | 'timing'>,
): Pick<BoardCampaign, 'look' | 'assetId'> => ({
  look: hash(
    withoutIds([board.background, board.backgroundVariable, board.timing]),
  ),
  ...(board.background.type === 'image'
    ? { assetId: board.background.assetId }
    : {}),
});
