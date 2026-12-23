/** Lets code outside the canvas (native file drops, paste) place content where
 * the pointer is. Coordinates are CSS pixels in the window. */
type StagePoint = (
  clientX: number,
  clientY: number,
) => { x: number; y: number } | null;

let active: StagePoint | null = null;
let pointer: { x: number; y: number } | null = null;

export function registerStagePoint(resolve: StagePoint): () => void {
  active = resolve;
  const track = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY };
  };
  window.addEventListener('pointermove', track, { passive: true });
  return () => {
    window.removeEventListener('pointermove', track);
    if (active === resolve) active = null;
  };
}

/** Artboard point under a window position, or null outside the canvas. */
export function artboardPointAt(clientX: number, clientY: number) {
  return active?.(clientX, clientY) ?? null;
}

/** Artboard point under the pointer when it was last over the canvas. */
export function artboardPointAtPointer() {
  return pointer ? artboardPointAt(pointer.x, pointer.y) : null;
}
