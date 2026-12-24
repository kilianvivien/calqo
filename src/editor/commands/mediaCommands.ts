import { assetStorage } from '@/lib/adapters';
import type { AssetMeta } from '@/lib/adapters';
import type { CalqoAssetRef } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { rewriteAssetIdsInPlace } from '@/editor/assets/assetRemap';
import { swapFonts } from '@/editor/media/fontSwap';
import { hashBlob } from '@/lib/utils/hashBlob';
import { editProject } from './projectCommands';

/** Commands of the media and font manager (1.3). Each is one undo step. */

export interface AssetReplacement {
  assetId: string;
  blob: Blob;
  meta: AssetMeta;
}

/**
 * Put new files in place of assets, everywhere they are used: layers, fills,
 * list markers, backgrounds, edits, components and campaign tables. Size,
 * position, crop and styling stay. Nothing changes when a file cannot be
 * stored.
 */
export async function relinkAssets(
  projectId: string,
  replacements: AssetReplacement[],
): Promise<CalqoAssetRef[]> {
  if (!projectStore.getState().projects[projectId] || !replacements.length)
    return [];
  const saved: CalqoAssetRef[] = [];
  try {
    for (const { blob, meta } of replacements)
      saved.push(await assetStorage.saveAsset(projectId, blob, meta));
  } catch (error) {
    await Promise.allSettled(
      saved.map(({ id }) => assetStorage.deleteAsset(id)),
    );
    throw error;
  }
  const ids = new Map(
    replacements.map(({ assetId }, i) => [assetId, saved[i].id]),
  );
  editProject(
    projectId,
    (draft) => {
      rewriteAssetIdsInPlace(draft.artboards, ids);
      rewriteAssetIdsInPlace(draft.components, ids);
      rewriteAssetIdsInPlace(draft.campaigns, ids);
      draft.assets = draft.assets.filter((ref) => !ids.has(ref.id));
      draft.assets.push(...saved);
    },
    { undoable: true },
  );
  return saved;
}

/** Put one new file in place of an asset. The optimize flow uses it to swap in
 * a smaller version. */
export async function relinkAsset(
  projectId: string,
  assetId: string,
  blob: Blob,
  meta: AssetMeta,
): Promise<CalqoAssetRef | null> {
  const [asset] = await relinkAssets(projectId, [{ assetId, blob, meta }]);
  return asset ?? null;
}

/** Use other fonts for the ones named, in the whole project. */
export function substituteFonts(
  projectId: string,
  swaps: Map<string, string>,
): void {
  if (!swaps.size) return;
  editProject(projectId, (draft) => swapFonts(draft, swaps), {
    undoable: true,
  });
}

/** Note what the files of an older project contain, so that they can be found
 * again if they go missing. It changes nothing visible, so it is not a step to
 * undo. */
export async function rememberAssetHashes(projectId: string): Promise<void> {
  const project = projectStore.getState().projects[projectId];
  const hashes = new Map<string, string>();
  for (const asset of project?.assets ?? []) {
    if (asset.hash) continue;
    const blob = await assetStorage.getAssetBlob(asset.id).catch(() => null);
    const hash = blob && (await hashBlob(blob).catch(() => undefined));
    if (hash) hashes.set(asset.id, hash);
  }
  if (!hashes.size || !projectStore.getState().projects[projectId]) return;
  editProject(projectId, (draft) => {
    for (const asset of draft.assets) {
      const hash = hashes.get(asset.id);
      if (hash) asset.hash ??= hash;
    }
  });
}
