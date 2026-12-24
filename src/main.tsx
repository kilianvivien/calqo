import '@/styles/globals.css';
import { isTauri } from '@/lib/platform/runtime';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

// The desktop window is created hidden (`visible: false` in tauri.conf.json).
// index.html already shows the right background and the last project, so reveal
// it before loading the editor. show() must not wait for an animation frame:
// those are paused while the window is hidden.
if (isTauri)
  void import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => getCurrentWindow().show())
    .catch(() => undefined);

void import('./startApp').then(({ startApp }) => startApp(container));
