import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  beginHistoryCoalescing,
  endHistoryCoalescing,
} from '@/editor/commands/projectCommands';
import { desktop } from '@/lib/adapters';

/** Degrees for a px of drag and for a px of two-finger scroll. */
const DRAG = 0.6;
const SCROLL = 0.25;
/** This close to lying flat, it lies flat. */
const SNAP = 3;
const SCROLL_END_MS = 250;

export interface Tilt {
  tiltX: number;
  tiltY: number;
}

const settle = (value: number, limit: number) => {
  const held = Math.max(-limit, Math.min(limit, value));
  const flat = Math.round(held / 180) * 180;
  return Math.abs(held - flat) < SNAP && Math.abs(flat) <= limit
    ? flat
    : Math.round(held);
};
const isFlat = ({ tiltX, tiltY }: Tilt) =>
  tiltX % 180 === 0 && tiltY % 180 === 0;

/**
 * Turns something with a drag, with two fingers on a trackpad or with the arrow
 * keys, as if the hand lay on it. A Mac trackpad taps when it lies flat. One
 * gesture is one step to undo.
 */
export function useTiltGesture<T extends HTMLElement>({
  tilt,
  limit = 180,
  onChange,
}: {
  tilt: Tilt;
  limit?: number;
  onChange: (tilt: Tilt) => void;
}) {
  const ref = useRef<T>(null);
  const now = useRef({ tilt, limit, onChange });
  now.current = { tilt, limit, onChange };
  /** Where the fingers are, before the result snaps. */
  const raw = useRef<(Tilt & { pointer?: number; x: number; y: number }) | null>(
    null,
  );
  const last = useRef(tilt);
  const scrollEnd = useRef(0);

  const begin = (at: { pointer?: number; x: number; y: number }) => {
    beginHistoryCoalescing();
    last.current = now.current.tilt;
    raw.current = { ...now.current.tilt, ...at };
  };
  const end = () => {
    if (!raw.current) return;
    raw.current = null;
    endHistoryCoalescing();
  };
  const turn = (dx: number, dy: number) => {
    const own = raw.current;
    if (!own) return;
    const { limit: most } = now.current;
    own.tiltY = Math.max(-most, Math.min(most, own.tiltY + dx));
    own.tiltX = Math.max(-most, Math.min(most, own.tiltX - dy));
    const next = {
      tiltX: settle(own.tiltX, most),
      tiltY: settle(own.tiltY, most),
    };
    const before = last.current;
    if (next.tiltX === before.tiltX && next.tiltY === before.tiltY) return;
    if (isFlat(next) && !isFlat(before))
      void desktop.tick().catch(() => undefined);
    last.current = next;
    now.current.onChange(next);
  };
  const actions = useRef({ begin, end, turn });
  actions.current = { begin, end, turn };

  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    // React listens passively, and the page must not scroll meanwhile.
    const onWheel = (event: WheelEvent) => {
      // A pinch is a zoom.
      if (event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (raw.current?.pointer !== undefined) return;
      if (!raw.current) actions.current.begin({ x: 0, y: 0 });
      const unit = event.deltaMode === 1 ? 16 : 1;
      // The surface follows the fingers, against the direction of scrolling.
      actions.current.turn(
        -event.deltaX * unit * SCROLL,
        -event.deltaY * unit * SCROLL,
      );
      window.clearTimeout(scrollEnd.current);
      scrollEnd.current = window.setTimeout(
        () => actions.current.end(),
        SCROLL_END_MS,
      );
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
      window.clearTimeout(scrollEnd.current);
      actions.current.end();
    };
  }, []);

  return {
    ref,
    handlers: {
      onPointerDown: (event: PointerEvent<T>) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        window.clearTimeout(scrollEnd.current);
        end();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        begin({ pointer: event.pointerId, x: event.clientX, y: event.clientY });
      },
      onPointerMove: (event: PointerEvent<T>) => {
        const own = raw.current;
        if (own?.pointer !== event.pointerId) return;
        turn((event.clientX - own.x) * DRAG, (event.clientY - own.y) * DRAG);
        own.x = event.clientX;
        own.y = event.clientY;
      },
      onPointerUp: end,
      onPointerCancel: end,
      onDoubleClick: () => onChange({ tiltX: 0, tiltY: 0 }),
      onKeyDown: (event: KeyboardEvent<T>) => {
        // What a double-click does.
        if (event.key === 'Backspace' || event.key === 'Delete') {
          event.preventDefault();
          event.stopPropagation();
          onChange({ tiltX: 0, tiltY: 0 });
          return;
        }
        const step = event.shiftKey ? 15 : 5;
        const by = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step],
        }[event.key];
        if (!by) return;
        event.preventDefault();
        event.stopPropagation();
        onChange({
          tiltX: settle(tilt.tiltX - by[1], limit),
          tiltY: settle(tilt.tiltY + by[0], limit),
        });
      },
    },
  };
}
