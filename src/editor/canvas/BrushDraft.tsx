import { strokeLookConfig } from './strokeStyle';
import { useSyncExternalStore } from 'react';
import { Line } from 'react-konva';
import type { ShapeDefaults } from '@/lib/state/uiStore';
import { BRUSH_STYLES, brushWidths } from '../commands/projectCommands';
import { pressureOutlinePoints, stabilizeStroke } from './freehandGeometry';
import type { StrokeDraft } from './strokeDraft';

/** Shows the stabilized line, so what you see while the pen is down is exactly
 * what pen-up commits. */
export function BrushDraft({
  stroke,
  defaults,
}: {
  stroke: StrokeDraft;
  defaults: ShapeDefaults;
}) {
  useSyncExternalStore(stroke.subscribe, stroke.getVersion);
  if (!stroke.points) return null;
  const points = stabilizeStroke(stroke.points, defaults.brushStabilizer);
  if (points.length < 4) return null;
  const { trace } = stroke;
  const brush = BRUSH_STYLES[defaults.brushStyle];
  const width = defaults.brushSize * (brush.widthScale ?? 1);
  const widths = brushWidths(
    defaults.brushStyle,
    points,
    width,
    trace.real ? trace.values : undefined,
    defaults.brushDynamics,
  );
  const ribbon = widths && pressureOutlinePoints(points, widths);
  const color = defaults.stroke;
  const {
    shadowColor,
    shadowBlur,
    shadowOpacity,
    shadowOffsetX,
    shadowOffsetY,
  } = strokeLookConfig({ color, width, look: brush.look });
  const common = {
    listening: false,
    opacity: (brush.opacity * defaults.brushOpacity) / 100,
    lineJoin: 'round' as const,
    shadowColor,
    shadowBlur,
    shadowOpacity,
    shadowOffsetX,
    shadowOffsetY,
  };
  return ribbon && ribbon.length >= 6 ? (
    <Line {...common} points={ribbon} closed fill={color} />
  ) : (
    <Line
      {...common}
      points={points}
      stroke={color}
      strokeWidth={width}
      tension={brush.tension}
      lineCap={brush.cap}
      dash={brush.style === 'dashed' ? [width * 3, width * 2] : undefined}
    />
  );
}
