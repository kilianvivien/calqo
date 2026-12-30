import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chooseRenderer,
  createSceneRenderer,
} from '@/editor/rendering/createSceneRenderer';
import type { CalqoArtboard, CalqoLayer } from '@/lib/schema';

const layer = {
  id: 'box',
  name: 'box',
  type: 'shape',
  shape: 'rect',
  x: 10,
  y: 10,
  w: 40,
  h: 40,
  rotation: 0,
  opacity: 1,
  locked: false,
  visible: true,
  fill: { type: 'solid', color: '#000000' },
} as CalqoLayer;
const artboard = {
  id: 'board',
  name: 'board',
  preset: 'custom',
  width: 100,
  height: 100,
  background: { type: 'solid', color: '#ffffff' },
  layers: [layer],
} as CalqoArtboard;

afterEach(() => {
  chooseRenderer('konva');
  vi.restoreAllMocks();
});

describe('scene renderer', () => {
  it('draws with Konva when WebGPU is chosen but missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    chooseRenderer('webgpu');
    const scene = await createSceneRenderer({ artboard, locale: 'en' });
    expect(warn).toHaveBeenCalledOnce();
    expect(scene).not.toHaveProperty('drawnBy');
    await scene.render();
    expect(scene.capture()).toMatchObject({ width: 100, height: 100 });
    scene.dispose();
  });
});
