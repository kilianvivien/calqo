import type {
  CalqoArtboard,
  CalqoAssetRef,
  CalqoLayer,
  CalqoProject,
  Campaign,
  CampaignFormat,
  CampaignRecord,
  GroupLayer,
  LocaleCode,
  QrSpec,
} from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { detachedCopy } from '@/editor/components/components';
import { clearImageEditState } from '@/editor/images/raster/imageEditState';
import { fitLayers, resizeCopy } from '@/editor/resize/magicResize';
import { carryRuns } from '@/editor/typography/textRuns';
import { cloneLayersWithNewIds, flattenLayers } from '@/editor/utils/layers';
import { canonical } from '@/editor/figma/hash';
import { measure, measureBoard, type Made } from './aspects';

/** Makes one post from the template, a record of the table and a format. */

export const TEMPLATE_FORMAT = 'template';
export const postKey = (record: string, format: string) =>
  `${record}/${format}`;

/** Something a record does not give. */
export interface FieldGap {
  layer: string;
  column: string;
  /** `empty` has nothing in the cell, `file` names an image nobody chose. */
  reason: 'empty' | 'file';
}

/** Artwork of the QR codes a campaign needs, by `qrKey`. */
export type QrAssets = ReadonlyMap<string, CalqoAssetRef>;
export const qrKey = (spec: QrSpec) => canonical(spec);

export const recordName = (campaign: Campaign, record: CampaignRecord) => {
  const title = record.values[campaign.title]?.replace(/\s+/g, ' ').trim();
  return title || String(campaign.records.indexOf(record) + 1);
};

export const postName = (
  campaign: Campaign,
  record: CampaignRecord,
  format: CampaignFormat,
) => `${recordName(campaign, record).slice(0, 150)} · ${format.name}`;

export const localesOf = (
  project: CalqoProject,
  campaign: Campaign,
): LocaleCode[] => [
  ...new Set([
    ...project.contentLocales,
    ...campaign.fields.flatMap(({ locale }) => (locale ? [locale] : [])),
  ]),
];

/** A code with the link of this record. The other settings stay. */
export function qrFor(spec: QrSpec, value: string): QrSpec {
  const { content } = spec;
  return {
    ...spec,
    content:
      content.kind === 'text'
        ? { kind: 'text', text: value.slice(0, 1500) }
        : { kind: 'link', url: value.slice(0, 1500) },
  };
}

/** What a record leaves open, without making the post. */
export function gapsOf(
  campaign: Campaign,
  record: CampaignRecord,
  template: CalqoArtboard | undefined,
): FieldGap[] {
  const layers = new Map(
    flattenLayers(template?.layers ?? []).map((layer) => [layer.id, layer]),
  );
  return campaign.fields.flatMap(({ layer: id, column }) => {
    const layer = layers.get(id);
    if (!layer) return [];
    const picture = layer.type === 'image' || layer.type === 'shape';
    if (picture && record.images?.[column]) return [];
    const value = record.values[column]?.trim();
    if (value && !picture) return [];
    return [{ layer: id, column, reason: value ? 'file' : 'empty' } as const];
  });
}

