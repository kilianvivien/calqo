import { Rect } from 'react-konva';
import type { CalqoArtboard } from '@/lib/schema';

export function CarouselGuides({ artboard }: { artboard: CalqoArtboard }) {
  if (!artboard.carousel?.safe) return null;
  return (
    <Rect
      listening={false}
      x={artboard.width * 0.05}
      y={artboard.height * 0.05}
      width={artboard.width * 0.9}
      height={artboard.height * 0.9}
      stroke="#06b6d4"
      strokeWidth={2}
      dash={[10, 8]}
    />
  );
}
