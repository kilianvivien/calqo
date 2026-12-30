import { createOffscreenScene, type CreateOffscreenScene } from './offscreenScene';

export type RendererKind = 'konva' | 'webgpu';

/** The GPU renderer is a prototype. Release builds always use Konva and do not
 * contain it. See docs/spikes/gpu-renderer.md. */
const PROTOTYPE = import.meta.env.DEV || import.meta.env.MODE === 'bench';

let chosen: RendererKind =
  PROTOTYPE &&
  new URLSearchParams(globalThis.location?.search).get('renderer') === 'webgpu'
    ? 'webgpu'
    : 'konva';

/** Used by the benchmark panel, because the Mac app has no address bar. */
export function chooseRenderer(kind: RendererKind): void {
  if (PROTOTYPE) chosen = kind;
}

/** Every animated export draws through this. Konva takes over whenever the GPU
 * is missing, fails, or cannot draw this board exactly. */
export const createSceneRenderer: CreateOffscreenScene = async (input) => {
  if (PROTOTYPE && chosen === 'webgpu') {
    try {
      const { createGpuScene } = await import('./gpu/gpuScene');
      return await createGpuScene(input);
    } catch (error) {
      console.warn('Drawing with Konva instead of the GPU.', error);
    }
  }
  return createOffscreenScene(input);
};
