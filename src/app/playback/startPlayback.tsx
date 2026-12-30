import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/lib/i18n';
import { desktop } from '@/lib/adapters';
import { patchKonvaTextFont } from '@/editor/canvas/konvaTextFont';
import { PlaybackApp } from './PlaybackApp';

/** The playback window has no editor: no tabs, no storage writes, no menus. */
export async function startPlayback(
  container: HTMLElement,
  source: string,
): Promise<void> {
  await patchKonvaTextFont();
  // Its background is always black. Only motion follows the system.
  const system = await desktop.appearance().catch(() => null);
  document.documentElement.toggleAttribute(
    'data-reduce-motion',
    !!system?.reduceMotion,
  );
  createRoot(container).render(
    <StrictMode>
      <PlaybackApp source={source} />
    </StrictMode>,
  );
}
