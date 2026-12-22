import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RenameButton, RenameField } from '../RenameField';
import { LayoutList, Plus, Trash2, X } from 'lucide-react';
import { GlassButton, GlassIconButton, GlassSegmentedControl } from '@/components/glass';
import type {
  AutoLayout,
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  GroupLayer,
  LayoutGrid,
  LayoutItem,
  TextLayer,
} from '@/lib/schema';
import type { LayerPatch } from '@/editor/utils/layers';
import { useUiStore } from '@/lib/state/uiStore';
import {
  addAutoLayout,
  applySpacingSuggestion,
  createTypographyStyle,
  DEFAULT_AUTO_LAYOUT,
  deleteTypographyStyle,
  renameTypographyStyle,
  detachTypographyStyle,
  linkTypographyStyle,
  resetToTypographyStyle,
  setAutoLayout,
  setLayoutGrid,
  snapTextToBaselineGrid,
  updateTypographyStyle,
} from '@/editor/commands/typographyLayoutCommands';
import {
  pickTypography,
  typographyDiff,
  typographyImpact,
} from '@/editor/typography/typographyStyles';
import { runsFor } from '@/editor/typography/richText';
import { DEFAULT_LAYOUT_GRID } from '@/editor/layout/layoutGrid';
import { childSizing } from '@/editor/layout/autoLayout';
import { spacingSuggestions } from '@/editor/layout/spacingSuggestions';
import {
  InlineButton,
  NumberField,
  Section,
  SelectField,
  SliderField,
} from './inspectorFields';

type Update = (patch: LayerPatch) => void;

function Toggle({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
}) {
  return (
    <label className="flex items-start gap-2 px-2 py-1.5 text-[12px]">
      <input
        type="checkbox"
        className="mt-0.5"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <span className="text-[var(--calqo-text-2)]">{label}</span>
        {hint && (
          <span className="block text-[11px] text-[var(--calqo-text-3)]">{hint}</span>
        )}
      </span>
    </label>
  );
}

// --- Text spacing ----------------------------------------------------------

/** Paragraph spacing, balanced wrapping, optical alignment, kerning pairs
 * and baseline snapping (1.2). */
export function TextSpacingControls({
  projectId,
  layer,
  artboard,
  update,
}: {
  projectId: string;
  layer: TextLayer;
  artboard: CalqoArtboard;
  update: Update;
}) {
  const { t } = useTranslation('editor');
  const style = layer.style;
  const pairs = style.kerningPairs ?? [];
  const [pair, setPair] = useState('');
  const validPair = Array.from(pair).length === 2 && !pairs.some((k) => k.pair === pair);
  const setPairs = (next: typeof pairs) =>
    update({ style: { kerningPairs: next.length ? next : undefined } });
  return (
    <Section title={t('typo.spacing')} defaultOpen={false}>
      <SliderField
        label={t('typo.paragraphSpacing')}
        value={style.paragraphSpacing ?? 0}
        min={0}
        max={Math.max(200, Math.round(style.fontSize * 3))}
        onChange={(paragraphSpacing) =>
          update({ style: { paragraphSpacing: paragraphSpacing || undefined } })
        }
      />
      <Toggle
        label={t('typo.balance')}
        hint={t('typo.balanceHint')}
        checked={style.textWrap === 'balance'}
        onChange={(on) => update({ style: { textWrap: on ? 'balance' : undefined } })}
      />
      <Toggle
        label={t('typo.optical')}
        hint={t('typo.opticalHint')}
        checked={Boolean(style.opticalAlign)}
        onChange={(on) => update({ style: { opticalAlign: on || undefined } })}
      />
      <div className="px-2 pt-1.5 text-[12px] text-[var(--calqo-text-3)]">
        {t('typo.kerning')}
      </div>
      {pairs.map((entry, i) => (
        <div key={entry.pair} className="flex items-center gap-1 pr-1">
          <div className="min-w-0 flex-1">
            <SliderField
              label={`“${entry.pair}”`}
              value={entry.value}
              min={-300}
              max={300}
              step={5}
              onChange={(value) =>
                setPairs(pairs.map((k, n) => (n === i ? { ...k, value } : k)))
              }
            />
          </div>
          <GlassIconButton
            label={t('typo.removePair', { pair: entry.pair })}
            onClick={() => setPairs(pairs.filter((_, n) => n !== i))}
          >
            <X size={12} />
          </GlassIconButton>
        </div>
      ))}
      <div className="flex items-center gap-1 px-2 py-1">
        <input
          value={pair}
          maxLength={4}
          aria-label={t('typo.pair')}
          placeholder={t('typo.pairPlaceholder')}
          onChange={(event) => setPair(event.target.value)}
          className="h-8 min-w-0 flex-1 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 text-[12px] outline-none focus:border-[var(--calqo-accent)]"
        />
        <GlassButton
          disabled={!validPair || pairs.length >= 256}
          onClick={() => {
            setPairs([...pairs, { pair, value: -40 }]);
            setPair('');
          }}
        >
          <Plus size={12} />
          {t('typo.addPair')}
        </GlassButton>
      </div>
      {artboard.layoutGrid?.baseline && (
        <InlineButton
          label={t('typo.snapBaseline')}
          onClick={() => snapTextToBaselineGrid(projectId, layer.id)}
        />
      )}
    </Section>
  );
}

