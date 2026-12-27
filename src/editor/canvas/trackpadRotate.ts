/** Two fingers on a trackpad can pinch and turn at once. One gesture does one
 * thing: whichever passes its threshold first wins until the fingers lift. */
export type TrackpadIntent = 'zoom' | 'rotate';

const ZOOM_THRESHOLD = 0.04;
const ROTATE_THRESHOLD = 6;
/** How close to an eighth of a turn a layer settles on it, in degrees. */
const SNAP_RANGE = 3;

/** What the gesture means so far, or null while it could still be either. */
export function trackpadIntent(
  scale: number,
  rotation: number,
): TrackpadIntent | null {
  const zoom = Math.abs(scale - 1) / ZOOM_THRESHOLD;
  const turn = Math.abs(rotation) / ROTATE_THRESHOLD;
  if (Math.max(zoom, turn) < 1) return null;
  return turn > zoom ? 'rotate' : 'zoom';
}

/** The angle to show, from the one the layer had and how far the fingers have
 * turned. `snapped` is set while it rests on a multiple of 45°. */
export function turnedAngle(
  start: number,
  turned: number,
  snap: boolean,
): { angle: number; snapped: boolean } {
  const raw = start + turned;
  const nearest = Math.round(raw / 45) * 45;
  const snapped = snap && Math.abs(raw - nearest) <= SNAP_RANGE;
  // Same range as the rotation handle: -180 to 180.
  const angle = snapped ? nearest : raw;
  const wrapped = ((((angle + 180) % 360) + 360) % 360) - 180;
  return { angle: wrapped === -180 ? 180 : wrapped, snapped };
}
