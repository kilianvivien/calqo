import { Group, Line, Rect } from 'react-konva';
import type { CalqoArtboard } from '@/lib/schema';
import { gridGeometry } from '@/editor/layout/layoutGrid';

/** Column and baseline guides (1.2). Drawn on the editor canvas only. */
export function LayoutGridOverlay({
  artboard,
  zoom,
}: {
  artboard: CalqoArtboard;
  zoom: number;
}) {
  if (!artboard.layoutGrid?.visible) return null;
  const grid = gridGeometry(artboard);
  if (!grid) return null;
  return (
    <Group listening={false}>
      {grid.columns.map((column, i) => (
        <Rect
          key={i}
          x={column.x}
          y={0}
          width={column.width}
          height={artboard.height}
          fill="rgba(255,59,48,0.07)"
          stroke="rgba(255,59,48,0.35)"
          strokeWidth={1 / zoom}
        />
      ))}
      {grid.ys.map((y) => (
        <Line
          key={y}
          points={[0, y, artboard.width, y]}
          stroke="rgba(0,122,255,0.28)"
          strokeWidth={1 / zoom}
        />
      ))}
    </Group>
  );
}