// --- Styled ranges ---------------------------------------------------------

export function TextRangeList({
  layer,
  locale,
  update,
}: {
  layer: TextLayer;
  locale: string;
  update: Update;
}) {
  const { t } = useTranslation('editor');
  const runs = runsFor(layer, locale);
  const value = layer.text[locale] ?? Object.values(layer.text)[0] ?? '';
  if (!runs.length) {
    return (
      <p className="px-2 py-1 text-[11px] text-[var(--calqo-text-3)]">{t('textRuns.hint')}</p>
    );
  }
  const describe = (run: (typeof runs)[number]) =>
    [
      run.fontWeight !== undefined && t('textRuns.weight', { weight: run.fontWeight }),
      run.fontStyle === 'italic' && t('textRuns.italic'),
      run.textDecoration === 'underline' && t('textRuns.underline'),
      run.color && run.color,
      run.letterSpacing !== undefined && t('textRuns.tracking', { value: run.letterSpacing }),
      run.fontFamily,
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <div className="flex flex-col gap-0.5 px-1 py-1">
      {runs.map((run, i) => (
        <div key={`${run.start}-${run.end}`} className="flex items-center gap-1 text-[11.5px]">
          <span className="min-w-0 flex-1 truncate px-1">
            <span className="text-[var(--calqo-text)]">“{value.slice(run.start, run.end)}”</span>{' '}
            <span className="text-[var(--calqo-text-3)]">{describe(run)}</span>
          </span>
          <GlassIconButton
            label={t('textRuns.remove')}
            onClick={() => update({ runs: { [locale]: runs.filter((_, n) => n !== i) } })}
          >
            <X size={12} />
          </GlassIconButton>
        </div>
      ))}
    </div>
  );
}

// --- Typography styles -----------------------------------------------------

/** Link a text layer to a project typography style, update the style with
 * a preview of every affected layer, or detach (1.2). */
