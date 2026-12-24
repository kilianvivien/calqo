import type {
  CalqoArtboard,
  CalqoProject,
  Campaign,
  LocaleCode,
} from '@/lib/schema';
import { canonical, sha256 } from '@/editor/figma/hash';
import { artboardForLocale } from '@/editor/layout/autoLayout';
import { postKey, recordName } from './build';
import { campaignBoards } from './plan';
import { csvRow } from './table';

/** Names, revisions and the manifest of exported posts (1.3). */

export const TOKENS = [
  'product',
  'locale',
  'format',
  'board',
  'campaign',
  'number',
] as const;
export const DEFAULT_PATTERN = '{locale}/{product}-{format}';

export type Output = NonNullable<Campaign['output']>;
export const outputOf = (project: CalqoProject, campaign: Campaign): Output => {
  const output = campaign.output ?? {
    pattern: DEFAULT_PATTERN,
    type: 'png',
    scale: 1,
    locales: project.contentLocales,
  };
  const locales = output.locales.filter((locale) =>
    project.contentLocales.includes(locale),
  );
  return {
    ...output,
    locales: locales.length ? locales : project.contentLocales,
  };
};

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
/** Bytes that every file system and ZIP reader accepts for one name, with room
 * for a number and an extension. */
const NAME_BYTES = 180;

/** One part of a path that Windows, macOS and Linux all accept. Letters of
 * every script stay. */
export function safeSegment(text: string): string {
  let name = text
    .normalize('NFC')
    // Control and invisible characters.
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '')
    .replace(/[<>:"/\\|?*]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '');
  const encoder = new TextEncoder();
  if (encoder.encode(name).length > NAME_BYTES) {
    let bytes = 0;
    name = [...name]
      .filter((char) => (bytes += encoder.encode(char).length) <= NAME_BYTES)
      .join('')
      .trim();
  }
  return RESERVED.test(name.split('.')[0]) ? `${name}_` : name;
}

/** What two names share on a disk that ignores case. */
const collisionKey = (name: string) =>
  name.normalize('NFKC').toLowerCase().normalize('NFKC');

export interface CampaignFile {
  /** Record, format and language. It stays when the name changes. */
  key: string;
  name: string;
  /** Another file wanted the same name, so this one got a number. */
  renamed: boolean;
  board: CalqoArtboard;
  locale: LocaleCode;
  product: string;
  format: string;
}

/** Every file of the campaign. Names depend on the whole set, never on what is
 * left to export, so that a retry writes the same names. */
export function campaignFiles(
  project: CalqoProject,
  campaign: Campaign,
  output: Output,
): CampaignFile[] {
  const boards = new Map(
    campaignBoards(project, campaign.id).map((board) => [
      postKey(board.campaign!.record, board.campaign!.format),
      board,
    ]),
  );
  const digits = String(campaign.records.length).length;
  const taken = new Set<string>();
  const pattern = output.pattern.trim() || DEFAULT_PATTERN;
  const extension = output.type === 'jpeg' ? 'jpg' : output.type;
  return campaign.records.flatMap((record, i) =>
    campaign.formats.flatMap((format) => {
      const board = boards.get(postKey(record.id, format.id));
      if (!board) return [];
      return output.locales.map((locale) => {
        const values: Record<string, string> = {
          product: recordName(campaign, record),
          locale,
          format: format.name,
          board: board.name,
          campaign: campaign.name,
          number: String(i + 1).padStart(digits, '0'),
        };
        const path = pattern
          .split('/')
          // Slashes inside a value must not make folders.
          .map((part) =>
            safeSegment(
              part.replace(/\{(\w+)\}/g, (token, name: string) =>
                Object.hasOwn(values, name) ? values[name] : token,
              ),
            ),
          )
          .filter(Boolean);
        const base = path.join('/') || safeSegment(values.product) || 'post';
        let name = `${base}.${extension}`;
        for (let n = 2; taken.has(collisionKey(name)); n++)
          name = `${base}-${n}.${extension}`;
        taken.add(collisionKey(name));
        return {
          key: `${postKey(record.id, format.id)}/${locale}`,
          name,
          renamed: name !== `${base}.${extension}`,
          board,
          locale,
          product: values.product,
          format: format.name,
        };
      });
    }),
  );
}

/** A hash of everything that shows in one file. Fields that do not, such as
 * names of layers and words in other languages, leave it as it is. */
export function revisionOf(
  project: CalqoProject,
  board: CalqoArtboard,
  locale: LocaleCode,
  output: Pick<Output, 'type' | 'scale'>,
): string {
  const files = new Map(
    project.assets.map((asset) => [asset.id, asset.hash ?? asset.id]),
  );
  const { width, height, background, layers, timing } = artboardForLocale(
    board,
    locale,
  );
  const words = <T>(values: Record<string, T>) =>
    values[locale] ?? Object.values(values)[0];
  const seen: unknown = JSON.parse(
    JSON.stringify(
      { width, height, background, layers, timing },
      function (this: Record<string, unknown>, key, value) {
        if (key === 'name' || key === 'locked' || key === 'overflow')
          return undefined;
        if (key === 'assetId') return files.get(value) ?? value;
        if (
          (key === 'text' || key === 'runs') &&
          value &&
          !Array.isArray(value)
        )
          if (typeof value === 'object') return words(value);
        return value;
      },
    ),
  );
  const extra =
    output.type === 'mp4' ? (project.clipSettings?.fps ?? 30) : output.scale;
  return sha256(canonical([seen, output.type, extra])).slice(0, 16);
}

export type FileState = 'pending' | 'saved' | 'failed' | 'stale';
export function fileState(
  campaign: Campaign,
  file: CampaignFile,
  revision: string,
): FileState {
  const last = campaign.files?.[file.key];
  if (!last) return 'pending';
  if (last.status === 'failed') return 'failed';
  return last.revision === revision && last.name === file.name
    ? 'saved'
    : 'stale';
}

/** A table of every file with its state, for the ZIP. */
export function manifest(
  campaign: Campaign,
  files: { file: CampaignFile; state: FileState; revision: string }[],
): Blob {
  const rows = [
    [
      'file',
      'product',
      'format',
      'language',
      'width',
      'height',
      'status',
      'revision',
      'exported',
    ],
    ...files.map(({ file, state, revision }) => [
      file.name,
      file.product,
      file.format,
      file.locale,
      String(file.board.width),
      String(file.board.height),
      state === 'saved' ? 'exported' : state,
      revision,
      campaign.files?.[file.key]?.at ?? '',
    ]),
  ];
  // The mark at the start tells spreadsheets that it is UTF-8.
  return new Blob([`\uFEFF${rows.map(csvRow).join('\r\n')}\r\n`], {
    type: 'text/csv',
  });
}
