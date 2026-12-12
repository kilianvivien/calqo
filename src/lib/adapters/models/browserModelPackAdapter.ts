import { createInstallerModelPackAdapter } from './packInstaller';
import { readModelFile, opfsPackFileSystem } from './opfsPackFileSystem';

import { Sha256 } from '@/lib/models/sha256';
import { ModelPackError, type ModelPackAdapter } from './ModelPackAdapter';

export async function createBrowserModelPackAdapter(): Promise<ModelPackAdapter> {
  const opfs =
    opfsPackFileSystem.supported() &&
    (await navigator.storage.getDirectory().then(
      () => true,
      () => false,
    ));
  const fallback = opfs ? null : await import('./indexedPackFileSystem');
  const installer = createInstallerModelPackAdapter(
    fallback?.indexedPackFileSystem ?? opfsPackFileSystem,
  );
  return {
    ...installer,
    async read(manifest) {
      if ((await installer.status(manifest)) !== 'installed')
        throw new ModelPackError('unsupported', 'Pack not installed');
      const [artifact] = manifest.artifacts;
      const file = fallback
        ? await fallback.readIndexedModelFile(manifest.id, artifact.path)
        : await readModelFile(
            manifest.id,
            manifest.upstream.revision,
            artifact.path,
          );
      if (file.size !== artifact.size)
        throw new ModelPackError('integrity', 'Model size changed');
      const bytes = await file.arrayBuffer();
      if (new Sha256().update(new Uint8Array(bytes)).hex() !== artifact.sha256)
        throw new ModelPackError('integrity', 'Model digest changed');
      return bytes;
    },
  };
}
