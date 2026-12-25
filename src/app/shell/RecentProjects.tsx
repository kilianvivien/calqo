import { useTranslation } from 'react-i18next';
import { openProject } from '@/editor/commands/projectCommands';
import { useProjectSummaries } from '@/lib/hooks/useProjectSummaries';
import { invokeAppCommandSync } from '@/app/commands/appCommands';
import { ProjectThumbnail } from './ProjectThumbnail';

const SHOWN = 5;

/** The latest projects on the start page. Nothing on a first visit. */
export function RecentProjects() {
  const { t } = useTranslation('editor');
  const { summaries } = useProjectSummaries();
  if (!summaries?.length) return null;
  const recent = [...summaries]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, SHOWN);
  return (
    <section aria-labelledby="recent-title">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2
          id="recent-title"
          className="text-[17px] font-semibold tracking-tight text-[var(--calqo-text)]"
        >
          {t('newProject.recent')}
        </h2>
        <button
          type="button"
          onClick={() => invokeAppCommandSync('file.manage')}
          className="text-[12.5px] font-medium text-[var(--calqo-accent)] hover:underline"
        >
          {t('newProject.allProjects')}
        </button>
      </div>
      <ul className="grid grid-cols-5 gap-2.5">
        {recent.map(({ id, name }) => (
          <li key={id} className="min-w-0">
            <button
              type="button"
              onClick={() => void openProject(id)}
              className="format-card w-full items-center !p-3"
            >
              <ProjectThumbnail projectId={id} size={96} className="ml-0" />
              <span className="mt-2.5 block w-full truncate text-center text-[12.5px] font-medium text-[var(--calqo-text)]">
                {name}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
