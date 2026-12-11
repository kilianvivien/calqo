import {
  modelPackManifestSchema,
  type ImagingCapability,
  type ModelPackManifest,
} from '@/lib/models/modelPackManifest';

/** Model pack manifests committed in the repo (roadmap-1.0 §4.3). The web and
 * desktop builds read the same files. None ship yet: packs are chosen per
 * capability after the Batch 0 spikes (§9-1), and every manifest must carry a
 * real pinned revision and real sha256 values. */

const files = import.meta.glob<{ default: unknown }>(
  '/src-tauri/resources/models/*-manifest.json',
  { eager: true },
);

export function parseManifests(sources: Record<string, unknown>): {
  manifests: ModelPackManifest[];
  errors: string[];
} {
  const manifests: ModelPackManifest[] = [];
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const [path, raw] of Object.entries(sources)) {
    const parsed = modelPackManifestSchema.safeParse(raw);
    if (!parsed.success) {
      errors.push(
        `${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      );
      continue;
    }
    if (ids.has(parsed.data.id)) {
      errors.push(`${path}: duplicate pack id ${parsed.data.id}`);
      continue;
    }
    ids.add(parsed.data.id);
    manifests.push(parsed.data);
  }
  return { manifests, errors };
}

const loaded = parseManifests(
  Object.fromEntries(
    Object.entries(files).map(([path, mod]) => [path, mod.default]),
  ),
);
for (const error of loaded.errors)
  console.error('[Calqo] invalid model pack manifest', error);

export const BUNDLED_MANIFEST_SOURCES = Object.keys(files);
export const bundledManifests: readonly ModelPackManifest[] = loaded.manifests;

export function manifestsFor(
  capability: ImagingCapability,
): ModelPackManifest[] {
  return bundledManifests.filter(
    (manifest) => manifest.capability === capability,
  );
}

export function findManifest(packId: string): ModelPackManifest | undefined {
  return bundledManifests.find((manifest) => manifest.id === packId);
}