export function TypographyStyleControls({
  project,
  layer,
}: {
  project: CalqoProject;
  layer: TextLayer;
}) {
  const { t } = useTranslation('editor');
  const styles = project.typographyStyles ?? [];
  const linked = styles.find((style) => style.id === layer.typographyStyleId);
  const [name, setName] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const setPreview = useUiStore((s) => s.setTypographyPreview);
  const diff = linked ? typographyDiff(layer.style, linked.style) : [];
  const next = pickTypography(layer.style);
  const impact = useMemo(
    () => (linked && previewing ? typographyImpact(project, linked.id, next) : []),
    // `next` is derived from the layer style.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, linked, previewing, layer.style],
  );
  useEffect(() => {
    if (!linked || !previewing) {
      setPreview(null);
      return;
    }
    setPreview({ styleId: linked.id, before: linked.style, after: pickTypography(layer.style) });
    return () => setPreview(null);
  }, [linked, previewing, layer.style, setPreview]);
  // Leaving the layer or the style ends the preview.
  useEffect(() => {
    setPreviewing(false);
    setRenaming(false);
  }, [layer.id, layer.typographyStyleId]);

  const trimmed = name.trim();
  const boards = new Set(impact.map((item) => item.artboardId)).size;
  return (
    <Section title={t('typo.styles')}>
      <SelectField
        label={t('typo.linkedStyle')}
        value={linked?.id ?? ''}
        options={[
          { value: '', label: t('typo.noStyle') },
          ...styles.map((style) => ({ value: style.id, label: style.name })),
        ]}
        onChange={(id) =>
          id
            ? linkTypographyStyle(project.id, [layer.id], id)
            : detachTypographyStyle(project.id, [layer.id])
        }
      />
      {linked && (
        <div className="flex items-center gap-2 px-2 py-1 text-[12px]">
          {renaming ? (
            <RenameField
              name={linked.name}
              taken={styles.map((style) => style.name)}
              onRename={(next) => renameTypographyStyle(project.id, linked.id, next)}
              onClose={() => setRenaming(false)}
            />
          ) : (
            <>
              <span className="min-w-0 flex-1 truncate font-medium">{linked.name}</span>
              <RenameButton name={linked.name} onClick={() => setRenaming(true)} />
            </>
          )}
        </div>
      )}
      {linked && (
        <div className="px-2 py-1 text-[11.5px]">
          {diff.length === 0 ? (
            <span className="text-[var(--calqo-text-3)]">{t('typo.matches')}</span>
          ) : (
            <span className="text-[#B7791F]">
              {t('typo.modified', {
                keys: diff.map((key) => t(`typo.keys.${key}`)).join(', '),
              })}
            </span>
          )}
        </div>
      )}
      {linked && diff.length > 0 && !previewing && (
        <div className="grid grid-cols-2 gap-1 px-2 py-1">
          <GlassButton onClick={() => resetToTypographyStyle(project.id, layer.id)}>
            {t('typo.reset')}
          </GlassButton>
          <GlassButton onClick={() => setPreviewing(true)}>{t('typo.updateStyle')}</GlassButton>
        </div>
      )}
      {linked && previewing && (
        <div
          role="region"
          aria-label={t('typo.previewTitle')}
          className="mx-2 my-1 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-accent-ring)] p-2 text-[11.5px]"
        >
          <p className="font-medium">
            {t('typo.previewCount', { count: impact.length, boards })}
          </p>
          <ul className="my-1 max-h-32 overflow-auto text-[var(--calqo-text-3)]">
            {impact.map((item) => (
              <li key={item.layerId} className="truncate">
                {item.artboardName} · {item.layerName}:{' '}
                {item.changes.map((key) => t(`typo.keys.${key}`)).join(', ')}
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-1">
            <GlassButton variant="ghost" onClick={() => setPreviewing(false)}>
              {t('typo.cancel')}
            </GlassButton>
            <GlassButton
              onClick={() => {
                updateTypographyStyle(project.id, linked.id, next);
                setPreviewing(false);
              }}
            >
              {t('typo.apply')}
            </GlassButton>
          </div>
        </div>
      )}
      {linked && (
        <div className="grid grid-cols-2 gap-1 px-2 py-1">
          <GlassButton variant="ghost" onClick={() => detachTypographyStyle(project.id, [layer.id])}>
            {t('typo.detach')}
          </GlassButton>
          <GlassButton variant="ghost" onClick={() => deleteTypographyStyle(project.id, linked.id)}>
            <Trash2 size={12} />
            {t('typo.deleteStyle')}
          </GlassButton>
        </div>
      )}
      <div className="flex gap-1 px-2 py-1">
        <input
          className="h-8 min-w-0 flex-1 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 text-[12px] outline-none focus:border-[var(--calqo-accent)]"
          aria-label={t('typo.newStyleName')}
          placeholder={t('typo.newStyleName')}
          maxLength={64}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <GlassButton
          disabled={!trimmed || styles.some((style) => style.name === trimmed) || styles.length >= 100}
          onClick={() => {
            if (createTypographyStyle(project.id, layer.id, trimmed)) setName('');
          }}
        >
          {t('typo.saveStyle')}
        </GlassButton>
      </div>
    </Section>
  );
}

// --- Auto-layout -----------------------------------------------------------

export function AutoLayoutControls({
  projectId,
  group,
}: {
  projectId: string;
  group: GroupLayer;
}) {
  const { t } = useTranslation('editor');
  const layout = group.layout;
  const set = (patch: Partial<AutoLayout>) =>
    setAutoLayout(projectId, group.id, { ...(layout ?? DEFAULT_AUTO_LAYOUT), ...patch });
  return (
    <Section title={t('autoLayout.title')}>
      <Toggle
        label={t('autoLayout.enable')}
        hint={t('autoLayout.hint')}
        checked={Boolean(layout)}
        onChange={(on) => (on ? addAutoLayout(projectId) : setAutoLayout(projectId, group.id, null))}
      />
      {layout && (
        <>
          <div className="px-2 py-1">
            <GlassSegmentedControl
              value={layout.direction}
              onChange={(direction) => set({ direction: direction as AutoLayout['direction'] })}
              options={[
                { value: 'vertical', label: t('autoLayout.vertical') },
                { value: 'horizontal', label: t('autoLayout.horizontal') },
              ]}
            />
          </div>
          <SliderField
            label={t('autoLayout.gap')}
            value={layout.gap}
            min={0}
            max={400}
            onChange={(gap) => set({ gap })}
          />
          <SliderField
            label={t('autoLayout.padX')}
            value={layout.padding.left}
            min={0}
            max={400}
            onChange={(n) => set({ padding: { ...layout.padding, left: n, right: n } })}
          />
          <SliderField
            label={t('autoLayout.padY')}
            value={layout.padding.top}
            min={0}
            max={400}
            onChange={(n) => set({ padding: { ...layout.padding, top: n, bottom: n } })}
          />
          <SelectField
            label={t('autoLayout.align')}
            value={layout.align}
            options={(['start', 'center', 'end', 'stretch'] as const).map((value) => ({
              value,
              label: t(`autoLayout.alignOptions.${value}`),
            }))}
            onChange={(align) => set({ align: align as AutoLayout['align'] })}
          />
          <SelectField
            label={t('autoLayout.width')}
            value={layout.width}
            options={[
              { value: 'hug', label: t('autoLayout.hug') },
              { value: 'fixed', label: t('autoLayout.fixed') },
            ]}
            onChange={(width) => set({ width: width as AutoLayout['width'] })}
          />
          <SelectField
            label={t('autoLayout.height')}
            value={layout.height}
            options={[
              { value: 'hug', label: t('autoLayout.hug') },
              { value: 'fixed', label: t('autoLayout.fixed') },
            ]}
            onChange={(height) => set({ height: height as AutoLayout['height'] })}
          />
        </>
      )}
    </Section>
  );
}

/** How the layer sits in its auto-layout parent. */
export function LayoutItemControls({
  layer,
  parent,
  update,
}: {
  layer: CalqoLayer;
  parent: GroupLayer;
  update: Update;
}) {
  const { t } = useTranslation('editor');
  const layout = parent.layout;
  if (!layout) return null;
  const item = layer.layoutItem ?? {};
  const set = (patch: Partial<LayoutItem>) => update({ layoutItem: { ...item, ...patch } });
  const options = [
    { value: 'fixed', label: t('autoLayout.fixed') },
    { value: 'hug', label: t('autoLayout.hug') },
    { value: 'fill', label: t('autoLayout.fill') },
  ];
  return (
    <Section title={t('autoLayout.item')}>
      <SelectField
        label={t('autoLayout.width')}
        value={childSizing(layer, layout, 'w')}
        options={options}
        onChange={(width) => set({ width: width as LayoutItem['width'] })}
      />
      <SelectField
        label={t('autoLayout.height')}
        value={childSizing(layer, layout, 'h')}
        options={options}
        onChange={(height) => set({ height: height as LayoutItem['height'] })}
      />
      <Toggle
        label={t('autoLayout.absolute')}
        hint={t('autoLayout.absoluteHint')}
        checked={Boolean(item.absolute)}
        onChange={(absolute) => set({ absolute: absolute || undefined })}
      />
    </Section>
  );
}

export function AddAutoLayoutButton({ projectId }: { projectId: string }) {
  const { t } = useTranslation('editor');
  return (
    <InlineButton
      icon={LayoutList}
      label={t('autoLayout.add')}
      onClick={() => addAutoLayout(projectId)}
    />
  );
}

// --- Artboard: layout grid and suggestions ---------------------------------

export function LayoutGridControls({
  projectId,
  artboard,
}: {
  projectId: string;
  artboard: CalqoArtboard;
}) {
  const { t } = useTranslation('editor');
  const grid = artboard.layoutGrid;
  const set = (patch: Partial<LayoutGrid>) =>
    setLayoutGrid(projectId, artboard.id, { ...(grid ?? DEFAULT_LAYOUT_GRID), ...patch });
  const platform = useUiStore((s) => s.platformPreview.platform);
  const setPlatformPreview = useUiStore((s) => s.setPlatformPreview);
  return (
    <Section title={t('layoutGrid.title')} defaultOpen={Boolean(grid) || platform !== 'off'}>
      <Toggle
        label={t('layoutGrid.platform')}
        hint={t('layoutGrid.platformHint')}
        checked={platform !== 'off'}
        onChange={(on) => setPlatformPreview({ platform: on ? 'auto' : 'off' })}
      />
      <Toggle
        label={t('layoutGrid.enable')}
        hint={t('layoutGrid.hint')}
        checked={Boolean(grid)}
        onChange={(on) => setLayoutGrid(projectId, artboard.id, on ? DEFAULT_LAYOUT_GRID : null)}
      />
      {grid && (
        <>
          <Toggle
            label={t('layoutGrid.visible')}
            checked={grid.visible}
            onChange={(visible) => set({ visible })}
          />
          <SliderField
            label={t('layoutGrid.columns')}
            value={grid.columns}
            min={1}
            max={24}
            onChange={(columns) => set({ columns: Math.round(columns) })}
          />
          <NumberField
            label={t('layoutGrid.gutter')}
            value={grid.gutter}
            min={0}
            onChange={(gutter) => set({ gutter: Math.max(0, Math.min(2000, gutter)) })}
          />
          <NumberField
            label={t('layoutGrid.margin')}
            value={grid.margin}
            min={0}
            onChange={(margin) => set({ margin: Math.max(0, Math.min(4000, margin)) })}
          />
          <NumberField
            label={t('layoutGrid.baseline')}
            value={grid.baseline ?? 0}
            min={0}
            onChange={(baseline) =>
              set({ baseline: baseline >= 2 ? Math.min(400, baseline) : undefined })
            }
          />
          {grid.baseline && (
            <NumberField
              label={t('layoutGrid.offset')}
              value={grid.baselineOffset}
              min={0}
              onChange={(baselineOffset) =>
                set({ baselineOffset: Math.max(0, Math.min(4000, baselineOffset)) })
              }
            />
          )}
        </>
      )}
    </Section>
  );
}

export function SpacingSuggestionsControls({
  projectId,
  artboard,
  locale,
}: {
  projectId: string;
  artboard: CalqoArtboard;
  locale: string;
}) {
  const { t } = useTranslation('editor');
  const [enabled, setEnabled] = useState(false);
  const suggestions = useMemo(
    () => (enabled ? spacingSuggestions(artboard, locale) : []),
    [enabled, artboard, locale],
  );
  return (
    <Section title={t('spacing.title')} defaultOpen={false}>
      <Toggle
        label={t('spacing.enable')}
        hint={t('spacing.hint')}
        checked={enabled}
        onChange={setEnabled}
      />
      {enabled && suggestions.length === 0 && (
        <p className="px-2 py-1 text-[11.5px] text-[var(--calqo-text-3)]">{t('spacing.none')}</p>
      )}
      {suggestions.map((s) => (
        <div
          key={s.id}
          className="mx-1 my-1 flex items-center gap-2 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] px-2 py-1.5 text-[11.5px]"
        >
          <span className="min-w-0 flex-1">
            {s.kind === 'widow'
              ? t('spacing.widow', { layer: s.layerName, word: s.word })
              : t('spacing.gaps', {
                  layers: s.layerNames.join(', '),
                  gaps: s.gaps.join(' / '),
                  target: Math.round(s.target),
                })}
          </span>
          <GlassButton onClick={() => applySpacingSuggestion(projectId, s)}>
            {s.kind === 'widow'
              ? t('spacing.balance')
              : t('spacing.even', { target: Math.round(s.target) })}
          </GlassButton>
        </div>
      ))}
    </Section>
  );
}
