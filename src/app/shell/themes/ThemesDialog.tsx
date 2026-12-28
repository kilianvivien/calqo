import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Shuffle } from 'lucide-react';
import {
  GlassButton,
  GlassSegmentedControl,
  ModalHeader,
  ModalOverlay,
} from '@/components/glass';
import { ArtboardThumbnail } from '@/editor/canvas/ArtboardThumbnail';
import { loadCanvasFontFaces } from '@/editor/canvas/canvasFonts';
import { listBrandProfiles } from '@/editor/brand/brandService';
import { applyDesignTheme } from '@/editor/commands/themeCommands';
import { runPreflight } from '@/editor/preflight/preflight';
import { withTheme } from '@/editor/themes/applyTheme';
import { brandTheme } from '@/editor/themes/brandTheme';
import { DESIGN_THEMES } from '@/editor/themes/catalog';
import {
  themeColors,
  themeFaces,
  type DesignTheme,
  type ThemeVariant,
} from '@/editor/themes/theme';
import { listSavedThemes } from '@/editor/themes/themeLibrary';
import { useActiveArtboard, useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { ThemeEditor } from './ThemeEditor';
import { MotionTab } from './MotionTab';
import { card, cardState, note, type ThemeTabProps } from './themeCards';
import { useThemeName } from './useThemeName';

/** Restyle or animate the current design, and see it before anything changes. */
export function ThemesDialog() {
  const dialog = useUiStore((s) =>
    s.toolDialog?.kind === 'themes' ? s.toolDialog : null,
  );
  return dialog ? <Inner key={dialog.themeId} {...dialog} /> : null;
}

function Inner({
  tab: firstTab = 'design',
  themeId,
}: {
  tab?: 'design' | 'motion';
  themeId?: string;
}) {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  const artboard = useActiveArtboard();
  const setToolDialog = useUiStore((s) => s.setToolDialog);
  const close = useCallback(() => setToolDialog(null), [setToolDialog]);
  const [tab, setTab] = useState(firstTab);
  const [scope, setScope] = useState<'board' | 'project'>('project');

  if (!project || !artboard) return null;
  const several = project.artboards.length > 1;
  const props = {
    project,
    artboard,
    artboardIds: scope === 'board' && several ? [artboard.id] : undefined,
    close,
  };
  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="themes-title"
      className="flex max-h-[90vh] w-[min(860px,calc(100vw-2rem))] flex-col p-5"
    >
      <ModalHeader
        id="themes-title"
        title={t('themes.title')}
        subtitle={t(
          tab === 'design' ? 'themes.subtitle' : 'themes.motionSubtitle',
        )}
        onClose={close}
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <GlassSegmentedControl
          ariaLabel={t('themes.title')}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'design', label: t('themes.design') },
            { value: 'motion', label: t('themes.motion') },
          ]}
        />
        {several && (
          <GlassSegmentedControl
            ariaLabel={t('themes.scope')}
            value={scope}
            onChange={setScope}
            options={[
              { value: 'project', label: t('themes.scopes.project') },
              { value: 'board', label: t('themes.scopes.board') },
            ]}
          />
        )}
      </div>
      {tab === 'design' ? (
        <DesignTab {...props} themeId={themeId} />
      ) : (
        <MotionTab {...props} themeId={themeId} />
      )}
    </ModalOverlay>
  );
}

