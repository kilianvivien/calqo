import { RotateCcw } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { neutralCurve } from '@/editor/canvas/colorCube';
import type { ImageFilters } from '@/lib/schema';

/** Tone curves with five draggable handles. Handles move vertically because
 * the schema stores outputs at fixed quarter inputs, and the line is straight
 * between them because that is how the color cube interpolates. */

const channels = ['rgb', 'r', 'g', 'b'] as const;
type Channel = (typeof channels)[number];
type Curves = NonNullable<ImageFilters['curves']>;

const WIDTH = 200;
const HEIGHT = 140;
const PAD = 9;
/** Presses this close to a handle move it from where it was grabbed. */
const GRAB = 14;

const toX = (index: number) => (index * WIDTH) / 4;
const toY = (value: number) => HEIGHT * (1 - value / 100);
const column = (x: number) =>
  Math.max(0, Math.min(4, Math.round((x / WIDTH) * 4)));
const clampValue = (value: number) =>
  Math.round(Math.max(0, Math.min(100, value)));
const points = (curve: number[]) =>
  curve.map((value, index) => `${toX(index)},${toY(value)}`).join(' ');
const isNeutral = (curve?: number[]) =>
  !curve || curve.every((value, index) => value === neutralCurve[index]);

export function CurveEditor({
  curves,
  onChange,
  onDragStart,
  onDragEnd,
}: {
  curves?: Curves;
  onChange: (patch: Curves) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { t } = useTranslation('editor');
  const [channel, setChannel] = useState<Channel>('rgb');
  const [active, setActive] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ index: number; offset: number } | null>(null);
  const curve = curves?.[channel] ?? neutralCurve;

  function set(index: number, value: number) {
    const next = clampValue(value);
    if (next === curve[index]) return;
    onChange({
      [channel]: curve.map((old, i) => (i === index ? next : old)),
    });
  }
  function locate(event: { clientX: number; clientY: number }) {
    const matrix = svg.current?.getScreenCTM();
    if (!matrix) return null;
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    const at = locate(event);
    if (!at) return;
    event.preventDefault();
    const index = column(at.x);
    const grabbed =
      Math.hypot(at.x - toX(index), at.y - toY(curve[index])) <= GRAB;
    drag.current = {
      index,
      offset: grabbed ? toY(curve[index]) - at.y : 0,
    };
    svg.current
      ?.querySelectorAll<SVGGElement>('[role="slider"]')
      [index]?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    setActive(index);
    onDragStart();
    if (!grabbed) set(index, 100 * (1 - at.y / HEIGHT));
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (!drag.current || !event.isPrimary) return;
    const at = locate(event);
    if (!at) return;
    set(drag.current.index, 100 * (1 - (at.y + drag.current.offset) / HEIGHT));
  }
  function finish() {
    if (!drag.current) return;
    drag.current = null;
    setActive(null);
    onDragEnd();
  }
  function key(event: KeyboardEvent, index: number) {
    const step = event.shiftKey ? 10 : 1;
    const value = {
      ArrowUp: curve[index] + step,
      ArrowRight: curve[index] + step,
      ArrowDown: curve[index] - step,
      ArrowLeft: curve[index] - step,
      PageUp: curve[index] + 10,
      PageDown: curve[index] - 10,
      Home: 0,
      End: 100,
      Delete: neutralCurve[index],
      Backspace: neutralCurve[index],
    }[event.key];
    if (value === undefined) return;
    // The editor would otherwise nudge or delete the selected layer.
    event.preventDefault();
    event.stopPropagation();
    set(index, value);
  }

  return (
    <div className="curve-editor" data-channel={channel}>
      <div className="flex items-center gap-1">
        {channels.map((id) => (
          <button
            type="button"
            className="tool-action curve-channel flex-1"
            data-channel={id}
            aria-pressed={id === channel}
            key={id}
            onClick={() => setChannel(id)}
          >
            {t('photo.' + id)}
            <span
              aria-hidden="true"
              className="curve-dot"
              data-edited={!isNeutral(curves?.[id]) || undefined}
            />
          </button>
        ))}
      </div>
      <svg
        ref={svg}
        className="curve-graph"
        viewBox={`${-PAD} ${-PAD} ${WIDTH + 2 * PAD} ${HEIGHT + 2 * PAD}`}
        role="group"
        aria-label={t('photo.curves')}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onDoubleClick={(event) => {
          // Pointer capture retargets this event from the handle to the graph.
          const at = locate(event);
          if (!at) return;
          const index = column(at.x);
          set(index, neutralCurve[index]);
        }}
      >
        <path
          className="curve-grid"
          d={[0, 1, 2, 3, 4]
            .map((i) => `M${toX(i)} 0V${HEIGHT}M0 ${(i * HEIGHT) / 4}H${WIDTH}`)
            .join('')}
        />
        <path className="curve-neutral" d={`M0 ${HEIGHT}L${WIDTH} 0`} />
        {channels
          .filter((id) => id !== channel && !isNeutral(curves?.[id]))
          .map((id) => (
            <polyline
              key={id}
              className="curve-other"
              data-channel={id}
              points={points(curves![id]!)}
            />
          ))}
        <polygon
          className="curve-area"
          points={`0,${HEIGHT} ${points(curve)} ${WIDTH},${HEIGHT}`}
        />
        <polyline className="curve-line" points={points(curve)} />
        {curve.map((value, index) => (
          <g
            key={index}
            className="curve-handle"
            data-active={active === index || undefined}
            role="slider"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={`${t('photo.' + channel)} ${index * 25}%`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={value}
            transform={`translate(${toX(index)} ${toY(value)})`}
            onKeyDown={(event) => key(event, index)}
          >
            <circle className="curve-hit" r={GRAB} />
            <circle className="curve-knob" r="4.5" />
          </g>
        ))}
        {active !== null && (
          <text
            className="curve-value"
            aria-hidden="true"
            x={Math.max(12, Math.min(WIDTH - 12, toX(active)))}
            y={
              toY(curve[active]) < 24
                ? toY(curve[active]) + 20
                : toY(curve[active]) - 11
            }
          >
            {curve[active]}
          </text>
        )}
      </svg>
      <div className="flex min-h-8 items-center justify-between gap-2">
        <span className="text-[11px] leading-snug text-[var(--calqo-text-3)]">
          {t('photo.curveHint')}
        </span>
        <button
          type="button"
          className="curve-reset"
          disabled={isNeutral(curve)}
          onClick={() => onChange({ [channel]: undefined })}
        >
          <RotateCcw size={12} aria-hidden="true" />
          {t('photo.resetCurve')}
        </button>
      </div>
    </div>
  );
}
