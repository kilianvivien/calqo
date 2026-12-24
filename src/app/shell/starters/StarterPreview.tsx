import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { ArtboardThumbnail } from '@/editor/canvas/ArtboardThumbnail';
import { MotionThumbnail } from '@/editor/canvas/MotionThumbnail';
import { withTheme } from '@/editor/themes/applyTheme';
import type { DesignTheme } from '@/editor/themes/theme';
import type { CalqoProject } from '@/lib/schema';

const SIZE = { maxWidth: 176, maxHeight: 92 };

/** Card preview. Bundled and user starters carry a pre-rendered thumbnail; it
 * renders live to move, or to show the brand's own colors. */
export function StarterPreview({
  project,
  thumbnail,
  playing = false,
  brand,
}: {
  project: CalqoProject | null;
  thumbnail?: string;
  playing?: boolean;
  brand?: DesignTheme | null;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  // Dozens of live canvases at once would stall the gallery.
  useEffect(() => {
    if (!brand || seen || !box.current) return undefined;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setSeen(true),
      { rootMargin: '80px' },
    );
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [brand, seen]);
  const branded = useMemo(
    () =>
      brand && project && seen
        ? withTheme(project, { theme: brand, variant: 'light' }).project
        : null,
    [brand, project, seen],
  );
  const shown = branded ?? project;
  const board = shown?.artboards[0];
  return (
    <span
      ref={box}
      className="mb-2 grid h-24 w-full grid-rows-1 place-items-center overflow-hidden rounded-[10px] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)]"
    >
      {playing && shown && board ? (
        <span data-testid="starter-motion">
          <MotionThumbnail project={shown} artboard={board} {...SIZE} />
        </span>
      ) : thumbnail && !branded ? (
        <img src={thumbnail} alt="" className="h-full w-full object-contain" />
      ) : shown && board ? (
        <ArtboardThumbnail project={shown} artboard={board} {...SIZE} />
      ) : (
        <FileText size={18} className="text-[var(--calqo-text-3)]" />
      )}
    </span>
  );
}
