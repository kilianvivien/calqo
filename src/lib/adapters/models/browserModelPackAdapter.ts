import { createInstallerModelPackAdapter } from './packInstaller';
import { opfsPackFileSystem } from './opfsPackFileSystem';

export const browserModelPackAdapter =
  createInstallerModelPackAdapter(opfsPackFileSystem);
