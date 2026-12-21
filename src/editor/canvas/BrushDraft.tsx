import { strokeLookConfig } from './strokeStyle';
import { Line } from 'react-konva';
import type { ShapeDefaults } from '@/lib/state/uiStore';
import { BRUSH_STYLES, brushWidths } from '../commands/projectCommands';
import { pressureOutlinePoints, type PressureTrace } from './freehandGeometry';

export function BrushDraft({
  points,
  defaults,
  trace,
}: {
  points: number[];
  defaults: ShapeDefaults;
  trace: PressureTrace | null;
}) {
  const brush = BRUSH_STYLES[defaults.brushStyle];
  const width = defaults.brushSize * (brush.widthScale ?? 1);
  const widths = brushWidths(
    defaults.brushStyle,
    points,
    width,
    trace?.real ? trace.values : undefined,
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
