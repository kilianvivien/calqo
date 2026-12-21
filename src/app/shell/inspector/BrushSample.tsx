import type { BrushStyle } from '@/lib/state/uiStore';
import { BRUSH_STYLES, brushWidths } from '@/editor/commands/projectCommands';
import { pressureOutlinePoints } from '@/editor/canvas/freehandGeometry';

const sample = Array.from({ length: 101 }, (_, i) => [
  20 + i * 1.8,
  34 - 15 * Math.sin((i * Math.PI) / 45),
]).flat();

export function BrushSample({
  preset,
  size = 9,
  flow = 100,
  dynamics = 100,
  color = 'currentColor',
  actualWidth,
}: {
  preset: BrushStyle;
  size?: number;
  flow?: number;
  dynamics?: number;
  color?: string;
  actualWidth?: number;
}) {
  const brush = BRUSH_STYLES[preset];
  const width = actualWidth ?? size * (brush.widthScale ?? 1);
  const widths = brushWidths(preset, sample, width, undefined, dynamics);
  const outline = widths && pressureOutlinePoints(sample, widths);
  const pad = Math.max(0, width - 16);
  return (
    <svg
      aria-hidden="true"
      className="w-full"
      style={{ height: color === 'currentColor' ? 24 : 68 }}
      viewBox={`${-pad} ${-pad} ${220 + pad * 2} ${68 + pad * 2}`}
    >
      <g
        opacity={(brush.opacity * flow) / 100}
        style={{
          filter:
            brush.look === 'glow' ? `drop-shadow(0 0 5px ${color})` : undefined,
        }}
      >
        {outline ? (
          <polygon points={outline.join(' ')} fill={color} />
        ) : (
          <polyline
            points={sample.join(' ')}
            stroke={color}
            fill="none"
            strokeWidth={width}
            strokeLinecap={brush.cap}
            strokeLinejoin="round"
            strokeDasharray={
              brush.style === 'dashed' ? `${width * 3} ${width * 2}` : undefined
            }
          />
        )}
        {brush.look === 'sketch' && (
          <polyline
            points={sample.join(' ')}
            fill="none"
            stroke={color}
            transform="translate(0 6)"
            opacity=".6"
          />
        )}
      </g>
    </svg>
  );
}
