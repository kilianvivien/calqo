import type { Camera, LayerAnimation, MotionOrigin } from '@/lib/schema';

/** Which animation theme made some motion, and whether it is still as the theme
 * left it. The digest covers everything but the origin itself, in a fixed key
 * order, so saving and opening a project keeps it. */

const stable = (_key: string, value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)),
      )
    : value;

function motionMark(motion: LayerAnimation | Camera): string {
  const text = JSON.stringify({ ...motion, theme: undefined }, stable);
  let hash = 5381;
  for (let i = 0; i < text.length; i++)
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

/** The theme that made this motion, unless somebody edited it since. */
export function motionOrigin(
  animation: LayerAnimation | undefined,
): MotionOrigin | null {
  if (animation?.mode !== 'preset' || !animation.theme) return null;
  return animation.theme.mark === motionMark(animation)
    ? animation.theme
    : null;
}

export function stampMotion(
  animation: Extract<LayerAnimation, { mode: 'preset' }>,
  { id, pace, intensity }: Omit<MotionOrigin, 'mark'>,
): LayerAnimation {
  return {
    ...animation,
    theme: { id, pace, intensity, mark: motionMark(animation) },
  };
}

/** The same for the camera of a scene. */
export function cameraOrigin(camera: Camera | undefined): MotionOrigin | null {
  return camera?.theme && camera.theme.mark === motionMark(camera)
    ? camera.theme
    : null;
}

export function stampCamera(
  camera: Camera,
  { id, pace, intensity }: Omit<MotionOrigin, 'mark'>,
): Camera {
  return {
    ...camera,
    theme: { id, pace, intensity, mark: motionMark(camera) },
  };
}
