import { z } from 'zod';
import { appSettings } from '@/lib/adapters';
import { BRUSH_STYLE_IDS } from '@/lib/schema/brushes';
import type { ShapeDefaults } from '@/lib/state/uiStore';
import { createId } from '@/lib/utils/ids';

/** Named brushes kept on this device, and the packs that share them (1.3). */

export const BRUSH_SETTINGS_KEY = 'brushes.saved';
const PACK_KIND = 'calqo.brushes';
const PACK_VERSION = 1;
export const MAX_BRUSHES = 200;
/** A pack only holds settings, so a larger file is something else. */
export const MAX_PACK_BYTES = 1_000_000;

const settingsSchema = z.object({
  brushStyle: z.enum(BRUSH_STYLE_IDS),
  brushSize: z.number().min(1).max(80),
  brushOpacity: z.number().min(1).max(100),
  brushDynamics: z.number().min(0).max(100),
  brushStabilizer: z.number().int().min(0).max(10),
});
const sharedSchema = z.object({
  name: z.string().trim().min(1).max(64),
  settings: settingsSchema,
});
const brushSchema = sharedSchema.extend({
  id: z.string().min(1).max(128),
  favorite: z.boolean().optional(),
});
export type SavedBrush = z.infer<typeof brushSchema>;
export type BrushSettings = SavedBrush['settings'];

export const pickBrushSettings = (from: ShapeDefaults): BrushSettings => ({
  brushStyle: from.brushStyle,
  brushSize: from.brushSize,
  brushOpacity: from.brushOpacity,
  brushDynamics: from.brushDynamics,
  brushStabilizer: from.brushStabilizer,
});

/** Favorites first, then by name. */
const order = (brushes: SavedBrush[]) =>
  [...brushes].sort(
    (a, b) =>
      Number(!!b.favorite) - Number(!!a.favorite) ||
      a.name.localeCompare(b.name),
  );

export async function listBrushes(): Promise<SavedBrush[]> {
  const stored = z
    .array(z.unknown())
    .safeParse(await appSettings.get(BRUSH_SETTINGS_KEY));
  // One damaged brush should not hide the others.
  return order(
    (stored.data ?? []).flatMap(
      (item) => brushSchema.safeParse(item).data ?? [],
    ),
  );
}

async function store(brushes: SavedBrush[]): Promise<SavedBrush[]> {
  if (brushes.length > MAX_BRUSHES) throw new Error('Too many brushes.');
  const next = order(brushes);
  await appSettings.set(BRUSH_SETTINGS_KEY, next);
  return next;
}

/** `Ink`, `Ink (2)`, … so that two brushes never look the same in the list. */
function freeName(name: string, taken: Set<string>): string {
  const base = name.trim();
  let next = base;
  for (let n = 2; taken.has(next.toLowerCase()); n++) {
    const suffix = ` (${n})`;
    next = base.slice(0, 64 - suffix.length) + suffix;
  }
  taken.add(next.toLowerCase());
  return next;
}

const namesOf = (brushes: SavedBrush[]) =>
  new Set(brushes.map(({ name }) => name.toLowerCase()));

export async function saveBrush(
  name: string,
  settings: BrushSettings,
): Promise<SavedBrush[]> {
  const brushes = await listBrushes();
  return store([
    ...brushes,
    brushSchema.parse({
      id: createId('brush'),
      name: freeName(name, namesOf(brushes)),
      settings,
    }),
  ]);
}

export async function updateBrush(
  id: string,
  patch: Partial<Pick<SavedBrush, 'name' | 'favorite'>>,
): Promise<SavedBrush[]> {
  const brushes = await listBrushes();
  const others = namesOf(brushes.filter((brush) => brush.id !== id));
  return store(
    brushes.map((brush) =>
      brush.id === id
        ? brushSchema.parse({
            ...brush,
            ...patch,
            ...(patch.name ? { name: freeName(patch.name, others) } : {}),
          })
        : brush,
    ),
  );
}

export async function removeBrush(id: string): Promise<SavedBrush[]> {
  return store((await listBrushes()).filter((brush) => brush.id !== id));
}

/** Settings only: no artwork, project names, favorites or dates. */
export const brushPack = (brushes: SavedBrush[]): string =>
  JSON.stringify(
    {
      kind: PACK_KIND,
      version: PACK_VERSION,
      brushes: brushes.map(({ name, settings }) => ({ name, settings })),
    },
    null,
    2,
  );

export type PackProblem = 'invalid' | 'newer';

/** Add the brushes of a pack. Ones that are already there are skipped. */
export async function importBrushPack(
  text: string,
): Promise<
  | { ok: true; added: number; skipped: number; brushes: SavedBrush[] }
  | { ok: false; reason: PackProblem }
> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  const head = z
    .object({ kind: z.literal(PACK_KIND), version: z.number().int().min(1) })
    .safeParse(raw);
  if (!head.success) return { ok: false, reason: 'invalid' };
  if (head.data.version > PACK_VERSION) return { ok: false, reason: 'newer' };
  const pack = z
    .object({ brushes: z.array(sharedSchema).min(1).max(MAX_BRUSHES) })
    .safeParse(raw);
  if (!pack.success) return { ok: false, reason: 'invalid' };
  const brushes = await listBrushes();
  const key = (brush: z.infer<typeof sharedSchema>) =>
    JSON.stringify([
      brush.name.toLowerCase(),
      settingsSchema.parse(brush.settings),
    ]);
  const known = new Set(brushes.map(key));
  const names = namesOf(brushes);
  const fresh = pack.data.brushes.flatMap((brush) => {
    if (known.has(key(brush))) return [];
    known.add(key(brush));
    return [
      {
        id: createId('brush'),
        name: freeName(brush.name, names),
        settings: brush.settings,
      },
    ];
  });
  return {
    ok: true,
    added: fresh.length,
    skipped: pack.data.brushes.length - fresh.length,
    brushes: await store([...brushes, ...fresh]),
  };
}
