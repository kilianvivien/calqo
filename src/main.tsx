import { StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/globals.css';
import '@/lib/i18n';
import { patchKonvaTextFont } from '@/editor/canvas/konvaTextFont';
import { App } from '@/app/App';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

// Developer benchmark controls (docs/performance/README.md). `MODE` is fixed at
// build time, so ordinary builds drop this branch and never include the runner.
if (import.meta.env.MODE === 'bench') void import('@/bench/panel');

void patchKonvaTextFont().then(() => {
  createRoot(container).render(
    <StrictMode>
      <Suspense fallback={null}>
        <App />
      </Suspense>
    </StrictMode>,
  );
});
