import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { GlassButton, GlassIconButton, GlassPanel } from '@/components/glass';
import { useUiStore } from '@/lib/state/uiStore';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { ReportCounts, ReportList } from './ReportList';
import { saveReport } from '@/editor/interchange/report';

/** The import report stays beside the canvas while the user checks each layer. */
export function ReportPanel() {
  const { t } = useTranslation('editor');
  const result = useUiStore((s) => s.interchangeReport);
  const setReport = useUiStore((s) => s.setInterchangeReport);
  const active = useWorkspaceStore((s) => s.activeProjectId);
  if (!result || active !== result.projectId) return null;
  const { report } = result;
  return (
    <GlassPanel
      strong
      animate
      role="region"
      aria-label={t('interchange.reportTitle', { name: report.file })}
      className="fixed bottom-12 left-20 z-40 flex max-h-[min(420px,60vh)] w-[320px] flex-col gap-3 rounded-[var(--calqo-radius-md)] p-3"
    >
      <header className="flex items-center justify-between gap-2">
        <h2 className="truncate text-[13px] font-semibold text-[var(--calqo-text)]">
          {t('interchange.reportTitle', { name: report.file })}
        </h2>
        <GlassIconButton
          label={t('export.close')}
          onClick={() => setReport(null)}
        >
          <X size={14} />
        </GlassIconButton>
      </header>
      <div className="calqo-scroll min-h-0 flex-1 space-y-3 -m-1 overflow-y-auto p-1">
        <ReportCounts entries={report.entries} narrow />
        <ReportList
          entries={report.entries}
          onSelect={({ artboardId, layerId }) => {
            const selection = useSelectionStore.getState();
            if (artboardId) selection.setActiveArtboard(artboardId);
            selection.selectOne(layerId ?? null);
          }}
        />
      </div>
      <GlassButton onClick={() => void saveReport(report)}>
        {t('interchange.saveReport')}
      </GlassButton>
    </GlassPanel>
  );
}
