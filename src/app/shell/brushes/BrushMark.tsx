import { BRUSH_STYLES, brushWidths } from '@/editor/commands/projectCommands';
import { pressureOutlinePoints } from '@/editor/canvas/freehandGeometry';
import type { BrushSettings } from '@/editor/brushes/savedBrushes';

/** The line every brush is shown with, and a hand pressing down and easing off
 * along it. */
const WAVE = Array.from({ length: 81 }, (_, i) => [
  10 + i * 2.5,
  32 - 14 * Math.sin((i * Math.PI) / 40),
]).flat();
const PRESS = Array.from({ length: 81 }, (_, i) =>
  Math.sin((i * Math.PI) / 80),
);

/** One stroke as an SVG group, at the size it has on the canvas at 100%. */
export function BrushMark({
  settings,
  points = WAVE,
  pressures,
}: {
  settings: BrushSettings;
  points?: number[];
  /** `true` presses along the sample line. Absent draws as a mouse does. */
  pressures?: number[] | true;
}) {
  const { brushStyle, brushSize, brushOpacity, brushDynamics } = settings;
  const brush = BRUSH_STYLES[brushStyle];
  const width = brushSize * (brush.widthScale ?? 1);
  const widths = brushWidths(
    brushStyle,
    points,
    width,
    pressures === true ? PRESS : pressures,
    brushDynamics,
  );
  const outline = widths && pressureOutlinePoints(points, widths);
  return (
    <g
      opacity={(brush.opacity * brushOpacity) / 100}
      style={{
        filter:
          brush.look === 'glow'
            ? 'drop-shadow(0 0 5px currentColor)'
            : undefined,
      }}
    >
      {outline && outline.length >= 6 ? (
        <polygon points={outline.join(' ')} fill="currentColor" />
      ) : (
        <polyline
          points={points.join(' ')}
          stroke="currentColor"
          fill="none"
          strokeWidth={width}
          strokeLinecap={brush.cap}
          strokeLinejoin="round"
          strokeDasharray={
            brush.style === 'dashed' ? `${width * 3} ${width * 2}` : undefined
          }
        />
      )}
    </g>
  );
}
