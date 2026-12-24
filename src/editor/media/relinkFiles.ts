import type { CalqoAssetRef, CalqoProject } from '@/lib/schema';
import type { AssetLayerRef } from '@/editor/assets/missingAssets';
import { hashBlob } from '@/lib/utils/hashBlob';
import { sanitizeSvg, SVG_MIME } from '@/lib/utils/svg';

/** Finds the files of a project again after they were moved or lost (1.3). */

/** Enough of a missing asset to look for its file. */
export type LostAsset = Pick<CalqoAssetRef, 'id' | 'kind' | 'name' | 'hash'>;

export interface FileMatch {
  assetId: string;
  file: File;
  /** `content` is the same file for certain. A matching name may be another
   * version of it, so someone has to confirm it. */
  by: 'content' | 'name';
}

const IMAGE = /\.(png|jpe?g|webp|gif|avif|bmp|svg|heic|tiff?)$/i;
export const isImageFile = (file: Pick<File, 'name' | 'type'>) =>
  file.type.startsWith('image/') || (!file.type && IMAGE.test(file.name));
export const isSvgFile = (file: Pick<File, 'name' | 'type'>) =>
  file.type === SVG_MIME || /\.svg$/i.test(file.name);

const key = (name: string) =>
  name.split(/[\\/]/).pop()!.normalize('NFC').toLowerCase();

async function contentHash(file: File): Promise<string | undefined> {
  // Stored SVGs were cleaned on import, so compare the cleaned file.
  if (isSvgFile(file)) {
    const clean = sanitizeSvg(await file.text());
    return clean ? hashBlob(new Blob([clean])) : undefined;
  }
  return hashBlob(file);
}

/** Match files to missing assets, first by content, then by name. A name that
 * several files share is left for the user to pick. */
export async function matchFiles(
  lost: LostAsset[],
  files: File[],
  options: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
): Promise<FileMatch[]> {
  const usable = files.filter(isImageFile);
  const byHash = new Map(
    lost.flatMap((asset) => (asset.hash ? [[asset.hash, asset]] : [])),
  ) as Map<string, LostAsset>;
  const found = new Map<string, FileMatch>();
  // Files with the right name are most likely the right ones, so start there.
  const names = new Set(lost.map((asset) => key(asset.name)));
  const queue = [...usable].sort(
    (a, b) => Number(names.has(key(b.name))) - Number(names.has(key(a.name))),
  );
  let open = byHash.size;
  for (const [i, file] of queue.entries()) {
    options.signal?.throwIfAborted();
    if (!open) break;
    const hash = await contentHash(file).catch(() => undefined);
    if (hash && byHash.has(hash)) {
      for (const asset of lost)
        if (asset.hash === hash && !found.has(asset.id))
          found.set(asset.id, { assetId: asset.id, file, by: 'content' });
      byHash.delete(hash);
      open--;
    }
    options.onProgress?.(i + 1);
  }
  for (const asset of lost) {
    if (found.has(asset.id)) continue;
    const same = usable.filter(
      (file) =>
        key(file.name) === key(asset.name) &&
        isSvgFile(file) === (asset.kind === 'svg'),
    );
    if (same.length === 1)
      found.set(asset.id, { assetId: asset.id, file: same[0], by: 'name' });
  }
  return [...found.values()];
}

/** The artboards a set of references touches, each once. */
export function affectedBoards(
  project: CalqoProject,
  refs: AssetLayerRef[],
): { id: string; name: string }[] {
  const ids = new Set(refs.map((ref) => ref.artboardId));
  const parts = new Set(
    (project.components ?? [])
      .filter((component) => ids.has(component.id))
      .map(({ id }) => id),
  );
  return project.artboards
    .filter(
      (board) =>
        ids.has(board.id) ||
        (parts.size > 0 && usesComponent(board.layers, parts)),
    )
    .map(({ id, name }) => ({ id, name }));
}

function usesComponent(
  layers: CalqoProject['artboards'][number]['layers'],
  ids: Set<string>,
): boolean {
  return layers.some(
    (layer) =>
      layer.type === 'group' &&
      ((!!layer.component && ids.has(layer.component.id)) ||
        usesComponent(layer.children, ids)),
  );
}