function DesignTab({
  project,
  artboard,
  artboardIds,
  close,
  themeId,
}: ThemeTabProps & { themeId?: string }) {
  const { t } = useTranslation('editor');
  const nameOf = useThemeName();
  const setToast = useUiStore((s) => s.setToast);
  const [variant, setVariant] = useState<ThemeVariant>('light');
  const [picked, setPicked] = useState(themeId ?? DESIGN_THEMES[0].id);
  const [shuffle, setShuffle] = useState(0);
  const [mine, setMine] = useState<DesignTheme[]>([]);
  const [editing, setEditing] = useState<DesignTheme | null>(null);
  const [fonts, setFonts] = useState<string>();
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [saved, profiles] = await Promise.all([
      listSavedThemes(),
      listBrandProfiles(),
    ]);
    setMine([
      ...saved,
      ...profiles.filter((p) => p.palette.length > 0).map(brandTheme),
    ]);
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const themes = useMemo(() => [...mine, ...DESIGN_THEMES], [mine]);
  const saved = themes.find((theme) => theme.id === picked) ?? DESIGN_THEMES[0];
  const theme = editing ?? saved;
  const fontKey = JSON.stringify(theme.type);
  useEffect(() => {
    let active = true;
    void loadCanvasFontFaces(themeFaces(theme)).then(
      () => active && setFonts(fontKey),
    );
    return () => {
      active = false;
    };
  }, [theme, fontKey]);

  const options = useMemo(
    () => ({
      theme,
      variant,
      shuffle,
      artboardIds,
      themeName: nameOf(theme),
      label: (key: string) => t(`themes.slots.${key}`),
    }),
    [theme, variant, shuffle, artboardIds, nameOf, t],
  );
  // Text is refitted to the theme's fonts, so they have to be there first.
  const result = useMemo(
    () => (fonts === fontKey ? withTheme(project, options) : null),
    [project, options, fonts, fontKey],
  );
  const board = result?.project.artboards.find((b) => b.id === artboard.id);
  const hard = useMemo(() => {
    if (!result) return 0;
    const ids = artboardIds ?? project.artboards.map((b) => b.id);
    const issues = runPreflight(result.project, { artboardIds: ids });
    return new Set(
      issues.filter((i) => i.kind === 'contrast').map((i) => i.layerId),
    ).size;
  }, [result, artboardIds, project]);

  const apply = async () => {
    setBusy(true);
    await applyDesignTheme(project.id, options);
    setToast(t('themes.applied', { name: nameOf(theme) }));
    close();
  };

  return (
    <>
      <div className="calqo-scroll grid min-h-0 flex-1 gap-4 -m-1 overflow-y-auto p-1 md:grid-cols-[300px_minmax(0,1fr)] md:overflow-hidden">
        <div className="space-y-2 md:-m-1 md:overflow-y-auto md:p-1">
          <div
            data-testid="theme-preview"
            className="grid min-h-[180px] place-items-center rounded-[var(--calqo-radius-md)] bg-[var(--calqo-workspace)] p-2 md:min-h-[300px]"
          >
            <ArtboardThumbnail
              project={result?.project ?? project}
              artboard={board ?? artboard}
              maxWidth={280}
              maxHeight={window.innerWidth < 768 ? 180 : 330}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <GlassSegmentedControl
              ariaLabel={t('themes.variant')}
              value={variant}
              onChange={(next) => {
                setVariant(next);
                setShuffle(0);
              }}
              options={[
                { value: 'light', label: t('themes.light') },
                { value: 'dark', label: t('themes.dark') },
              ]}
            />
            <GlassButton onClick={() => setShuffle((n) => n + 1)}>
              <Shuffle size={13} />
              {t('themes.shuffle')}
            </GlassButton>
          </div>
          {result && (
            <div className={note} role="status">
              <ul>
                {result.summary.protected > 0 && (
                  <li>
                    {t('themes.protected', { count: result.summary.protected })}
                  </li>
                )}
                {result.summary.linked > 0 && (
                  <li>
                    {t('themes.linked', { count: result.summary.linked })}
                  </li>
                )}
                {result.summary.shared > 0 && (
                  <li>
                    {t('themes.shared', { count: result.summary.shared })}
                  </li>
                )}
                {hard > 0 && (
                  <li className="text-[var(--calqo-text)]">
                    {t('themes.hard', { count: hard })}
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
        <div className="calqo-scroll min-h-0 md:-m-1 md:overflow-y-auto md:p-1">
          {editing ? (
            <ThemeEditor
              theme={editing}
              variant={variant}
              onChange={setEditing}
              onCancel={() => setEditing(null)}
              onSaved={(next) => {
                setEditing(null);
                setPicked(next.id);
                void refresh();
              }}
            />
          ) : (
            <>
              <div
                role="radiogroup"
                aria-label={t('themes.design')}
                className="grid grid-cols-2 gap-2 sm:grid-cols-3"
              >
                {themes.map((item) => (
                  <ThemeCard
                    key={item.id}
                    theme={item}
                    variant={variant}
                    name={nameOf(item)}
                    active={item.id === saved.id}
                    onPick={() => {
                      setPicked(item.id);
                      setShuffle(0);
                    }}
                  />
                ))}
              </div>
              <GlassButton
                className="mt-3"
                onClick={() =>
                  setEditing({
                    ...saved,
                    name: nameOf(saved),
                    [variant]: themeColors(saved, variant, shuffle),
                  })
                }
              >
                <Pencil size={13} />
                {t('themes.customize')}
              </GlassButton>
            </>
          )}
        </div>
      </div>
      <footer className="mt-4 flex justify-end gap-2">
        <GlassButton variant="ghost" onClick={close}>
          {t('typo.cancel')}
        </GlassButton>
        <GlassButton
          variant="primary"
          disabled={!result || busy}
          loading={busy}
          onClick={() => void apply()}
        >
          {t('themes.apply')}
        </GlassButton>
      </footer>
    </>
  );
}

function ThemeCard({
  theme,
  variant,
  name,
  active,
  onPick,
}: {
  theme: DesignTheme;
  variant: ThemeVariant;
  name: string;
  active: boolean;
  onPick: () => void;
}) {
  const colors = theme[variant];
  const { headline } = theme.type;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onPick}
      className={`${card} ${cardState(active)}`}
    >
      <span
        aria-hidden="true"
        className="flex h-16 items-center justify-between rounded-[8px] px-2.5"
        style={{ background: colors.background, color: colors.text }}
      >
        <span
          className="text-[24px]"
          style={{
            fontFamily: `"${headline.fontFamily}"`,
            fontWeight: headline.fontWeight,
            fontStyle: headline.fontStyle,
            lineHeight: 1,
          }}
        >
          Aa
        </span>
        <span className="flex gap-1">
          {[colors.accent, colors.accent2, colors.surface].map((color, i) => (
            <span
              key={i}
              className="size-4"
              style={{
                background: color,
                borderRadius: Math.min(8, theme.corners / 3),
                boxShadow: `inset 0 0 0 1px ${colors.muted}55`,
              }}
            />
          ))}
        </span>
      </span>
      <span className="mt-1 block truncate px-1 text-[12px] font-medium text-[var(--calqo-text)]">
        {name}
      </span>
    </button>
  );
}
