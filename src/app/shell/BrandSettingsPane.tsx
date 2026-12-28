import { listStyles, type LayerStyle } from '@/editor/brand/layerStyles';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePlus, Plus, Trash2, X } from 'lucide-react';
import { GlassButton, GlassIconButton } from '@/components/glass';
import { assetStorage, dialog } from '@/lib/adapters';
import type { BrandProfileRecord } from '@/lib/adapters';
import {
  clearBrandLogo,
  createBrandProfile,
  deleteBrandProfile,
  listBrandProfiles,
  saveBrandProfile,
  setBrandLogo,
} from '@/editor/brand/brandService';
import { MOTION_THEME_IDS } from '@/editor/themes/catalog';
import type { SavedMotionTheme } from '@/editor/themes/motionThemes';
import { insertBrandLogo } from '@/editor/commands/projectCommands';
import { measureImageFile } from '@/lib/utils/imageAsset';
import { useFontOptions } from '@/lib/hooks/useFontOptions';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { useProjectStore } from '@/lib/state/projectStore';
import { brandVariablesOf } from '@/editor/brand/variables';
import type { GlossaryEntry } from '@/lib/schema';

function LogoPreview({ assetId }: { assetId?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    setUrl(null);
    if (!assetId) return undefined;
    void assetStorage.getAssetBlob(assetId).then((blob) => {
      if (!blob) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [assetId]);
  if (!url) return null;
  return (
    <img
      src={url}
      alt=""
      className="h-10 w-10 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] object-contain"
    />
  );
}

type BrandVariables = NonNullable<BrandProfileRecord['variables']>;

const field =
  'h-8 min-w-0 field px-2 text-[12px] text-[var(--calqo-text)]';

/** Named colour, spacing and typography variables (1.2). Projects take them
 * on by name from the Style pane, with a preview. */
function BrandVariablesEditor({
  variables,
  projectId,
  onChange,
}: {
  variables: BrandProfileRecord['variables'];
  projectId: string | null;
  onChange: (variables: BrandVariables) => void;
}) {
  const { t } = useTranslation('common');
  const project = useProjectStore((s) => (projectId ? s.projects[projectId] : undefined));
  const colors = variables?.colors ?? [];
  const spacing = variables?.spacing ?? [];
  const typography = variables?.typography ?? [];
  const set = (patch: Partial<BrandVariables>) =>
    onChange({ colors, spacing, typography, ...patch });
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
          {t('settings.brand.variables')}
        </span>
        <GlassButton disabled={!project} onClick={() => project && onChange(brandVariablesOf(project))}>
          {t('settings.brand.variablesFromProject')}
        </GlassButton>
      </div>
      <p className="text-[11px] text-[var(--calqo-text-3)]">{t('settings.brand.variablesHint')}</p>
      {colors.map((entry, index) => (
        <div key={`c-${index}`} className="flex items-center gap-1.5">
          <input
            type="color"
            aria-label={entry.name}
            value={/^#[0-9a-f]{6}$/i.test(entry.value) ? entry.value : '#000000'}
            onChange={(event) =>
              set({ colors: colors.map((c, i) => (i === index ? { ...c, value: event.target.value } : c)) })
            }
            className="h-7 w-9 cursor-pointer field"
          />
          <input
            value={entry.name}
            aria-label={t('settings.brand.variableName')}
            onChange={(event) =>
              set({ colors: colors.map((c, i) => (i === index ? { ...c, name: event.target.value } : c)) })
            }
            className={`${field} flex-1`}
          />
          <GlassIconButton
            label={t('settings.brand.removeVariable')}
            onClick={() => set({ colors: colors.filter((_, i) => i !== index) })}
          >
            <X size={12} />
          </GlassIconButton>
        </div>
      ))}
      {spacing.map((entry, index) => (
        <div key={`s-${index}`} className="flex items-center gap-1.5">
          <input
            type="number"
            min={0}
            aria-label={entry.name}
            value={entry.value}
            onChange={(event) =>
              set({
                spacing: spacing.map((v, i) =>
                  i === index ? { ...v, value: Math.max(0, Number(event.target.value) || 0) } : v,
                ),
              })
            }
            className={`${field} w-16`}
          />
          <input
            value={entry.name}
            aria-label={t('settings.brand.variableName')}
            onChange={(event) =>
              set({ spacing: spacing.map((v, i) => (i === index ? { ...v, name: event.target.value } : v)) })
            }
            className={`${field} flex-1`}
          />
          <GlassIconButton
            label={t('settings.brand.removeVariable')}
            onClick={() => set({ spacing: spacing.filter((_, i) => i !== index) })}
          >
            <X size={12} />
          </GlassIconButton>
        </div>
      ))}
      {typography.map((entry, index) => (
        <div key={`t-${index}`} className="flex items-center gap-1.5 text-[12px]">
          <span className="min-w-0 flex-1 truncate">
            {entry.name}
            <span className="ml-1 text-[11px] text-[var(--calqo-text-3)]">
              {entry.style.fontFamily} · {Math.round(entry.style.fontSize)}
            </span>
          </span>
          <GlassIconButton
            label={t('settings.brand.removeVariable')}
            onClick={() => set({ typography: typography.filter((_, i) => i !== index) })}
          >
            <X size={12} />
          </GlassIconButton>
        </div>
      ))}
      <div className="flex gap-1.5">
        <GlassButton
          onClick={() =>
            set({ colors: [...colors, { name: t('settings.brand.newColorName'), value: '#0A2540' }] })
          }
        >
          <Plus size={13} />
          {t('settings.brand.addColorVariable')}
        </GlassButton>
        <GlassButton
          onClick={() => set({ spacing: [...spacing, { name: t('settings.brand.newSpacingName'), value: 16 }] })}
        >
          <Plus size={13} />
          {t('settings.brand.addSpacingVariable')}
        </GlassButton>
      </div>
    </div>
  );
}

/** Brand Lite profile CRUD (Settings ▸ Brand): palette, fonts, logo, and
 * do-not-translate glossary defaults that seed new projects and prompts. */
export function BrandSettingsPane() {
  const { t } = useTranslation('common');
  const [styles, setStyles] = useState<LayerStyle[]>([]);
  useEffect(() => {
    void listStyles().then(setStyles).catch(() => setStyles([]));
  }, []);
  const [motions, setMotions] = useState<SavedMotionTheme[]>([]);
  useEffect(() => {
    // The theme engine is large, and the settings must open quickly.
    void import('@/editor/themes/themeLibrary')
      .then(({ listSavedMotionThemes }) => listSavedMotionThemes())
      .then(setMotions, () => setMotions([]));
  }, []);
  const [profiles, setProfiles] = useState<BrandProfileRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newColor, setNewColor] = useState('#0A2540');
  const logoInputRef = useRef<HTMLInputElement>(null);
  const fontOptions = useFontOptions();
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const [logoStatus, setLogoStatus] = useState<string | null>(null);
  const profilesRef = useRef<BrandProfileRecord[]>([]);

  const refresh = async (keep?: string) => {
    const list = await listBrandProfiles();
    profilesRef.current = list;
    setProfiles(list);
    setSelectedId((prev) => keep ?? prev ?? list[0]?.id ?? null);
  };

  useEffect(() => {
    void refresh();
  }, []);

  const selected = profiles.find((profile) => profile.id === selectedId) ?? null;

  const update = async (patch: Partial<BrandProfileRecord>) => {
    const current = profilesRef.current.find((profile) => profile.id === selectedId);
    if (!current) return;
    const next = { ...current, ...patch };
    profilesRef.current = profilesRef.current.map((profile) =>
      profile.id === next.id ? next : profile,
    );
    setProfiles(profilesRef.current);
    await saveBrandProfile(next);
  };

  const addProfile = async () => {
    const record = await createBrandProfile(t('settings.brand.newName'));
    await refresh(record.id);
  };

  const removeProfile = async () => {
    if (!selected) return;
    const confirmed = await dialog.confirm({
      title: t('settings.brand.deleteTitle'),
      message: t('settings.brand.deleteMessage', { name: selected.name }),
    });
    if (!confirmed) return;
    await deleteBrandProfile(selected.id);
    setSelectedId(null);
    await refresh();
  };

  const uploadLogo = async (file: File) => {
    if (!selected) return;
    const measured = await measureImageFile(file);
    await setBrandLogo(selected, file, {
      name: file.name,
      mimeType: file.type,
      width: measured.width,
      height: measured.height,
    });
    await refresh(selected.id);
  };

  const insertLogo = async () => {
    if (!selected || !activeProjectId) return;
    setLogoStatus(null);
    const ok = await insertBrandLogo(activeProjectId, selected);
    setLogoStatus(ok ? t('settings.brand.logoInserted') : t('settings.brand.logoInsertFailed'));
  };

  const updateGlossaryEntry = (index: number, patch: Partial<GlossaryEntry>) => {
    if (!selected) return;
    const glossary = selected.glossary.map((entry, i) =>
      i === index ? { ...entry, ...patch } : entry,
    );
    void update({ glossary });
  };

  return (
    <section className="space-y-5">
      <div className="flex items-center gap-2">
        <select
          aria-label={t('settings.brand.profile')}
          value={selectedId ?? ''}
          onChange={(event) => setSelectedId(event.target.value || null)}
          className="h-9 min-w-0 flex-1 field px-3 text-[13px] text-[var(--calqo-text)]"
        >
          {profiles.length === 0 && (
            <option value="">{t('settings.brand.none')}</option>
          )}
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>
        <GlassButton onClick={() => void addProfile()}>
          <Plus size={14} />
          {t('settings.brand.add')}
        </GlassButton>
        {selected && (
          <GlassIconButton
            label={t('settings.brand.delete')}
            onClick={() => void removeProfile()}
          >
            <Trash2 size={14} />
          </GlassIconButton>
        )}
      </div>

      {!selected ? (
        <p className="text-[12.5px] text-[var(--calqo-text-3)]">
          {t('settings.brand.emptyHint')}
        </p>
      ) : (
        <>
          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
              {t('settings.brand.name')}
            </span>
            <input
              value={selected.name}
              onChange={(event) => void update({ name: event.target.value })}
              className="h-9 w-full field px-3 text-[13px] text-[var(--calqo-text)]"
            />
          </label>

          {styles.length > 0 && (
            <fieldset className="space-y-1 text-xs">
              <legend className="font-medium">{t('editor:fx.styles')}</legend>
              {styles.map(style => (
                <label key={style.id} className="flex items-center gap-2 py-1">
                  <input type="checkbox" checked={selected.styleIds?.includes(style.id) ?? false}
                    onChange={event => {
                      const ids = selected.styleIds ?? [];
                      void update({styleIds: event.target.checked
                        ? [...ids, style.id] : ids.filter(id => id !== style.id)});
                    }} />
                  {style.name}
                </label>
              ))}
            </fieldset>
          )}

          <div className="space-y-1.5">
            <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
              {t('settings.brand.palette')}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {selected.palette.map((color, index) => (
                <span
                  key={`${color}-${index}`}
                  className="group relative inline-flex"
                >
                  <span
                    className="h-7 w-7 rounded-full ring-1 ring-black/10"
                    style={{ background: color }}
                    title={color}
                  />
                  <button
                    type="button"
                    aria-label={t('settings.brand.removeColor', { color })}
                    onClick={() =>
                      void update({
                        palette: selected.palette.filter((_, i) => i !== index),
                      })
                    }
                    className="touch-hitarea absolute -right-1 -top-1 hidden h-4 w-4 place-items-center rounded-full bg-[var(--calqo-glass-strong,#333)] text-white group-hover:grid any-pointer-coarse:grid"
                  >
                    <X size={9} />
                  </button>
                </span>
              ))}
              <input
                type="color"
                aria-label={t('settings.brand.pickColor')}
                value={newColor}
                onChange={(event) => setNewColor(event.target.value)}
                className="h-7 w-9 cursor-pointer field"
              />
              <GlassButton
                onClick={() => void update({ palette: [...selected.palette, newColor] })}
              >
                <Plus size={13} />
                {t('settings.brand.addColor')}
              </GlassButton>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
                {t('settings.brand.headingFont')}
              </span>
              <select
                value={selected.headingFont ?? ''}
                onChange={(event) =>
                  void update({ headingFont: event.target.value || undefined })
                }
                className="h-9 w-full field px-2 text-[12.5px] text-[var(--calqo-text)]"
              >
                <option value="">{t('settings.brand.fontDefault')}</option>
                {fontOptions.map((font) => (
                  <option key={font.family} value={font.family}>
                    {font.family}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
                {t('settings.brand.bodyFont')}
              </span>
              <select
                value={selected.bodyFont ?? ''}
                onChange={(event) =>
                  void update({ bodyFont: event.target.value || undefined })
                }
                className="h-9 w-full field px-2 text-[12.5px] text-[var(--calqo-text)]"
              >
                <option value="">{t('settings.brand.fontDefault')}</option>
                {fontOptions.map((font) => (
                  <option key={font.family} value={font.family}>
                    {font.family}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
              {t('settings.brand.motion')}
            </span>
            <select
              value={selected.motionThemeId ?? ''}
              onChange={(event) =>
                void update({ motionThemeId: event.target.value || undefined })
              }
              className="h-9 w-full field px-2 text-[12.5px] text-[var(--calqo-text)]"
            >
              <option value="">{t('settings.brand.motionNone')}</option>
              {motions.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.name}
                </option>
              ))}
              {MOTION_THEME_IDS.map((id) => (
                <option key={id} value={id}>
                  {t(`editor:themes.motions.${id}`)}
                </option>
              ))}
            </select>
            <span className="block text-[11px] text-[var(--calqo-text-3)]">
              {t('settings.brand.motionHint')}
            </span>
          </label>

          <BrandVariablesEditor
            variables={selected.variables}
            projectId={activeProjectId}
            onChange={(variables) => void update({ variables })}
          />

          <div className="space-y-1.5">
            <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
              {t('settings.brand.logo')}
            </span>
            <input
              ref={logoInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void uploadLogo(file);
                event.currentTarget.value = '';
              }}
            />
            <div className="flex items-center gap-2">
              <LogoPreview assetId={selected.logoAssetId} />
              <GlassButton onClick={() => logoInputRef.current?.click()}>
                <ImagePlus size={13} />
                {selected.logoAssetId
                  ? t('settings.brand.replaceLogo')
                  : t('settings.brand.uploadLogo')}
              </GlassButton>
              {selected.logoAssetId && (
                <>
                  <GlassButton
                    disabled={!activeProjectId}
                    onClick={() => void insertLogo()}
                  >
                    {t('settings.brand.insertLogo')}
                  </GlassButton>
                  <GlassIconButton
                    label={t('settings.brand.removeLogo')}
                    onClick={() =>
                      void clearBrandLogo(selected).then(() => refresh(selected.id))
                    }
                  >
                    <Trash2 size={13} />
                  </GlassIconButton>
                </>
              )}
            </div>
            {logoStatus && (
              <p className="text-[11.5px] text-[var(--calqo-text-3)]">{logoStatus}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
                {t('settings.brand.glossary')}
              </span>
              <GlassButton
                onClick={() =>
                  void update({
                    glossary: [
                      ...selected.glossary,
                      { source: '', mode: 'do-not-translate' },
                    ],
                  })
                }
              >
                <Plus size={13} />
                {t('settings.brand.addTerm')}
              </GlassButton>
            </div>
            <p className="text-[11px] text-[var(--calqo-text-3)]">
              {t('settings.brand.glossaryHint')}
            </p>
            {selected.glossary.map((entry, index) => (
              <div key={index} className="flex items-center gap-1.5">
                <input
                  value={entry.source}
                  placeholder={t('settings.brand.term')}
                  onChange={(event) =>
                    updateGlossaryEntry(index, { source: event.target.value })
                  }
                  className="h-8 min-w-0 flex-1 field px-2 text-[12px] text-[var(--calqo-text)]"
                />
                <select
                  value={entry.mode}
                  aria-label={t('settings.brand.termMode')}
                  onChange={(event) =>
                    updateGlossaryEntry(index, {
                      mode: event.target.value as GlossaryEntry['mode'],
                    })
                  }
                  className="h-8 field px-1.5 text-[11.5px] text-[var(--calqo-text)]"
                >
                  <option value="do-not-translate">
                    {t('settings.brand.doNotTranslate')}
                  </option>
                  <option value="preferred-translation">
                    {t('settings.brand.preferred')}
                  </option>
                </select>
                {entry.mode === 'preferred-translation' && (
                  <input
                    value={entry.target ?? ''}
                    placeholder={t('settings.brand.preferredValue')}
                    onChange={(event) =>
                      updateGlossaryEntry(index, { target: event.target.value })
                    }
                    className="h-8 min-w-0 flex-1 field px-2 text-[12px] text-[var(--calqo-text)]"
                  />
                )}
                <GlassIconButton
                  label={t('settings.brand.removeTerm')}
                  onClick={() =>
                    void update({
                      glossary: selected.glossary.filter((_, i) => i !== index),
                    })
                  }
                >
                  <X size={12} />
                </GlassIconButton>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
