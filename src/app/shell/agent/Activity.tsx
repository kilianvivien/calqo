import {
  Check,
  ChevronRight,
  CircleAlert,
  LoaderCircle,
  ScanEye,
  SquarePen,
  Terminal,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChatLine } from '@/lib/adapters';
import { toolAction } from '@/editor/agents/approval';

export function Activity({
  lines,
  busy,
}: {
  lines: ChatLine[];
  busy: boolean;
}) {
  const { t } = useTranslation('editor');
  const last = lines[lines.length - 1];
  const action = toolAction(last.text);
  const running =
    busy &&
    last.status !== 'completed' &&
    last.status !== 'failed' &&
    !last.edit;
  const failed = last.status === 'failed' && !last.edit;
  const Icon = failed
    ? CircleAlert
    : running
      ? LoaderCircle
      : last.edit
        ? SquarePen
        : action === 'command'
          ? Terminal
          : last.preview
            ? ScanEye
            : Check;
  const label = last.edit
    ? last.edit.undone
      ? t('chat.undone')
      : t('chat.applied', { count: last.edit.count })
    : failed
      ? t('chat.stepFailed')
      : t('chat.activity.' + action);
  const details = new Set(
    lines.map(({ text }) => {
      const step = toolAction(text);
      return step === 'other' || step === 'command'
        ? text
        : t('chat.activity.' + step);
    }),
  );
  const title = (
    <>
      <Icon size={14} className={running ? 'animate-spin' : ''} />
      <span>{label}</span>
    </>
  );
  return (
    <div
      className={
        'agent-activity' + (last.edit || last.preview ? ' result' : '')
      }
    >
      {last.edit ||
      last.preview ||
      (details.size === 1 && details.has(label)) ? (
        <div className="activity-title">{title}</div>
      ) : (
        <details>
          <summary className="activity-title">
            {title}
            <ChevronRight size={12} />
          </summary>
          {[...details].map((text, i) => (
            <div className="activity-detail" key={i}>
              {text}
            </div>
          ))}
        </details>
      )}
      {last.edit && (
        <>
          <div className="activity-target">{last.edit.target}</div>
          {last.edit.changes.map((c) => (
            <div key={c.type} className="activity-change">
              <span>
                {t('chat.changes.' + c.type)}
                {c.count > 1 ? ' × ' + c.count : ''}
              </span>
              {c.labels.length > 0 && (
                <small>
                  {c.labels.slice(0, 3).join(' · ')}
                  {c.labels.length > 3 ? ' +' + (c.labels.length - 3) : ''}
                </small>
              )}
            </div>
          ))}
        </>
      )}
      {last.preview && (
        <img
          alt={t('chat.get_preview')}
          src={'data:image/png;base64,' + last.preview}
        />
      )}
    </div>
  );
}
