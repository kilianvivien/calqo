import { GalleryHorizontalEnd } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton, GlassDisclosure } from '@/components/glass';
import { carouselPages } from '@/editor/carousel';
import { configureCarousel } from '@/editor/commands/projectCommands';
import { useFeatureFlag } from '@/lib/flags';
import type { CalqoProject, CalqoArtboard } from '@/lib/schema';

export interface PageProps {
  project: CalqoProject;
  artboard: CalqoArtboard;
}

export function CarouselControls({ project, artboard }: PageProps) {
  const { t } = useTranslation('editor');
  const enabled = useFeatureFlag('carousel');
  const group = carouselPages(project, artboard);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [continuous, setContinuous] = useState(
    artboard.carousel?.continuous ?? false,
  );
  const [safe, setSafe] = useState(artboard.carousel?.safe ?? true);
  if (!enabled) return null;
  const choices = project.artboards.filter(
    (b) =>
      b.width === artboard.width &&
      b.height === artboard.height &&
      (!b.carousel || b.carousel.id === artboard.carousel?.id),
  );
  const ids = selected ?? (group.length ? group : choices).map((b) => b.id);
  const pages = choices.filter((b) => ids.includes(b.id));
  return (
    <GlassDisclosure
      icon={GalleryHorizontalEnd}
      className="mb-2"
      title={
        <>
          {t('carousel.title')}{' '}
          {group.length
            ? group.findIndex((b) => b.id === artboard.id) +
              1 +
              ' / ' +
              group.length
            : ''}
        </>
      }
    >
      <p className="my-2 text-[var(--calqo-text-2)]">{t('carousel.help')}</p>
      <div className="tool-options calqo-scroll max-h-44 overflow-y-auto">
        {choices.map((b) => (
          <label className="flex items-center gap-2 py-1.5" key={b.id}>
            <input
              type="checkbox"
              disabled={b.id === artboard.id}
              checked={ids.includes(b.id)}
              onChange={(e) =>
                setSelected(
                  e.target.checked
                    ? [...ids, b.id]
                    : ids.filter((id) => id !== b.id),
                )
              }
            />
            <span className="truncate">{b.name}</span>
          </label>
        ))}
      </div>
      <label className="my-2 flex items-center gap-2">
        <input
          type="checkbox"
          checked={continuous}
          onChange={(e) => setContinuous(e.target.checked)}
        />
        {t('carousel.background')}
      </label>
      <label className="my-2 flex items-center gap-2">
        <input
          type="checkbox"
          checked={safe}
          onChange={(e) => setSafe(e.target.checked)}
        />
        {t('carousel.guides')}
      </label>
      <div className="flex flex-wrap gap-2">
        <GlassButton
          variant="primary"
          disabled={pages.length < 2}
          onClick={() => {
            configureCarousel(
              project.id,
              pages.map((b) => b.id),
              { continuous, safe },
            );
            setSelected(null);
          }}
        >
          {t(group.length ? 'carousel.update' : 'carousel.create')}
        </GlassButton>
        {group.length > 0 && (
          <GlassButton
            onClick={() => {
              configureCarousel(
                project.id,
                group.map((b) => b.id),
                null,
              );
              setSelected(null);
            }}
          >
            {t('carousel.remove')}
          </GlassButton>
        )}
      </div>
      <p className="mt-3 text-[var(--calqo-text-2)]">
        {t('carousel.token')} <code>{'{{page}} / {{pages}}'}</code>
      </p>
    </GlassDisclosure>
  );
}
