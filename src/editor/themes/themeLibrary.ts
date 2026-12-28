import { files, library, type LibraryItemRecord } from '@/lib/adapters';
import { slugifyFileName } from '@/editor/export/calqoFile';
import { createId } from '@/lib/utils/ids';
import { motionThemeSchema, type SavedMotionTheme } from './motionThemes';
import { designThemeSchema, type DesignTheme } from './theme';

/** Design and animation themes saved in the local library, and the file that
 * shares one. A theme holds colors, font names and numbers: no images and no
 * fonts. */

export const THEME_FILE_KIND = 'calqo.theme';
export const MOTION_THEME_FILE_KIND = 'calqo.motion-theme';
type SavedTheme = DesignTheme | SavedMotionTheme;
const isMotion = (theme: SavedTheme): theme is SavedMotionTheme =>
  'enter' in theme;
const MAX_THEME_BYTES = 64 * 1024;

/** The theme of a library item, or null when it is not one Calqo can use. */
export function themeOfItem(item: LibraryItemRecord): DesignTheme | null {
  if (item.kind !== 'theme') return null;
  const parsed = designThemeSchema.safeParse(item.theme);
  return parsed.success
    ? { ...parsed.data, id: item.id, name: item.name }
    : null;
}

/** The animation theme of a library item, or null when there is none. */
export function motionThemeOfItem(
  item: LibraryItemRecord,
): SavedMotionTheme | null {
  if (item.kind !== 'motion') return null;
  const parsed = motionThemeSchema.safeParse(item.theme);
  return parsed.success
    ? { ...parsed.data, id: item.id, name: item.name }
    : null;
}

export async function listSavedThemes(): Promise<DesignTheme[]> {
  const items = await library.listItems();
  return items.flatMap((item) => themeOfItem(item) ?? []);
}

export async function listSavedMotionThemes(): Promise<SavedMotionTheme[]> {
  const items = await library.listItems();
  return items.flatMap((item) => motionThemeOfItem(item) ?? []);
}

/** Save a theme, over the saved one with the same id if there is one. */
export async function saveTheme<T extends SavedTheme>(theme: T): Promise<T> {
  const kind = isMotion(theme) ? 'motion' : 'theme';
  const parsed = (
    kind === 'motion' ? motionThemeSchema : designThemeSchema
  ).parse(theme) as T;
  const existing = await library.getItem(theme.id);
  const own = existing?.kind === kind ? existing : null;
  const now = new Date().toISOString();
  const id = own?.id ?? createId('lib');
  const saved = { ...parsed, id };
  await library.saveItem({
    id,
    kind,
    name: saved.name,
    version: (own?.version ?? 0) + 1,
    createdAt: own?.createdAt ?? now,
    updatedAt: now,
    theme: saved,
    assets: [],
  });
  return saved;
}

export async function exportTheme(theme: SavedTheme): Promise<void> {
  const kind = isMotion(theme) ? MOTION_THEME_FILE_KIND : THEME_FILE_KIND;
  const blob = new Blob(
    [JSON.stringify({ kind, version: 1, theme }, null, 2)],
    { type: 'application/json' },
  );
  await files.downloadBlob(blob, `${slugifyFileName(theme.name)}.calqotheme`);
}

/** Read a shared theme and add it to the library as a new item. */
export async function importTheme(file: Blob): Promise<SavedTheme> {
  if (file.size > MAX_THEME_BYTES)
    throw new Error('This theme file is too large.');
  const raw = JSON.parse(await file.text()) as {
    kind?: unknown;
    theme?: unknown;
  };
  if (raw?.kind === MOTION_THEME_FILE_KIND)
    return saveTheme({
      ...motionThemeSchema.parse(raw.theme),
      id: createId('lib'),
    });
  if (raw?.kind !== THEME_FILE_KIND)
    throw new Error('This is not a Calqo theme.');
  const theme = designThemeSchema.parse(raw.theme);
  return saveTheme({ ...theme, id: createId('lib') });
}
