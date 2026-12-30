import { desktop } from '@/lib/adapters';
import { setPreviewSaving } from '@/editor/animation/previewRate';

/** Follow Low Power Mode and heat on the Mac. Only previews do less. Exports
 * never read this. */
export function installPowerSaving(): () => void {
  let disposed = false;
  let stop: (() => void) | undefined;
  const receive = (saving: boolean) => {
    if (!disposed) setPreviewSaving(saving);
  };
  void desktop
    .onSavingPower(receive)
    .then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
      return desktop.savingPower();
    })
    .then(receive)
    .catch(() => undefined);
  return () => {
    disposed = true;
    stop?.();
    setPreviewSaving(false);
  };
}
