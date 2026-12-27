import { FIXTURE_IDS, type FixtureId } from './fixtures';
import {
  FULL,
  openOnly,
  pixelDifference,
  QUICK,
  renderReference,
  runFixture,
  trackLaunch,
  type RunOptions,
} from './runner';
import { files } from '@/lib/adapters';

/** Developer-only controls, compiled in by `vite build --mode bench`. English
 * only, because no release contains them. */

async function fixtureFile(id: FixtureId): Promise<File> {
  const response = await fetch(`/bench/${id}.calqo`);
  if (!response.ok)
    throw new Error(`Fixture ${id} is missing from this build.`);
  return new File([await response.blob()], `${id}.calqo`);
}

const api = {
  open: async (id: FixtureId) => openOnly(await fixtureFile(id)),
  run: async (id: FixtureId, options: RunOptions) =>
    runFixture(id, await fixtureFile(id), options),
  reference: async (id: FixtureId, width: number) =>
    renderReference(await fixtureFile(id), width),
  pixelDifference,
  core: async () => (await import('./core')).benchmarkCore(),
  renderer: async () =>
    (await import('./renderer')).benchmarkRenderer(fixtureFile),
  QUICK,
  FULL,
};
declare global {
  interface Window {
    calqoBench?: typeof api;
  }
}
window.calqoBench = api;
void trackLaunch();

/** `?bench` in Chrome is driven by scripts/bench/run.mjs, without the panel. */
if (!new URLSearchParams(location.search).has('bench')) {
  const panel = document.createElement('div');
  panel.style.cssText =
    'position:fixed;left:12px;bottom:12px;z-index:9999;display:flex;gap:6px;padding:8px;' +
    'font:12px system-ui;background:#fff;color:#111;border:1px solid #999;border-radius:8px';
  const select = document.createElement('select');
  for (const id of FIXTURE_IDS) select.add(new Option(id, id));
  const status = document.createElement('span');
  const button = (
    label: string,
    action: (id: FixtureId) => Promise<object>,
  ) => {
    const element = document.createElement('button');
    element.textContent = label;
    element.onclick = async () => {
      const id = select.value as FixtureId;
      const buttons = panel.querySelectorAll('button');
      buttons.forEach((b) => (b.disabled = true));
      status.textContent = 'Running…';
      try {
        const result = await action(id);
        await files.downloadBlob(
          new Blob([JSON.stringify(result, null, 2)], {
            type: 'application/json',
          }),
          `calqo-bench-${id}-${label.toLowerCase().replace(/\W+/g, '-')}.json`,
        );
        status.textContent = 'Done';
      } catch (error) {
        status.textContent = String(error);
      } finally {
        buttons.forEach((b) => (b.disabled = false));
      }
    };
    return element;
  };
  panel.append(
    select,
    button('Open once', api.open),
    button('Quick run', (id) => api.run(id, QUICK)),
    button('Full run', (id) => api.run(id, FULL)),
    button('Compare core', () => api.core()),
    button('Compare renderers', () => api.renderer()),
    status,
  );
  document.body.append(panel);
}
