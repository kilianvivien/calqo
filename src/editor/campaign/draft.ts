import type {
  CalqoArtboard,
  Campaign,
  CampaignFormat,
  CampaignRecord,
  LocaleCode,
} from '@/lib/schema';
import { ARTBOARD_PRESETS } from '@/lib/schema';
import { COLLECTION_LIMITS } from '@/lib/schema/budgets';
import { createId } from '@/lib/utils/ids';
import { gapsOf, TEMPLATE_FORMAT } from './build';
import { fieldTargets, guessFields } from './fields';

/** Turning a pasted table into a campaign, or into a new version of one. */

export const MAX_RECORDS = COLLECTION_LIMITS.records;
export const MAX_COLUMNS = COLLECTION_LIMITS.columns;

const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

export const templateFormat = (
  board: CalqoArtboard,
  name: string,
): CampaignFormat => ({
  id: TEMPLATE_FORMAT,
  name,
  width: board.width,
  height: board.height,
});

/** Formats to offer: the template's own size, then the social presets. */
export function formatChoices(
  board: CalqoArtboard,
  label: (id: string, name: string) => string,
): CampaignFormat[] {
  const own = Object.values(ARTBOARD_PRESETS).find(
    ({ id }) => id === board.preset,
  );
  return [
    templateFormat(board, own ? label(own.id, own.name) : board.name),
    ...Object.values(ARTBOARD_PRESETS)
      .filter(({ id }) => id !== board.preset && !id.startsWith('screen-'))
      .map(({ id, name, width, height }) => ({
        id,
        name: label(id, name),
        width,
        height,
      })),
  ];
}

/** Read rows into columns and records. Rows and columns that were there before
 * keep their ids, so the posts made from them are updated instead of made
 * again. */
export function importRows(
  previous: Campaign | null,
  rows: string[][],
  header: boolean,
  template: CalqoArtboard,
  locales: readonly LocaleCode[],
  names: { campaign: string; column: (n: number) => string; format: string },
): Campaign {
  const [head = []] = rows;
  const body = (header ? rows.slice(1) : rows).slice(0, MAX_RECORDS);
  const free = [...(previous?.columns ?? [])];
  const columns = head.slice(0, MAX_COLUMNS).map((cell, i) => {
    const name = ((header && cell) || names.column(i + 1)).slice(0, 200);
    const at = free.findIndex((column) => same(column.name, name));
    return at < 0
      ? { id: createId('column'), name }
      : { ...free.splice(at, 1)[0], name };
  });
  const values = (cells: string[]) =>
    Object.fromEntries(
      columns.map(({ id }, i) => [id, (cells[i] ?? '').slice(0, 10_000)]),
    );
  const kept = previous?.fields.filter((field) =>
    columns.some(({ id }) => id === field.column),
  );
  const fields = kept?.length
    ? kept
    : guessFields(template, columns, locales, (column) =>
        body.map((cells) => values(cells)[column]),
      );
  const title =
    columns.find(({ id }) => id === previous?.title)?.id ??
    // The headline names a product better than its picture or price does.
    fields.find(
      ({ layer }) =>
        fieldTargets(template).find(({ id }) => id === layer)?.kind === 'text',
    )?.column ??
    columns[0]?.id ??
    '';
  const old = [...(previous?.records ?? [])];
  const records: CampaignRecord[] = body.map((cells) => {
    const next = values(cells);
    const at = old.findIndex(
      (record) => next[title] && same(record.values[title] ?? '', next[title]),
    );
    if (at < 0) return { id: createId('record'), values: next };
    const [record] = old.splice(at, 1);
    // A picture stays with its cell for as long as the cell names it.
    const images = Object.fromEntries(
      Object.entries(record.images ?? {}).filter(
        ([column]) => next[column] === record.values[column],
      ),
    );
    return {
      id: record.id,
      values: next,
      ...(Object.keys(images).length ? { images } : {}),
    };
  });
  return {
    ...(previous ?? {
      id: createId('campaign'),
      name: names.campaign,
      template: template.id,
      formats: [templateFormat(template, names.format)],
    }),
    columns,
    title,
    records,
    fields,
  };
}

const fileKey = (name: string) =>
  name.trim().split(/[\\/]/).pop()!.normalize('NFC').toLowerCase();
const withoutExtension = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/, '');

/** Which chosen files belong to which cells of the image columns. A cell may
 * leave out the extension. */
export function matchImages(
  campaign: Campaign,
  columns: string[],
  files: File[],
): { record: string; column: string; file: File }[] {
  const exact = new Map(files.map((file) => [fileKey(file.name), file]));
  const loose = new Map<string, File | null>();
  for (const file of files) {
    const key = withoutExtension(fileKey(file.name));
    // Two files with one name and different types: nobody can tell which.
    loose.set(key, loose.has(key) ? null : file);
  }
  return campaign.records.flatMap((record) =>
    columns.flatMap((column) => {
      const cell = record.values[column];
      if (!cell?.trim()) return [];
      const key = fileKey(cell);
      const file = exact.get(key) ?? loose.get(withoutExtension(key));
      return file ? [{ record: record.id, column, file }] : [];
    }),
  );
}

/** The records most likely to show a problem: the first, the one with the most
 * words, and the one with the most gaps. */
export function pickSamples(
  campaign: Campaign,
  template: CalqoArtboard,
): CampaignRecord[] {
  const { records } = campaign;
  const longest = (record: CampaignRecord) =>
    campaign.fields.reduce(
      (sum, { column }) => sum + (record.values[column]?.length ?? 0),
      0,
    );
  const open = (record: CampaignRecord) =>
    gapsOf(campaign, record, template).length;
  const top = (score: (record: CampaignRecord) => number) =>
    [...records].sort((a, b) => score(b) - score(a))[0];
  return [...new Set([records[0], top(longest), top(open), ...records])]
    .filter(Boolean)
    .slice(0, 3);
}
