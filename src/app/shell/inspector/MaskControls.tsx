import { Brush, Circle, Blend, Scan, Layers } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton } from '@/components/glass';
import { useActiveArtboard } from '@/lib/state/selectors';
import type { CalqoLayer, LayerMask } from '@/lib/schema';
import { COLLECTION_LIMITS } from '@/lib/schema/budgets';
import { MASK_SHAPES } from '@/editor/canvas/maskClip';
import { useMaskEditor } from '@/lib/state/maskEditor';
import {
  applyLayerMask,
  updateLayerInActiveArtboard,
  beginHistoryCoalescing,
  endHistoryCoalescing,
} from '@/editor/commands/projectCommands';

export function MaskControls({
  projectId,
  layers,
}: {
  projectId: string;
  layers: CalqoLayer[];
}) {
  const board = useActiveArtboard();
  const { t } = useTranslation('editor');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const { id, view, painting, brush, full } = useMaskEditor();
  const set = useMaskEditor.setState;
  const selected = board?.layers.filter((l) => layers.includes(l)) ?? [];
  const target = selected.at(-1);
  const mask = target?.layerMask;
  useEffect(
    () => () => {
      set({ id: undefined, full: false, view: false, painting: false });
    },
    [target?.id, mask?.kind, mask?.disabled, set],
  );
  if (
    !board ||
    !target ||
    target.locked ||
    selected.length !== layers.length ||
    layers.length > 2
  )
    return null;
  const update = (layerMask: LayerMask | null) =>
    updateLayerInActiveArtboard(projectId, target.id, { layerMask });
  const pair = layers.length === 2;
  const source = pair
    ? selected[0]
    : board.layers[board.layers.indexOf(target) - 1];
  const canClip =
    source?.visible &&
    source.layerMask?.kind !== 'clip' &&
    !board.layers.some(
      (l) => l.layerMask?.kind === 'clip' && l.layerMask.sourceId === target.id,
    );
  const clip = canClip && !mask && (
    <GlassButton
      className="h-auto min-h-8 whitespace-normal [overflow-wrap:anywhere]"
      onClick={() => update({ kind: 'clip', sourceId: source.id })}
    >
      <Layers size={14} className="shrink-0" aria-hidden="true" />
      {pair ? t('lm.selection', { name: source.name }) : t('lm.clip')}
    </GlassButton>
  );
  if (pair) return clip || null;
  const range = (
    label: string,
    value: number,
    min: number,
    max: number,
    change: (v: number) => void,
  ) => (
    <label className="flex items-center gap-2">
      {label}
      <input
        className="min-w-0 flex-1"
        type="range"
        min={min}
        max={max}
        value={value}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          beginHistoryCoalescing();
        }}
        onLostPointerCapture={() => endHistoryCoalescing()}
        onChange={(e) => change(Number(e.target.value))}
      />
      <span className="tabular-nums">{value}</span>
    </label>
  );
  const viewing = id === target.id && view;
  const editing = id === target.id && painting;
  return (
    <fieldset
      disabled={busy}
      className="tool-controls flex min-w-0 flex-col gap-2"
    >
      <legend className="eyebrow mb-2">{t('lm.title')}</legend>
      {clip}
      {!mask ? (
        <div className="glass-thin grid grid-cols-4 gap-0.5 rounded-[var(--calqo-radius-sm)] p-1">
          {(
            [
              ['shape', Scan],
              ['linear', Blend],
              ['radial', Circle],
              ['brush', Brush],
            ] as const
          ).map(([kind, Icon]) => (
            <GlassButton
              variant="ghost"
              className="h-auto min-h-12 flex-col gap-1 px-0.5 text-[11px] text-[var(--calqo-text)]"
              key={kind}
              onClick={() =>
                update(
                  kind === 'shape'
                    ? { kind, shape: 'circle' }
                    : kind === 'linear'
                      ? { kind, angle: 0 }
                      : kind === 'radial'
                        ? { kind, radius: 0.5 }
                        : { kind, maskStrokes: [] },
                )
              }
            >
              <Icon
                size={15}
                aria-hidden="true"
                className="text-[var(--calqo-text-2)]"
              />
              {t('lm.' + kind)}
            </GlassButton>
          ))}
        </div>
      ) : (
        <>
          {mask.kind === 'clip' && (
            <span>
              {t('lm.selection', {
                name:
                  board.layers.find((l) => l.id === mask.sourceId)?.name ??
                  t('lm.missing'),
              })}
            </span>
          )}
          {mask.kind === 'shape' && (
            <>
              <select
                aria-label={t('lm.shape')}
                value={mask.shape}
                onChange={(e) =>
                  update({
                    ...mask,
                    shape: e.target.value as typeof mask.shape,
                  })
                }
              >
                {MASK_SHAPES.map((s) => (
                  <option key={s} value={s}>
                    {t('properties.mask' + s[0].toUpperCase() + s.slice(1))}
                  </option>
                ))}
              </select>
              {mask.shape === 'rounded' &&
                range(
                  t('properties.maskRadius'),
                  Math.round(
                    mask.radius ?? Math.min(target.w, target.h) * 0.12,
                  ),
                  0,
                  Math.ceil(Math.min(target.w, target.h) / 2),
                  (radius) => update({ ...mask, radius }),
                )}
            </>
          )}
          {mask.kind === 'linear' &&
            range(t('lm.angle'), mask.angle, -180, 180, (angle) =>
              update({ ...mask, angle }),
            )}
          {mask.kind === 'radial' &&
            range(
              t('lm.radius'),
              Math.round(mask.radius * 100),
              1,
              200,
              (radius) => update({ ...mask, radius: radius / 100 }),
            )}
          {mask.kind === 'brush' && (
            <>
              {full ||
              mask.maskStrokes.length >= COLLECTION_LIMITS.maskStrokes ? (
                <span>{t('lm.limit')}</span>
              ) : (
                <GlassButton
                  disabled={mask.disabled}
                  aria-pressed={editing}
                  onClick={() => set({ id: target.id, painting: !editing })}
                >
                  {t(editing ? 'lm.done' : 'lm.paint')}
                </GlassButton>
              )}
              {editing && (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={brush.mode === 'restore'}
                      onChange={(e) =>
                        set({
                          brush: {
                            ...brush,
                            mode: e.target.checked ? 'restore' : 'erase',
                          },
                        })
                      }
                    />{' '}
                    {t('lm.restore')}
                  </label>
                  {range(t('lm.size'), brush.size, 1, 1024, (size) =>
                    set({ brush: { ...brush, size } }),
                  )}
                  {(['hardness', 'opacity'] as const).map((k) => (
                    <div key={k}>
                      {range(
                        t('lm.' + k),
                        Math.round(brush[k] * 100),
                        0,
                        100,
                        (v) => set({ brush: { ...brush, [k]: v / 100 } }),
                      )}
                    </div>
                  ))}
                </>
              )}
            </>
          )}
          {range(t('lm.feather'), mask.feather ?? 0, 0, 100, (feather) =>
            update({ ...mask, feather }),
          )}
          <div className="flex flex-wrap gap-2">
            <label>
              <input
                type="checkbox"
                checked={viewing}
                disabled={mask.disabled}
                onChange={() => set({ id: target.id, view: !viewing })}
              />{' '}
              {t('lm.view')}
            </label>
            <label>
              <input
                type="checkbox"
                checked={!!mask.invert}
                onChange={() => update({ ...mask, invert: !mask.invert })}
              />{' '}
              {t('lm.invert')}
            </label>
            <label>
              <input
                type="checkbox"
                checked={!!mask.disabled}
                onChange={() => update({ ...mask, disabled: !mask.disabled })}
              />{' '}
              {t('lm.disable')}
            </label>
          </div>
          <div className="grid grid-cols-2 gap-1">
            <GlassButton
              disabled={mask.disabled}
              onClick={async () => {
                setBusy(true);
                setError(false);
                try {
                  await applyLayerMask(projectId, target.id);
                } catch {
                  setError(true);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('lm.apply')}
            </GlassButton>
            <GlassButton onClick={() => update(null)}>
              {t('lm.delete')}
            </GlassButton>
          </div>
          <span className="text-[var(--calqo-text-2)]">{t('lm.hint')}</span>
          {error && <span role="alert">{t('lm.error')}</span>}
        </>
      )}
    </fieldset>
  );
}
