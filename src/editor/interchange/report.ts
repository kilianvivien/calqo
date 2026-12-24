import { files } from '@/lib/adapters';
import i18n from '@/lib/i18n';
import { slugifyFileName } from '@/editor/export/calqoFile';
import type { Outcome } from './model';
import type { Report, ReportEntry } from './toLayers';

export const OUTCOMES: Outcome[] = [
  'editable',
  'converted',
  'rasterized',
  'skipped',
];

/** What happened to an entry, and what to do about it. */
export const explain = (entry: ReportEntry) =>
  entry.notes.map((note) =>
    i18n.t(`editor:interchange.note.${note.code}`, {
      detail: note.detail ?? '',
    }),
  );

/** Save the whole report as text. */
export async function saveReport(report: Report): Promise<void> {
  const lines = [
    i18n.t('editor:interchange.reportTitle', { name: report.file }),
    '',
  ];
  for (const outcome of OUTCOMES) {
    const entries = report.entries.filter((entry) => entry.outcome === outcome);
    lines.push(
      `${i18n.t(`editor:interchange.outcome.${outcome}`)}: ${entries.length}`,
    );
    for (const entry of entries)
      lines.push(
        `  - ${entry.name || i18n.t('editor:interchange.unnamed')}`,
        ...explain(entry).map((line) => `      ${line}`),
      );
    lines.push('');
  }
  await files.downloadBlob(
    new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
    `${slugifyFileName(report.file)}-report.txt`,
  );
}
