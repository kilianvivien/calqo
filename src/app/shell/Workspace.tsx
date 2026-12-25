import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { LayoutTemplate } from 'lucide-react';
import { useActiveProject, useActiveArtboard } from '@/lib/state/selectors';
import { createProject } from '@/editor/commands/projectCommands';
import { CalqoStage } from '@/editor/canvas/CalqoStage';
import { useUiStore } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { useTimelineStore } from '@/lib/state/timelineStore';
import { ArtboardDots } from './ArtboardDots';
import { ArtboardOverview } from './ArtboardOverview';
import { FormatGrid } from './FormatGrid';
import { invokeAppCommandSync } from '@/app/commands/appCommands';
import { RecentProjects } from './RecentProjects';
import { AnimationTransport, ReviewPanel } from './lazyPanes';
import { LoadingNote } from './ProgressNotice';
import { readLaunchPreview } from '@/app/launchPreview';

/** Thumbnails fanned out on the template banner of the empty workspace. */
const FEATURED_STARTERS = ['event-poster', 'weekly-mood', 'book-release'];

/** Neutral canvas workspace with the live Konva editor stage. */
export function Workspace() {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  const artboard = useActiveArtboard();
  const overviewMode = useUiStore((s) => s.overviewMode);
  const reviewOpen = useUiStore((s) => s.reviewOpen);
  /** The project being reopened at launch, before it has loaded. */
  const openingId = useWorkspaceStore((s) =>
    s.restoring ? s.activeProjectId : null,
  );
  const dockHeight = useTimelineStore((s) => s.dockHeight);
  const animate = useWorkspaceStore(
    (s) =>
      (s.activeProjectId
        ? (s.modeByProject[s.activeProjectId] ?? 'design')
        : 'design') === 'animate',
  );

  return (
    <div
      className="relative h-full w-full overflow-hidden rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)]"
      style={{ background: 'var(--calqo-workspace)' }}
    >
      {!project && openingId ? (
        <LaunchPreview projectId={openingId} />
      ) : !project || !artboard ? (
        <div className="calqo-scroll absolute inset-0 overflow-y-auto">
          {/* `min-h-full` centres a short page without clipping a tall one. */}
          <div className="mx-auto flex min-h-full max-w-[860px] flex-col justify-center gap-7 px-8 py-8">
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(new CustomEvent('calqo:open-starters'))
              }
              className="starter-banner"
            >
              <span className="min-w-0 space-y-1.5 py-6 pl-6">
                <span className="block text-[17px] font-semibold tracking-tight">
                  {t('newProject.startersTitle')}
                </span>
                <span className="block max-w-[34ch] text-[12.5px] leading-relaxed text-[var(--calqo-text-2)]">
                  {t('newProject.startersHint')}
                </span>
                <span className="flex items-center gap-2 pt-1.5 text-[13px] font-semibold text-[var(--calqo-accent)]">
                  <LayoutTemplate size={14} aria-hidden="true" />
                  {t('newProject.browseStarters')}
                </span>
              </span>
              <span className="starter-fan" aria-hidden="true">
                {FEATURED_STARTERS.map((id) => (
                  <img
                    key={id}
                    src={`/starters/thumbnails/${id}.webp`}
                    alt=""
                  />
                ))}
              </span>
            </button>
            <RecentProjects />
            <section>
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-[17px] font-semibold tracking-tight text-[var(--calqo-text)]">
                  {t('newProject.title')}
                </h2>
                <button
                  type="button"
                  onClick={() => invokeAppCommandSync('file.open')}
                  className="text-[12.5px] font-medium text-[var(--calqo-accent)] hover:underline"
                >
                  {t('newProject.openFile')}
                </button>
              </div>
              <p className="mb-4 mt-1 text-[12.5px] text-[var(--calqo-text-2)]">
                {t('newProject.subtitle')}
              </p>
              <FormatGrid
                onSelect={(preset) => void createProject({ preset })}
              />
            </section>
          </div>
        </div>
      ) : (
        <>
          {/* The timeline docks below the canvas instead of
              covering the artboard. */}
          <div
            className="absolute inset-x-0 top-0"
            style={{ bottom: animate && !overviewMode ? dockHeight : 0 }}
          >
            <CalqoStage project={project} artboard={artboard} />
          </div>
          <ArtboardDots bottom={animate && !overviewMode ? dockHeight : 0} />
          <ArtboardOverview />
          <Suspense fallback={<LoadingNote />}>
            {animate && !overviewMode && <AnimationTransport />}
          </Suspense>
          <Suspense fallback={<LoadingNote />}>
            {!overviewMode && reviewOpen && <ReviewPanel />}
          </Suspense>
        </>
      )}
    </div>
  );
}

/** Continues the launch picture from index.html until the project is ready. */
function LaunchPreview({ projectId }: { projectId: string }) {
  const { t } = useTranslation('common');
  const image = readLaunchPreview(projectId);
  return (
    <div className="absolute inset-0 grid place-items-center p-12">
      <span role="status" className="sr-only">
        {t('progress.open')}
      </span>
      {image && (
        <img src={image} alt="" className="h-full w-full object-contain" />
      )}
    </div>
  );
}
