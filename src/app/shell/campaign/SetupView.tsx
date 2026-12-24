import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePlus } from 'lucide-react';
import { GlassButton } from '@/components/glass';
import {
  applyCampaign,
  drawCampaignCodes,
} from '@/editor/commands/campaignCommands';
import { gapsOf, localesOf, recordName } from '@/editor/campaign/build';
import {
  formatChoices,
  importRows,
  matchImages,
  MAX_COLUMNS,
  MAX_RECORDS,
} from '@/editor/campaign/draft';
import { fieldTargets } from '@/editor/campaign/fields';
import { planCampaign } from '@/editor/campaign/plan';
import {
  decodeTable,
  hasHeader,
  MAX_TABLE_BYTES,
  parseTable,
} from '@/editor/campaign/table';
import { COMMON_CONTENT_LOCALES } from '@/editor/i18n-content/contentLocaleService';
import type { CalqoAssetRef, CalqoProject, Campaign } from '@/lib/schema';
import { DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import { selectionStore } from '@/lib/state/selectionStore';
import { saveImageAsset } from '@/lib/utils/imageAsset';
import { fieldClass } from '@/app/shell/fieldClass';
import { DataTable } from './DataTable';
import { PreviewPosts } from './PreviewPosts';

const STEPS = ['data', 'match', 'formats'] as const;
type Step = (typeof STEPS)[number];

export function SetupView({
  project,
  campaign,
  pending,
  setPending,
  onCancel,
  onDone,
}: {
  project: CalqoProject;
  /** The campaign to change, or null for a new one. */
  campaign: Campaign | null;
  pending: CalqoAssetRef[];
  setPending: (update: (now: CalqoAssetRef[]) => CalqoAssetRef[]) => void;
  onCancel: () => void;
  /** `review` when existing posts may have to change. */
  onDone: (id: string, review: boolean) => void;
}) {
  const { t } = useTranslation('editor');
  const [draft, setDraft] = useState<Campaign | null>(campaign);
  const [step, setStep] = useState<Step>('data');
  const [pasting, setPasting] = useState(!campaign);
  const [text, setText] = useState('');
  const [header, setHeader] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState('');
  const tableInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);

  const templates = project.artboards.filter((board) => !board.campaign);
  const [templateId, setTemplateId] = useState(() => {
    if (campaign) return campaign.template;
    const active = selectionStore.getState().activeArtboardId;
    return (
      templates.find(({ id }) => id === active)?.id ?? templates[0]?.id ?? ''
    );
  });
  const template = project.artboards.find(({ id }) => id === templateId);
  const targets = useMemo(
    () => (template ? fieldTargets(template) : []),
    [template],
  );
  const rows = useMemo(() => parseTable(text), [text]);
  const named = header ?? hasHeader(rows);
  const count = rows.length - (named ? 1 : 0);
  const label = (id: string, name: string) =>
    t(`presets.${id}`, { defaultValue: name });

  const change = (patch: Partial<Campaign>) =>
    setDraft((now) => now && { ...now, ...patch });
  const read = () => {
    if (!template || count < 1) return null;
    const next = importRows(
      draft,
      rows,
      named,
      template,
      project.contentLocales,
      {
        campaign: t('campaign.defaultName', {
          count: (project.campaigns?.length ?? 0) + 1,
        }),
        column: (n) => t('campaign.column', { count: n }),
        format: formatChoices(template, label)[0].name,
      },
    );
    setDraft(next);
    setPasting(false);
    setText('');
    setHeader(null);
    return next;
  };

  const openTable = async (file: File) => {
    if (file.size > MAX_TABLE_BYTES) {
      setNote(t('campaign.tableTooLarge'));
      return;
    }
    setNote('');
    setHeader(null);
    setText(decodeTable(new Uint8Array(await file.arrayBuffer())));
    setPasting(true);
  };
  const addImages = async (files: File[]) => {
    if (!draft || !files.length) return;
    setBusy(true);
    setNote('');
    try {
      const matches = matchImages(draft, [picking], files);
      const saved = new Map<File, CalqoAssetRef>();
      for (const { file } of matches)
        if (!saved.has(file))
          saved.set(file, await saveImageAsset(project.id, file));
      setPending((now) => [...now, ...saved.values()]);
      setDraft(
        (now) =>
          now && {
            ...now,
            records: now.records.map((record) => {
              const match = matches.find((item) => item.record === record.id);
              return match
                ? {
                    ...record,
                    images: {
                      ...record.images,
                      [picking]: { assetId: saved.get(match.file)!.id },
                    },
                  }
                : record;
            }),
          },
      );
      setNote(
        t('campaign.imagesFound', {
          count: matches.length,
          total: draft.records.filter((record) => record.values[picking])
            .length,
        }),
      );
    } catch (error) {
      console.error('[Calqo] campaign images could not be read', error);
      setNote(t('campaign.imagesFailed'));
    } finally {
      setBusy(false);
    }
  };

  const formats = useMemo(
    () =>
      template
        ? formatChoices(template, (id, name) =>
            t(`presets.${id}`, { defaultValue: name }),
          )
        : [],
    [t, template],
  );
  const total = draft ? draft.records.length * draft.formats.length : 0;
  const others = project.artboards.filter(
    (board) => board.campaign?.id !== draft?.id,
  ).length;
  const tooMany = others + total > DOCUMENT_LIMITS.artboards;
  const gaps = useMemo(
    () =>
      draft?.records
        .map((record) => ({ record, gaps: gapsOf(draft, record, template) }))
        .filter((item) => item.gaps.length) ?? [],
    [draft, template],
  );

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const create = async () => {
    if (!draft) return;
    setBusy(true);
    setNote('');
    try {
      if (campaign) {
        // An existing campaign changes no post until the review is applied.
        await applyCampaign(project.id, draft, [], pending);
      } else {
        const codes: CalqoAssetRef[] = [];
        const qr = await drawCampaignCodes(project, draft, codes);
        setPending((now) => [...now, ...codes]);
        const plans = await planCampaign(
          { ...project, assets: [...project.assets, ...codes] },
          draft,
          qr,
        );
        await applyCampaign(project.id, draft, plans, [...pending, ...codes]);
      }
      // Used files belong to the project now, and the others are gone.
      setPending(() => []);
      if (alive.current) onDone(draft.id, !!campaign);
    } catch (error) {
      console.error('[Calqo] campaign could not be made', error);
      setNote(t('campaign.failed'));
    } finally {
      setBusy(false);
    }
  };

  const at = STEPS.indexOf(step);
  const canGoOn =
    step === 'data'
      ? pasting
        ? count > 0 && !!template
        : !!draft?.records.length
      : step === 'match'
        ? !!draft?.fields.length
        : !!draft?.formats.length && !tooMany;
  const next = () => {
    if (step === 'data' && pasting && !read()) return;
    if (at < STEPS.length - 1) setStep(STEPS[at + 1]);
    else void create();
  };

  return (
    <>
      <ol
        className="mb-3 flex gap-4 text-[12px]"
        aria-label={t('campaign.steps')}
      >
        {STEPS.map((name, i) => (
          <li
            key={name}
            aria-current={name === step ? 'step' : undefined}
            className={
              name === step ? 'font-semibold' : 'text-[var(--calqo-text-3)]'
            }
          >
            {i + 1}. {t(`campaign.step.${name}`)}
          </li>
        ))}
      </ol>
      <input
        ref={tableInput}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
        className="hidden"
        aria-label={t('campaign.openTable')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.currentTarget.value = '';
          if (file) void openTable(file);
        }}
      />
      <input
        ref={imageInput}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        aria-label={t('campaign.chooseImages')}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.currentTarget.value = '';
          void addImages(files);
        }}
      />
      <div className="calqo-scroll min-h-0 flex-1 -m-1 overflow-y-auto p-1 text-[12.5px]">
        {step === 'data' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-[200px]">
                {t('campaign.template')}
                <select
                  className={fieldClass}
                  value={templateId}
                  disabled={!!campaign}
                  onChange={(event) => setTemplateId(event.target.value)}
                >
                  {templates.map((board) => (
                    <option key={board.id} value={board.id}>
                      {board.name}
                    </option>
                  ))}
                </select>
              </label>
              {draft && (
                <label className="min-w-[200px]">
                  {t('campaign.name')}
                  <input
                    className={fieldClass}
                    maxLength={64}
                    value={draft.name}
                    onChange={(event) => change({ name: event.target.value })}
                    onBlur={() =>
                      !draft.name.trim() &&
                      change({ name: t('campaign.title') })
                    }
                  />
                </label>
              )}
              <GlassButton onClick={() => tableInput.current?.click()}>
                {t('campaign.openTable')}
              </GlassButton>
              {draft && (
                <GlassButton onClick={() => setPasting((now) => !now)}>
                  {t(pasting ? 'campaign.showTable' : 'campaign.pasteAgain')}
                </GlassButton>
              )}
            </div>
            {pasting ? (
              <>
                <label className="block">
                  {t('campaign.paste')}
                  <textarea
                    autoFocus
                    rows={12}
                    spellCheck={false}
                    className={`${fieldClass} whitespace-pre font-mono text-[11.5px]`}
                    placeholder={t('campaign.pasteHint')}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={(event) => {
                      // Rows pasted from a spreadsheet hold tabs already.
                      if (
                        event.key === 'Enter' &&
                        (event.metaKey || event.ctrlKey)
                      )
                        next();
                    }}
                  />
                </label>
                {rows.length > 0 && (
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={named}
                        onChange={(event) => setHeader(event.target.checked)}
                      />
                      {t('campaign.header')}
                    </label>
                    <p role="status">
                      {t('campaign.read', { count, columns: rows[0].length })}
                    </p>
                    {(count > MAX_RECORDS || rows[0].length > MAX_COLUMNS) && (
                      <p className="text-[var(--calqo-danger)]">
                        {t('campaign.truncated', {
                          rows: MAX_RECORDS,
                          columns: MAX_COLUMNS,
                        })}
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              draft && (
                <DataTable
                  campaign={draft}
                  onChange={(records) => change({ records })}
                />
              )
            )}
          </div>
        )}

        {step === 'match' && draft && template && (
          <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
            <div className="min-w-0 space-y-3">
              {targets.length === 0 && <p>{t('campaign.noTargets')}</p>}
              <ul className="space-y-1.5">
                {draft.columns.map((column) => {
                  const field = draft.fields.find(
                    (item) => item.column === column.id,
                  );
                  const target = targets.find(({ id }) => id === field?.layer);
                  const sample =
                    draft.records.find((record) => record.values[column.id])
                      ?.values[column.id] ?? '';
                  const setField = (value: Campaign['fields'][number] | null) =>
                    change({
                      fields: [
                        ...draft.fields.filter(
                          (item) =>
                            item.column !== column.id &&
                            // One column fills a layer in a language.
                            !(
                              value &&
                              item.layer === value.layer &&
                              item.locale === value.locale
                            ),
                        ),
                        ...(value ? [value] : []),
                      ],
                    });
                  return (
                    <li
                      key={column.id}
                      className="flex flex-wrap items-center gap-2 rounded-[12px] border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-2.5"
                    >
                      <div className="min-w-[140px] flex-1">
                        <p className="truncate font-medium">{column.name}</p>
                        <p className="truncate text-[11px] text-[var(--calqo-text-3)]">
                          {sample || t('campaign.emptyColumn')}
                        </p>
                      </div>
                      <select
                        aria-label={t('campaign.fills', { name: column.name })}
                        className={`${fieldClass} !mt-0 !w-[190px]`}
                        value={field?.layer ?? ''}
                        onChange={(event) =>
                          setField(
                            event.target.value
                              ? { layer: event.target.value, column: column.id }
                              : null,
                          )
                        }
                      >
                        <option value="">{t('campaign.unused')}</option>
                        {targets.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} ({t(`campaign.kind.${item.kind}`)})
                          </option>
                        ))}
                      </select>
                      {field &&
                        (target?.kind === 'text' ||
                          target?.kind === 'list') && (
                          <select
                            aria-label={t('campaign.languageOf', {
                              name: column.name,
                            })}
                            className={`${fieldClass} !mt-0 !w-[130px]`}
                            value={field.locale ?? ''}
                            onChange={(event) => {
                              const { locale: _old, ...rest } = field;
                              setField({
                                ...rest,
                                ...(event.target.value
                                  ? { locale: event.target.value }
                                  : {}),
                              });
                            }}
                          >
                            <option value="">
                              {t('campaign.allLanguages')}
                            </option>
                            {[
                              ...new Set([
                                ...localesOf(project, draft),
                                ...COMMON_CONTENT_LOCALES.map(
                                  ({ code }) => code,
                                ),
                              ]),
                            ].map((code) => (
                              <option key={code} value={code}>
                                {COMMON_CONTENT_LOCALES.find(
                                  (item) => item.code === code,
                                )?.name ?? code}
                              </option>
                            ))}
                          </select>
                        )}
                      {target?.kind === 'image' && (
                        <GlassButton
                          disabled={busy}
                          aria-label={t('campaign.chooseImagesFor', {
                            name: column.name,
                          })}
                          onClick={() => {
                            setPicking(column.id);
                            imageInput.current?.click();
                          }}
                        >
                          <ImagePlus size={14} />
                          {t('campaign.chooseImages')}
                        </GlassButton>
                      )}
                    </li>
                  );
                })}
              </ul>
              <label className="block max-w-[280px]">
                {t('campaign.titleColumn')}
                <select
                  className={fieldClass}
                  value={draft.title}
                  onChange={(event) => change({ title: event.target.value })}
                >
                  {draft.columns.map((column) => (
                    <option key={column.id} value={column.id}>
                      {column.name}
                    </option>
                  ))}
                </select>
              </label>
              <details open={gaps.length > 0 && gaps.length <= 5}>
                <summary className="cursor-pointer" role="status">
                  {gaps.length
                    ? t('campaign.gaps', { count: gaps.length })
                    : t('campaign.noGaps')}
                </summary>
                <ul className="mt-1 space-y-0.5 pl-4 text-[11.5px] text-[var(--calqo-danger)]">
                  {gaps.map(({ record, gaps: list }) => (
                    <li key={record.id}>
                      {recordName(draft, record)}:{' '}
                      {list
                        .map(({ column, reason }) =>
                          t(`campaign.gap.${reason}`, {
                            column: draft.columns.find(
                              ({ id }) => id === column,
                            )?.name,
                            file: record.values[column],
                          }),
                        )
                        .join(', ')}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
            <PreviewPosts
              project={project}
              campaign={draft}
              template={template}
            />
          </div>
        )}

        {step === 'formats' && draft && (
          <div className="space-y-3">
            <fieldset className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              <legend className="mb-2">{t('campaign.formatsHint')}</legend>
              {formats.map((format) => {
                const chosen = draft.formats.some(({ id }) => id === format.id);
                return (
                  <label
                    key={format.id}
                    className="flex items-center gap-2 rounded-[10px] border border-[var(--calqo-divider)] px-2.5 py-2"
                  >
                    <input
                      type="checkbox"
                      checked={chosen}
                      onChange={() =>
                        change({
                          formats: chosen
                            ? draft.formats.filter(({ id }) => id !== format.id)
                            : [...draft.formats, format],
                        })
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {format.name}
                    </span>
                    <span className="text-[11px] text-[var(--calqo-text-3)]">
                      {format.width} × {format.height}
                    </span>
                  </label>
                );
              })}
            </fieldset>
            <p
              role="status"
              className={tooMany ? 'text-[var(--calqo-danger)]' : ''}
            >
              {tooMany
                ? t('campaign.tooMany', {
                    count: total,
                    free: Math.max(0, DOCUMENT_LIMITS.artboards - others),
                  })
                : t('campaign.total', {
                    count: total,
                    products: draft.records.length,
                    formats: draft.formats.length,
                  })}
            </p>
            <p className="text-[var(--calqo-text-3)]">
              {t('campaign.languages', {
                list: localesOf(project, draft)
                  .map((code) => code.toUpperCase())
                  .join(', '),
              })}
            </p>
          </div>
        )}
      </div>
      <footer className="mt-4 flex items-center gap-2">
        <p
          role="status"
          className="min-w-0 flex-1 text-[12px] text-[var(--calqo-text-2)]"
        >
          {note}
        </p>
        <GlassButton
          disabled={busy}
          onClick={() => (at ? setStep(STEPS[at - 1]) : onCancel())}
        >
          {t(at ? 'campaign.back' : 'common:actions.cancel')}
        </GlassButton>
        <GlassButton
          variant="primary"
          disabled={!canGoOn || busy}
          loading={busy}
          onClick={next}
        >
          {at < STEPS.length - 1
            ? t('campaign.next')
            : campaign
              ? t('campaign.saveChanges')
              : t('campaign.create', { count: total })}
        </GlassButton>
      </footer>
    </>
  );
}
