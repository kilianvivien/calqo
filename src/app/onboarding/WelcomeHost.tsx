import { lazy, Suspense, useEffect, useState } from 'react';
import { useUiStore } from '@/lib/state/uiStore';
import { markWelcomeSeen, shouldWelcome } from './firstRun';

const WelcomeTour = lazy(() => import('./WelcomeTour'));

/** Opens the tour on a first run, in either shell, and hands its closing
 * action to the New project surface of whichever shell is mounted. */
export function WelcomeHost() {
  const open = useUiStore((s) => s.welcomeOpen);
  const setOpen = useUiStore((s) => s.setWelcomeOpen);
  // Each opening starts from the first step with a fresh poster.
  const [visit, setVisit] = useState(0);

  useEffect(() => {
    let alive = true;
    void shouldWelcome().then((show) => {
      if (alive && show) setOpen(true);
    });
    return () => {
      alive = false;
    };
  }, [setOpen]);

  useEffect(() => {
    if (open) setVisit((n) => n + 1);
  }, [open]);

  const close = () => {
    markWelcomeSeen();
    setOpen(false);
  };

  if (visit === 0) return null;
  return (
    <Suspense fallback={null}>
      <WelcomeTour
        key={visit}
        open={open}
        onClose={close}
        onStart={(from) => {
          close();
          window.dispatchEvent(new CustomEvent(`calqo:open-${from}`));
        }}
      />
    </Suspense>
  );
}
