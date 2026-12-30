import { useState, type ClipboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import {
  CHART_KINDS,
  CHART_LIMITS,
  type ChartData,
  type ChartFormat,
  type ChartKind,
  type ChartLayer,
} from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { readChartTable } from '@/editor/charts/chartData';
import { setChartKind } from '@/editor/commands/chartCommands';
import { updateLayerInActiveArtboard } from '@/editor/commands/projectCommands';
import { ColorSwatchButton } from './ColorSwatchButton';
import { Section, SelectField } from './inspectorFields';
import { Toggle } from './TypographyLayoutControls';

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'JPY'];
const cellClass =
  'h-7 w-full min-w-0 field px-1.5 text-[12px] text-[var(--calqo-text)]';

/** A field that writes when it is left, so half a number is never saved. */
function Cell({
  value,
  label,
  number = false,
  placeholder,
  onCommit,
}: {
  value: string;
  label: string;
  number?: boolean;
  placeholder?: string;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      type={number ? 'number' : 'text'}
      step="any"
      aria-label={label}
      placeholder={placeholder}
      value={draft ?? value}
      maxLength={200}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
        if (event.key === 'Escape') setDraft(null);
      }}
      className={cellClass}
    />
  );
}

const limited = (value: string): number | null => {
  const number = value.trim() === '' ? NaN : Number(value);
  return Number.isFinite(number)
    ? Math.max(-1e15, Math.min(1e15, number))
    : null;
};
const shown = (value: number | null | undefined) =>
  value === null || value === undefined ? '' : String(value);
const anyText = (text: Record<string, string>) =>
  Object.values(text).find(Boolean) ?? '';

