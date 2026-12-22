import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@/lib/i18n';
import { patchKonvaTextFont } from '@/editor/canvas/konvaTextFont';
import { App } from '@/app/App';
import { isPhoneLayout } from '@/lib/hooks/useResponsiveMode';

/** Replaces the launch picture in index.html with the app. */
export async function startApp(container: HTMLElement): Promise<void> {
  // Developer benchmark controls (docs/performance/README.md). `MODE` is fixed
  // at build time, so ordinary builds drop this branch and never include the
  // runner.
  if (import.meta.env.MODE === 'bench') void import('@/bench/panel');

  await Promise.all([
    patchKonvaTextFont(),
    isPhoneLayout() && import('@/app/mobile/MobileShell'),
  ]);
  createRoot(container).render(
    <StrictMode>
      <Suspense fallback={null}>
        <App />
      </Suspense>
    </StrictMode>,
  );
}
