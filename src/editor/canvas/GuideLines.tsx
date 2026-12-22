import { Line } from 'react-konva';
import { useUiStore } from '@/lib/state/uiStore';

/** Snap guides. They change on every drag frame, so they subscribe here rather
 * than re-rendering the stage around them. */
export function GuideLines({
  width,
  height,
  scale,
  listening,
}: {
  width: number;
  height: number;
  /** Screen pixels per artboard unit, to keep the lines hairline-thin. */
  scale: number;
  listening?: boolean;
}) {
  const guides = useUiStore((s) => s.guides);
  return guides.map((guide) => (
    <Line
      key={`${guide.axis}-${guide.position}`}
      points={
        guide.axis === 'x'
          ? [guide.position, 0, guide.position, height]
          : [0, guide.position, width, guide.position]
      }
      stroke="#007AFF"
      strokeWidth={1 / scale}
      dash={[8 / scale, 5 / scale]}
      listening={listening}
    />
  ));
}
