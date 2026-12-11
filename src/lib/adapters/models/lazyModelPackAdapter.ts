import type { ModelPackAdapter } from './ModelPackAdapter';

/** Loads the pack installer on first use, so the manifest schema, hashing and
 * storage code stay out of the startup bundle. */
export function lazyModelPackAdapter(
  load: () => Promise<ModelPackAdapter>,
): ModelPackAdapter {
  let adapter: Promise<ModelPackAdapter> | null = null;
  const get = () => (adapter ??= load());
  return {
    read: async (manifest) => {
      const adapter = await get();
      if (!adapter.read) throw Error('Model reading unavailable');
      return adapter.read(manifest);
    },
    status: async (manifest) => (await get()).status(manifest),
    install: async (manifest, options) =>
      (await get()).install(manifest, options),
    remove: async (packId) => (await get()).remove(packId),
    freeBytes: async () => (await get()).freeBytes(),
  };
}
