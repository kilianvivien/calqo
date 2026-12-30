import { desktop } from '@/lib/adapters';
import { useProgressStore } from '@/lib/state/progressStore';

/** Show export progress on the Dock icon, whichever screen started it, and keep
 * the Mac working until the export ends. */
export function installDockProgress(): () => void {
  let last: number | null = null;
  const set = (fraction: number | null) => {
    const next = fraction === null ? null : Math.round(fraction * 100) / 100;
    if (next === last) return;
    if ((next === null) !== (last === null))
      void desktop.setBusy(next !== null).catch(() => undefined);
    last = next;
    void desktop.setProgress(next).catch(() => undefined);
  };
  const stop = useProgressStore.subscribe(({ fraction }) => set(fraction));
  return () => {
    stop();
    set(null);
  };
}
