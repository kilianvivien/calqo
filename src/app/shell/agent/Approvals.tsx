import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  ChevronDown,
  ShieldCheck,
  ShieldQuestion,
  Terminal,
} from 'lucide-react';
import { GlassButton, GlassPanel } from '@/components/glass';
import { commandPurpose, type Approval } from '@/editor/agents/approval';

export function ApprovalMode({
  granted,
  change,
}: {
  granted: boolean;
  change: (value: boolean) => void;
}) {
  const { t } = useTranslation('editor');
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const Icon = granted ? ShieldCheck : ShieldQuestion;
  return (
    <div
      ref={root}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget))
          setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        className="agent-mode"
        data-auto={granted}
        aria-expanded={open}
        title={t('chat.mode')}
        onClick={() => setOpen(!open)}
      >
        <Icon size={14} />
        {t(granted ? 'chat.auto' : 'chat.ask')}
        <ChevronDown size={12} />
      </button>
      {open && (
        <GlassPanel
          strong
          role="group"
          aria-label={t('chat.mode')}
          className="agent-mode-options"
        >
          <strong>{t('chat.mode')}</strong>
          {[false, true].map((value) => (
            <button
              key={String(value)}
              aria-pressed={value === granted}
              onClick={() => {
                change(value);
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <span>
                {t(value ? 'chat.auto' : 'chat.ask')}
                {granted === value && <Check size={14} />}
              </span>
              <small>{t(value ? 'chat.autoHint' : 'chat.askHint')}</small>
            </button>
          ))}
          <p>{t('chat.scope')}</p>
        </GlassPanel>
      )}
    </div>
  );
}

export function ApprovalCard({
  approval: a,
  agent,
}: {
  approval: Approval;
  agent: string;
}) {
  const { t } = useTranslation('editor');
  const control = a.edit && a.title === 'request_control';
  const command =
    !a.edit &&
    (a.command ||
      a.kind === 'execute' ||
      /^(bash|shell|terminal):/i.test(a.title))
      ? a.command || a.title
      : undefined;
  const guide =
    !a.edit &&
    !a.command &&
    a.detail === '{}' &&
    /^mcp_calqo_chat_[a-f0-9]+\.calqo_get_guide$/.test(a.title);
  const heading = guide
    ? 'guide'
    : a.edit
      ? control
        ? 'control'
        : a.title === 'insert_image'
          ? 'image'
          : a.title === 'insert_svg'
            ? 'svg'
          : 'canvas'
      : command
        ? 'execute'
        : a.kind;
  return (
    <section
      role="region"
      aria-label={t('chat.mode')}
      className="agent-card agent-approval"
    >
      <div className="agent-approval-body calqo-scroll">
        <div className="flex items-center gap-2 font-semibold">
          {a.edit ? <ShieldQuestion size={17} /> : <Terminal size={16} />}
          {t('chat.actions.' + heading, { agent })}
        </div>
        {!command && a.target && <p className="agent-target">{a.target}</p>}
        {command ? (
          <>
            <p>{t('chat.' + commandPurpose(command))}</p>
            <p className="agent-muted">{t('chat.commandRisk')}</p>
            <details className="agent-muted">
              <summary>{t('chat.showCommand')}</summary>
              <pre dir="ltr">{command}</pre>
              {a.detail !== '{}' && !a.command && (
                <pre dir="ltr">{a.detail}</pre>
              )}
            </details>
          </>
        ) : guide ? (
          <>
            <p>{t('chat.guideHint')}</p>
            <details className="agent-muted">
              <summary>{t('chat.details')}</summary>
              {a.title}
            </details>
          </>
        ) : (
          !a.edit && a.title !== a.target && <p>{a.title}</p>
        )}
        {a.changes.length > 0 && (
          <ul className="agent-changes">
            {a.changes.map(({ type, labels, count }) => (
              <li key={type}>
                <span>
                  {t('chat.changes.' + type)} <b>× {count}</b>
                </span>
                {!!labels.length && <small>{labels.join(' · ')}</small>}
              </li>
            ))}
          </ul>
        )}

        {!a.edit && !a.allow && <p>{t('chat.noOnce')}</p>}
        {control && <p>{t('chat.controlHint')}</p>}
        {!command && a.detail !== '{}' && (
          <details
            className="agent-muted"
            open={!a.edit && !a.command && !a.target}
          >
            <summary>{t('chat.details')}</summary>
            <pre dir="ltr">{a.detail}</pre>
          </details>
        )}
      </div>
      <div className="agent-decisions">
        {a.edit && <small>{t('chat.grantHint')}</small>}
        <div className="flex gap-2">
          <GlassButton className="flex-1" onClick={() => a.decide('deny')}>
            {t('chat.deny')}
          </GlassButton>
          {a.allow && !control && (
            <GlassButton
              variant="primary"
              className="flex-1"
              onClick={() => a.decide('once')}
            >
              {t('chat.once')}
            </GlassButton>
          )}
        </div>
        {a.edit && (
          <GlassButton
            className="w-full"
            variant={control ? 'primary' : 'ghost'}
            onClick={() => a.decide('chat')}
          >
            {t('chat.grant')}
          </GlassButton>
        )}
      </div>
    </section>
  );
}