/** The table, numbers and colors of a chart. */
export function ChartControls({
  projectId,
  layer,
  locale,
}: {
  projectId: string;
  layer: ChartLayer;
  locale: string;
}) {
  const { t } = useTranslation('editor');
  const { chart, data, format } = layer;
  const update = (patch: Parameters<typeof updateLayerInActiveArtboard>[2]) =>
    updateLayerInActiveArtboard(projectId, layer.id, patch);
  const setData = (change: (next: ChartData) => void) => {
    const next = structuredClone(data);
    change(next);
    update({ data: next });
  };
  const setFormat = (patch: Partial<ChartFormat>) => {
    const next = { ...format, ...patch };
    for (const key of Object.keys(next) as (keyof ChartFormat)[])
      if (next[key] === undefined || next[key] === '') delete next[key];
    update({ format: next });
  };

  const single = chart === 'counter' || chart === 'countdown';
  const parts = chart === 'pie' || chart === 'donut' || chart === 'progress';
  // Parts of a whole and progress bars read one column.
  const columns = parts ? data.columns.slice(0, 1) : data.columns;
  const colors = Math.min(
    CHART_LIMITS.colors,
    parts ? data.rows.length : data.columns.length,
  );

  const onPaste = (event: ClipboardEvent) => {
    const text = event.clipboardData.getData('text/plain');
    if (!/[\t\n]/.test(text.trim())) return;
    const read = readChartTable(text, locale);
    if (!read) return;
    event.preventDefault();
    update({ data: read.data, format: { ...format, ...read.format } });
  };

  return (
    <>
      <Section title={t('chart.title')}>
        <SelectField
          label={t('chart.kind')}
          value={chart}
          options={CHART_KINDS.map((kind) => ({
            value: kind,
            label: t(`chart.kinds.${kind}`),
          }))}
          onChange={(kind) =>
            setChartKind(projectId, layer.id, kind as ChartKind)
          }
        />
        {!single && (
          <>
            <Toggle
              label={t('chart.values')}
              checked={layer.showValues !== false}
              onChange={(showValues) => update({ showValues })}
            />
            <Toggle
              label={t('chart.labels')}
              checked={layer.showLabels !== false}
              onChange={(showLabels) => update({ showLabels })}
            />
            {!parts && data.columns.length > 1 && (
              <Toggle
                label={t('chart.legend')}
                checked={layer.showLegend !== false}
                onChange={(showLegend) => update({ showLegend })}
              />
            )}
          </>
        )}
        {!single && (
          <div className="flex items-center gap-2 px-2 py-1.5 text-[12px]">
            <span className="w-[80px] shrink-0 text-[var(--calqo-text-3)]">
              {t('chart.colors')}
            </span>
            <span className="flex flex-wrap gap-1.5">
              {Array.from({ length: colors }, (_, i) => (
                <ColorSwatchButton
                  key={i}
                  size={24}
                  label={t('chart.color', { index: i + 1 })}
                  value={layer.colors[i % layer.colors.length]}
                  onChange={(color) =>
                    update({
                      colors: Array.from(
                        { length: Math.max(colors, layer.colors.length) },
                        (_, j) =>
                          j === i
                            ? color
                            : layer.colors[j % layer.colors.length],
                      ),
                    })
                  }
                />
              ))}
            </span>
          </div>
        )}
      </Section>

      <Section title={t('chart.data')}>
        <div className="flex flex-col gap-2 p-1" onPaste={onPaste}>
          {single ? (
            <div className="grid grid-cols-2 gap-2 text-[11.5px] text-[var(--calqo-text-3)]">
              <label className="flex flex-col gap-1">
                {t('chart.value')}
                <Cell
                  number
                  label={t('chart.value')}
                  value={shown(data.rows[0].values[0])}
                  onCommit={(value) =>
                    setData((next) => {
                      next.rows[0].values[0] = limited(value);
                    })
                  }
                />
              </label>
              {chart === 'counter' && (
                <label className="flex flex-col gap-1">
                  {t('chart.from')}
                  <Cell
                    number
                    label={t('chart.from')}
                    placeholder="0"
                    value={shown(layer.from)}
                    onCommit={(value) => update({ from: limited(value) })}
                  />
                </label>
              )}
            </div>
          ) : (
            <div className="calqo-scroll overflow-x-auto pb-1">
              <table className="w-full border-separate border-spacing-1 text-[12px]">
                {!parts && (
                  <thead>
                    <tr>
                      <td />
                      {columns.map((column, i) => (
                        <th
                          key={column.id}
                          className="min-w-[64px] font-normal"
                        >
                          <Cell
                            label={t('chart.seriesName', { column: i + 1 })}
                            placeholder={
                              anyText(column.name) || t('chart.series')
                            }
                            value={column.name[locale] ?? ''}
                            onCommit={(value) =>
                              setData((next) => {
                                next.columns[i].name[locale] = value;
                              })
                            }
                          />
                        </th>
                      ))}
                    </tr>
                  </thead>
                )}
                <tbody>
                  {data.rows.map((row, r) => (
                    <tr key={row.id}>
                      <th className="min-w-[72px] font-normal">
                        <Cell
                          label={t('chart.rowLabel', { row: r + 1 })}
                          placeholder={anyText(row.label) || t('chart.label')}
                          value={row.label[locale] ?? ''}
                          onCommit={(value) =>
                            setData((next) => {
                              next.rows[r].label[locale] = value;
                            })
                          }
                        />
                      </th>
                      {columns.map((column, c) => (
                        <td key={column.id} className="min-w-[64px]">
                          <Cell
                            number
                            label={t('chart.cell', {
                              row: r + 1,
                              column: c + 1,
                            })}
                            value={shown(row.values[c])}
                            onCommit={(value) =>
                              setData((next) => {
                                next.rows[r].values[c] = limited(value);
                              })
                            }
                          />
                        </td>
                      ))}
                      <td className="w-6">
                        <RemoveButton
                          label={t('chart.removeRow', { row: r + 1 })}
                          disabled={data.rows.length < 2}
                          onClick={() =>
                            setData((next) => void next.rows.splice(r, 1))
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
                {!parts && data.columns.length > 1 && (
                  <tfoot>
                    <tr>
                      <td />
                      {columns.map((column, c) => (
                        <td key={column.id} className="text-center">
                          <RemoveButton
                            label={t('chart.removeColumn', { column: c + 1 })}
                            onClick={() =>
                              setData((next) => {
                                next.columns.splice(c, 1);
                                for (const row of next.rows)
                                  row.values.splice(c, 1);
                              })
                            }
                          />
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
          {!single && (
            <div className="flex gap-1.5">
              <AddButton
                label={t('chart.addRow')}
                disabled={data.rows.length >= CHART_LIMITS.rows}
                onClick={() =>
                  setData((next) => {
                    next.rows.push({
                      id: createId('row'),
                      label: { [locale]: '' },
                      values: next.columns.map(() => 0),
                    });
                  })
                }
              />
              {!parts && (
                <AddButton
                  label={t('chart.addColumn')}
                  disabled={data.columns.length >= CHART_LIMITS.columns}
                  onClick={() =>
                    setData((next) => {
                      next.columns.push({
                        id: createId('col'),
                        name: { [locale]: '' },
                      });
                      for (const row of next.rows) row.values.push(0);
                    })
                  }
                />
              )}
            </div>
          )}
          {!single && (
            <p className="text-[11px] text-[var(--calqo-text-3)]">
              {t('chart.pasteHint')}
            </p>
          )}
        </div>
      </Section>

      <Section title={t('chart.format')}>
        <SelectField
          label={t('chart.kind')}
          value={format.style}
          options={(['number', 'percent', 'currency', 'time'] as const).map(
            (style) => ({ value: style, label: t(`chart.styles.${style}`) }),
          )}
          onChange={(value) => {
            const style = value as ChartFormat['style'];
            setFormat({
              style,
              currency:
                style === 'currency' ? (format.currency ?? 'EUR') : undefined,
            });
          }}
        />
        {format.style === 'currency' && (
          <SelectField
            label={t('chart.currency')}
            value={format.currency ?? 'EUR'}
            options={[
              ...new Set([...CURRENCIES, format.currency ?? 'EUR']),
            ].map((code) => ({ value: code, label: code }))}
            onChange={(currency) => setFormat({ currency })}
          />
        )}
        {format.style !== 'time' && (
          <>
            <SelectField
              label={t('chart.decimals')}
              value={shown(format.decimals)}
              options={['', '0', '1', '2', '3', '4'].map((value) => ({
                value,
                label: value || t('chart.auto'),
              }))}
              onChange={(value) =>
                setFormat({ decimals: value ? Number(value) : undefined })
              }
            />
            <Toggle
              label={t('chart.compact')}
              checked={!!format.compact}
              onChange={(compact) =>
                setFormat({ compact: compact || undefined })
              }
            />
          </>
        )}
        <div className="grid grid-cols-2 gap-2 px-2 py-1.5 text-[11.5px] text-[var(--calqo-text-3)]">
          {(['prefix', 'suffix'] as const).map((key) => (
            <label key={key} className="flex flex-col gap-1">
              {t(`chart.${key}`)}
              <Cell
                label={t(`chart.${key}`)}
                value={format[key] ?? ''}
                onCommit={(value) => setFormat({ [key]: value.slice(0, 12) })}
              />
            </label>
          ))}
          {!single && chart !== 'pie' && chart !== 'donut' && (
            <label className="flex flex-col gap-1">
              {t('chart.max')}
              <Cell
                number
                label={t('chart.max')}
                placeholder={chart === 'progress' ? '100' : t('chart.auto')}
                value={shown(layer.max)}
                onCommit={(value) => {
                  const max = limited(value);
                  update({ max: max && max > 0 ? max : null });
                }}
              />
            </label>
          )}
        </div>
      </Section>
    </>
  );
}

function AddButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-[var(--calqo-radius-sm)] border border-dashed border-[var(--calqo-divider)] px-1 text-[11.5px] text-[var(--calqo-text-2)] transition-colors hover:border-[var(--calqo-accent)] hover:text-[var(--calqo-accent)] disabled:opacity-40"
    >
      <Plus size={12} className="shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

function RemoveButton({
  label,
  disabled = false,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="mx-auto grid h-6 w-6 place-items-center rounded-[var(--calqo-radius-sm)] text-[var(--calqo-text-3)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)] disabled:opacity-30"
    >
      <X size={12} />
    </button>
  );
}
