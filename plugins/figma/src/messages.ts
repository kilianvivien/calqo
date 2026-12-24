import type { FigManifest } from '@/editor/figma/format';
import type { BuildReport } from './build';

/** What the plugin's window and its code in the document tell each other. */
export type ToCode =
  | { type: 'save' }
  | { type: 'build'; manifest: FigManifest; images: [string, Uint8Array][] }
  | { type: 'cancel' };

export type ToWindow =
  | { type: 'selection'; count: number }
  /** Pictures go by names of the plugin's own until the window has hashed
   * them. */
  | {
      type: 'read';
      manifest: FigManifest;
      images: [string, Uint8Array][];
      renders: Uint8Array[];
    }
  | { type: 'built'; report: BuildReport }
  | { type: 'failed'; message: string };

/** The user pressed Cancel. */
export const CANCELLED = 'cancelled';
