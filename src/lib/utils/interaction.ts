import { useEffect, useState } from 'react';

/** Whether the user is dragging, typing or scrolling right now. Background work
 * such as thumbnails and checks waits for them to finish. */

const TYPING_MS = 400;
const SCROLL_MS = 200;
/** Never hold work back for longer than this, in case an "up" event is lost. */
const MAX_WAIT_MS = 8_000;
const POLL_MS = 80;

let pressed = false;
let busyUntil = 0;

const busyFor = (ms: number) => {
  busyUntil = Math.max(busyUntil, performance.now() + ms);
};

if (typeof window !== 'undefined') {
  const on = (type: string, handler: (event: never) => void) =>
    window.addEventListener(type, handler as EventListener, {
      capture: true,
      passive: true,
    });
  const release = () => {
    pressed = false;
  };
  on('pointerdown', () => {
    pressed = true;
  });
  on('pointermove', (event: PointerEvent) => {
    if (!event.buttons) pressed = false;
  });
  on('pointerup', release);
  on('pointercancel', release);
  on('dragend', release);
  window.addEventListener('blur', release);
  on('keydown', () => busyFor(TYPING_MS));
  on('input', () => busyFor(TYPING_MS));
  on('wheel', () => busyFor(SCROLL_MS));
}

export const isInteracting = (): boolean =>
  pressed || performance.now() < busyUntil;

/** Run `task` now, or as soon as the user pauses. Returns a cancel function. */
export function whenSettled(task: () => void): () => void {
  if (!isInteracting()) {
    task();
    return () => {};
  }
  const start = performance.now();
  const timer = window.setInterval(() => {
    if (isInteracting() && performance.now() - start < MAX_WAIT_MS) return;
    window.clearInterval(timer);
    task();
  }, POLL_MS);
  return () => window.clearInterval(timer);
}

/** `value`, held back while the user is dragging or typing. */
export function useSettled<T>(value: T): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => whenSettled(() => setSettled(() => value)), [value]);
  return settled;
}
