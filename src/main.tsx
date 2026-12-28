import '@/styles/globals.css';
import { isTauri } from '@/lib/platform/runtime';
import { openWindowSession } from '@/lib/platform/windowSession';

const root = document.getElementById('root');
if (!root) throw new Error('Root element #root not found');
const container = root;

// The desktop window is created hidden (`visible: false` in tauri.conf.json).
// index.html already shows the right background and the last project, so reveal
// it before loading the editor. show() must not wait for an animation frame:
// those are paused while the window is hidden.
if (isTauri)
  void import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => getCurrentWindow().show())
    .catch(() => undefined);

async function start() {
  const source = new URLSearchParams(location.search).get('playback');
  if (source) {
    const { startPlayback } = await import('./app/playback/startPlayback');
    return startPlayback(container, source);
  }
  // Stores read their window's storage as they load.
  await openWindowSession();
  const { startApp } = await import('./startApp');
  return startApp(container);
}
void start();