function fill(
  layer: CalqoLayer,
  campaign: Campaign,
  record: CampaignRecord,
  assets: readonly CalqoAssetRef[],
  qr: QrAssets,
  locales: LocaleCode[],
): void {
  const fields = campaign.fields.filter((field) => field.layer === layer.id);
  if (!fields.length) return;
  const value = (column: string) => record.values[column]?.trim() ?? '';
  if (layer.type === 'text' || layer.type === 'list') {
    const words = new Map<LocaleCode, string>();
    // A column for one language wins over one for all of them.
    for (const field of [...fields].sort(
      (a, b) => Number(!!a.locale) - Number(!!b.locale),
    ))
      for (const locale of field.locale ? [field.locale] : locales)
        if (value(field.column)) words.set(locale, value(field.column));
    // Sample text of the template must never reach a finished post.
    if (!words.size) {
      layer.visible = false;
      return;
    }
    if (layer.type === 'list') {
      const rows = new Map(
        [...words].map(([locale, text]) => [
          locale,
          text
            .split(/\r?\n|\s*\|\s*/)
            .map((row) => row.trim())
            .filter(Boolean),
        ]),
      );
      const count = Math.max(...[...rows.values()].map((list) => list.length));
      layer.items = Array.from({ length: count }, (_, i) => ({
        ...(layer.items[i] ? structuredClone(layer.items[i]) : {}),
        id: createId('item'),
        text: Object.fromEntries(
          [...rows].map(([locale, list]) => [locale, list[i] ?? '']),
        ),
      }));
      layer.items.forEach((item) => delete item.overflow);
      return;
    }
    const before = layer.text;
    const runs = layer.runs;
    layer.text = Object.fromEntries(words);
    if (runs) {
      const [lead] = Object.keys(runs).filter((locale) => runs[locale].length);
      layer.runs = Object.fromEntries(
        [...words].map(([locale, text]) => {
          const from = runs[locale]?.length ? locale : lead;
          // An empty list says that this language has no emphasis.
          return [
            locale,
            from ? carryRuns(before[from] ?? '', runs[from], text) : [],
          ];
        }),
      );
    }
    delete layer.overflow;
    return;
  }
  const [{ column }] = fields;
  if (layer.type === 'svg' && layer.qr) {
    const spec = qrFor(layer.qr, value(column));
    const asset = qr.get(qrKey(spec));
    if (!value(column) || !asset) {
      layer.visible = false;
      return;
    }
    layer.qr = spec;
    layer.assetId = asset.id;
    return;
  }
  const image = record.images?.[column];
  if (!image) {
    layer.visible = false;
    return;
  }
  if (layer.type === 'shape' && layer.fill.type === 'image')
    layer.fill.assetId = image.assetId;
  if (layer.type === 'image' && layer.assetId !== image.assetId) {
    layer.assetId = image.assetId;
    // These belong to the picture of the template.
    clearImageEditState(layer);
    delete layer.crop;
    const focus = assets.find(({ id }) => id === image.assetId)?.focalPoint;
    if (focus) layer.focalPoint = focus;
    else delete layer.focalPoint;
  }
}

/** Every QR code the campaign shows. */
export function qrSpecs(campaign: Campaign, template: CalqoArtboard): QrSpec[] {
  const specs = new Map<string, QrSpec>();
  for (const layer of flattenLayers(template.layers)) {
    if (layer.type !== 'svg' || !layer.qr) continue;
    const field = campaign.fields.find((item) => item.layer === layer.id);
    if (!field) continue;
    for (const record of campaign.records) {
      const value = record.values[field.column]?.trim();
      if (!value) continue;
      const spec = qrFor(layer.qr, value);
      specs.set(qrKey(spec), spec);
    }
  }
  return [...specs.values()];
}

/** Hash the layers of a post, by layer id and in their order. */
export function measureLayers(
  layers: CalqoLayer[],
  from: ReadonlyMap<string, string>,
  out: Record<string, Made> = {},
  parent?: GroupLayer,
): Record<string, Made> {
  for (const layer of layers) {
    const source = from.get(layer.id);
    if (source) out[layer.id] = { from: source, ...measure(layer, parent) };
    if (layer.type === 'group') measureLayers(layer.children, from, out, layer);
  }
  return out;
}

export function buildPost(
  project: CalqoProject,
  campaign: Campaign,
  record: CampaignRecord,
  format: CampaignFormat,
  qr: QrAssets,
): CalqoArtboard {
  const template = project.artboards.find(({ id }) => id === campaign.template);
  if (!template) throw new Error('The template of this campaign is gone.');
  const locales = localesOf(project, campaign);
  // Component instances become plain layers: a post shows its own content, and
  // changes to the component reach it through the template.
  const layers = template.layers.map(detachedCopy);
  const source = flattenLayers(layers);
  for (const layer of source)
    fill(layer, campaign, record, project.assets, qr, locales);

  // The template may have been resized since the format was chosen.
  const { width, height } = format.id === TEMPLATE_FORMAT ? template : format;
  const same = width === template.width && height === template.height;
  const filled: CalqoArtboard = { ...template, layers };
  const board: CalqoArtboard = same
    ? {
        ...structuredClone(filled),
        id: createId('ab'),
        layers: cloneLayersWithNewIds(layers),
      }
    : resizeCopy(filled, { ...format, width, height }, locales);
  const flat = flattenLayers(board.layers);
  const from = new Map(flat.map((layer, i) => [layer.id, source[i].id]));
  if (same) {
    const mapped = new Set(campaign.fields.map(({ layer }) => layer));
    fitLayers(
      board.layers,
      locales,
      new Set(
        flat
          .filter((layer) => mapped.has(from.get(layer.id)!))
          .map(({ id }) => id),
      ),
    );
    board.preset = template.preset;
  }
  delete board.carousel;
  delete board.transfer;
  board.name = postName(campaign, record, format);
  board.campaign = {
    id: campaign.id,
    record: record.id,
    format: format.id,
    name: board.name,
    ...measureBoard(board),
    layers: measureLayers(board.layers, from),
  };
  return board;
}
