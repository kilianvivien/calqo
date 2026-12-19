import {
  ChevronDown,
  Cpu,
  LoaderCircle,
  SlidersHorizontal,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Conversation } from '@/editor/agents/chat';

export function ModelControls({ session }: { session: Conversation }) {
  const { t } = useTranslation('editor');
  const { busy, options, connected, connecting } = session.snapshot();
  const controls = options.filter(
    (o) =>
      o.type === 'select' &&
      ['model', 'thought_level'].includes(o.category ?? '') &&
      o.options.length,
  );
  if (!controls.length)
    return (
      <button
        className="agent-configure"
        disabled={busy || connected}
        onClick={() => void session.connect()}
      >
        {connecting ? (
          <LoaderCircle className="animate-spin" size={14} />
        ) : (
          <SlidersHorizontal size={14} />
        )}
        {t(
          connected
            ? 'chat.defaults'
            : connecting
              ? 'chat.connecting'
              : 'chat.chooseModel',
        )}
        {!connected && !connecting && <ChevronDown size={13} />}
      </button>
    );
  return (
    <div className="agent-config">
      {controls.map((o) => {
        if (o.type !== 'select') return null;
        const choices = o.options.flatMap((v) =>
          'options' in v ? v.options : [v],
        );
        const active = choices.find((v) => v.value === o.currentValue);
        const effort = o.category === 'thought_level';
        const label = t(effort ? 'chat.effort' : 'chat.model');
        const display = (name: string) =>
          effort &&
          [
            'low',
            'medium',
            'high',
            'max',
            'off',
            'none',
            'minimal',
            'auto',
          ].includes(name.toLowerCase())
            ? t('chat.levels.' + name.toLowerCase())
            : name;
        const current = display(active?.name || o.currentValue);
        const strength = ['off', 'none'].includes(o.currentValue.toLowerCase())
          ? 0
          : choices.findIndex((v) => v.value === o.currentValue) + 1;
        return (
          <label
            key={o.id}
            className={effort ? 'effort' : 'model'}
            title={label + ' · ' + current}
          >
            <span aria-hidden="true">
              {effort ? (
                <i>
                  {choices.map((v, i) => (
                    <b
                      key={v.value}
                      data-active={i < strength}
                      style={{
                        height: 4 + (7 * i) / Math.max(1, choices.length - 1),
                      }}
                    />
                  ))}
                </i>
              ) : (
                <Cpu size={13} />
              )}
            </span>
            <strong>{current}</strong>
            {choices.length > 1 && <ChevronDown size={13} />}
            <select
              aria-label={label}
              disabled={busy || choices.length === 1}
              value={o.currentValue}
              onChange={(e) => void session.configure(o.id, e.target.value)}
            >
              {!active && <option value={o.currentValue}>{current}</option>}
              {choices.map((v) => (
                <option key={v.value} value={v.value}>
                  {display(v.name)}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}
