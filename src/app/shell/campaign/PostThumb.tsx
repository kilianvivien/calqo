import { useEffect, useRef, useState } from 'react';
import { ArtboardThumbnail } from '@/editor/canvas/ArtboardThumbnail';
import type { CalqoArtboard, CalqoProject } from '@/lib/schema';

/** A post, drawn once it scrolls into view. */
export function PostThumb({
  project,
  board,
  size,
}: {
  project: CalqoProject;
  board: CalqoArtboard;
  size: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setSeen(true);
        observer.disconnect();
      },
      { rootMargin: '300px' },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return (
    <span
      ref={ref}
      className="grid place-items-center overflow-hidden rounded-[10px] bg-[var(--calqo-hover)]"
      style={{ height: size }}
    >
      {seen && (
        <ArtboardThumbnail
          project={project}
          artboard={board}
          maxWidth={size}
          maxHeight={size}
        />
      )}
    </span>
  );
}
