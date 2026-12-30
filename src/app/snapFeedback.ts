import { desktop } from '@/lib/adapters';
import { useUiStore, type CanvasGuide } from '@/lib/state/uiStore';

const key = (guide: CanvasGuide) =>
  `${guide.axis}${Math.round(guide.position * 100)}`;

/** Tap the trackpad when something snaps into place. */
export function tickOnSnap(): void {
  if (desktop.isMac) void desktop.tick().catch(() => undefined);
}

/** Tap the trackpad once when a layer snaps to a new guide, not on every frame
 * it stays there. Guides already follow the Snap setting. */
export function installSnapFeedback(): () => void {
  if (!desktop.isMac) return () => {};
  return useUiStore.subscribe(({ guides }, previous) => {
    if (guides === previous.guides || guides.length === 0) return;
    const held = new Set(previous.guides.map(key));
    if (guides.some((guide) => !held.has(key(guide))))
      tickOnSnap();
  });
}
