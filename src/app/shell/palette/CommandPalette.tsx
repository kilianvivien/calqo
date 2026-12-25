import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { ModalOverlay } from '@/components/glass';
import i18n from '@/lib/i18n';
import { isTauri } from '@/lib/platform/runtime';
import { selectionStore } from '@/lib/state/selectionStore';
import { useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { flattenLayers } from '@/editor/utils/layers';
import {
  createProjectFromStarter,
  fetchBundledStarterIndex,
  listUserStarters,
  loadBundledStarterEnvelope,
} from '@/editor/starters/starterService';
import {
  appCommandDefinitions,
  invokeAppCommandSync,
  type AppCommandId,
  openAppSettings,
} from '@/app/commands/appCommands';
import type { SettingsTab } from '@/app/shell/AppSettingsModal';
import { search, shortcutLabel, type PaletteItem } from './search';

const SETTINGS: [SettingsTab, string][] = [
  ['general', 'common:settings.general'],
  ['brand', 'common:settings.brand.title'],
  ['ai', 'common:settings.ai.title'],
  ['agent', 'common:settings.agentDrawing.title'],
  ['data', 'common:settings.data.title'],
  ...(isTauri ? ([['updates', 'common:updates.title']] as const) : []).map(
    ([id, key]): [SettingsTab, string] => [id, key],
  ),
  ['diagnostics', 'common:settings.diagnostics'],
];

/** The first things listed, in this order. */
const COMMON: string[] = [
  'file.new',
  'file.manage',
  'file.export',
  'ai.design',
  'file.media',
  'app.settings',
] satisfies AppCommandId[];

const mac = /mac|iphone|ipad/i.test(navigator.platform);

/** Templates load once; the list of the user's own is read each time. */
type Template = {
  id: string;
  name: string;
  tags: string;
  open(): Promise<void>;
};
async function loadTemplates(): Promise<Template[]> {
  const [bundled, own] = await Promise.all([
    fetchBundledStarterIndex(),
    listUserStarters().catch(() => []),
  ]);
  return [
    ...own.map((starter) => ({
      id: starter.id,
      name: starter.name,
      tags: '',
      open: async () => {
        await createProjectFromStarter(starter.envelope);
      },
    })),
    ...bundled.map((entry) => ({
      id: entry.id,
      name: entry.name,
      tags: [entry.category, ...entry.tags].filter(Boolean).join(' '),
      open: async () => {
        const envelope = await loadBundledStarterEnvelope(entry);
        if (!envelope) throw new Error('The template could not be loaded.');
        await createProjectFromStarter(envelope);
      },
    })),
  ];
}

/** Find a command, layer, artboard, template or setting by typing (1.3). */
export function CommandPalette() {
  const dialog = useUiStore((s) =>
    s.toolDialog?.kind === 'palette' ? s.toolDialog : null,
  );
  return dialog ? <Inner blocked={dialog.blocked} /> : null;
}

function Inner({ blocked }: { blocked: Record<string, string | undefined> }) {
  const { t, i18n: active } = useTranslation('editor');
  const project = useActiveProject();
  const setToolDialog = useUiStore((s) => s.setToolDialog);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const [templates, setTemplates] = useState<Template[]>([]);
  const list = useRef<HTMLUListElement>(null);
  const close = () => setToolDialog(null);

  useEffect(() => {
    let gone = false;
    void loadTemplates().then((next) => {
      if (!gone) setTemplates(next);
    });
    return () => {
      gone = true;
    };
  }, []);

  const items = useMemo<PaletteItem[]>(() => {
    const other = i18n.getFixedT(
      active.resolvedLanguage?.startsWith('fr') ? 'en' : 'fr',
    );
    const commands = appCommandDefinitions
      .filter(
        ({ id }) =>
          id !== 'view.palette' &&
          (isTauri || (id !== 'app.quit' && id !== 'app.checkUpdates')),
      )
      .map((command): PaletteItem => {
        const reason = blocked[command.id];
        return {
          id: command.id,
          group: 'commands',
          label: t(command.labelKey),
          also: `${other(command.labelKey)} ${command.keywords ?? ''}`,
          detail:
            command.accelerator && shortcutLabel(command.accelerator, mac),
          blocked: reason && t(`palette.reasons.${reason}`),
          run: () => invokeAppCommandSync(command.id),
        };
      });
    const show = (board: string, layer: string | null) => {
      useUiStore.getState().setOverviewMode(false);
      selectionStore.getState().setActiveArtboard(board);
      selectionStore.getState().selectOne(layer);
    };
    return [
      ...commands,
      ...(project?.artboards ?? []).map((board): PaletteItem => ({
        id: board.id,
        group: 'artboards',
        label: board.name,
        detail: `${board.width} × ${board.height}`,
        run: () => show(board.id, null),
      })),
      ...(project?.artboards ?? []).flatMap((board) =>
        flattenLayers(board.layers).map((layer): PaletteItem => ({
          id: layer.id,
          group: 'layers',
          label: layer.name,
          also:
            layer.type === 'text'
              ? Object.values(layer.text).join(' ').slice(0, 500)
              : '',
          detail: board.name,
          run: () => show(board.id, layer.id),
        })),
      ),
      ...templates.map((template): PaletteItem => ({
        id: template.id,
        group: 'templates',
        label: template.name,
        also: template.tags,
        run: () =>
          void template.open().catch((error) => {
            console.error('[Calqo] template could not be opened', error);
            useUiStore.getState().setToast(t('palette.templateFailed'));
          }),
      })),
      ...SETTINGS.map(([tab, key]): PaletteItem => ({
        id: `settings-${tab}`,
        group: 'settings',
        label: t(key),
        also: `${other(key)} ${tab === 'general' ? 'theme thème language langue dark sombre' : ''} settings réglages préférences preferences`,
        run: () => openAppSettings(tab),
      })),
    ];
  }, [active.resolvedLanguage, blocked, project, t, templates]);

  const found = useMemo(() => {
    const matches = search(items, query);
    if (query.trim()) return matches;
    // Before anything is typed, start with what people do most.
    const rank = (item: PaletteItem) => {
      const place = COMMON.indexOf(item.id);
      return place < 0 ? COMMON.length : place;
    };
    return [...matches].sort((a, b) => rank(a) - rank(b));
  }, [items, query]);
  const index = Math.min(at, found.length - 1);
  useEffect(() => {
    list.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [index, found]);

  const run = (item: PaletteItem | undefined) => {
    if (!item || item.blocked) return;
    // Close first: some commands open a dialog of their own.
    close();
    item.run();
  };

  return (
    <ModalOverlay
      open
      onClose={close}
      ariaLabel={t('palette.title')}
      className="flex max-h-[70vh] w-[min(600px,calc(100vw-2rem))] flex-col overflow-hidden"
    >
      <div className="flex items-center gap-2.5 border-b border-[var(--calqo-divider)] px-4 py-3">
        <Search size={16} aria-hidden="true" className="shrink-0 opacity-60" />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={
            found[index] ? `palette-item-${index}` : undefined
          }
          aria-label={t('palette.title')}
          placeholder={t('palette.placeholder')}
          className="w-full bg-transparent text-[14px] text-[var(--calqo-text)] !outline-none"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setAt(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (step && found.length) {
              event.preventDefault();
              setAt((index + step + found.length) % found.length);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              run(found[index]);
            }
          }}
        />
      </div>
      <ul
        ref={list}
        id="palette-list"
        role="listbox"
        aria-label={t('palette.results')}
        className="calqo-scroll min-h-0 flex-1 overflow-y-auto p-1.5"
      >
        {found.map((item, i) => (
          <li
            key={`${item.group}-${item.id}`}
            id={`palette-item-${i}`}
            role="option"
            aria-selected={i === index}
            aria-disabled={!!item.blocked}
            onMouseMove={() => i !== index && setAt(i)}
            onClick={() => run(item)}
            className={`flex cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2 text-[13px] ${
              i === index ? 'bg-[var(--calqo-hover)]' : ''
            } ${item.blocked ? 'text-[var(--calqo-text-3)]' : 'text-[var(--calqo-text)]'}`}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate">{item.label}</span>
              {item.blocked && (
                <span className="block text-[11px]">{item.blocked}</span>
              )}
            </span>
            {item.detail && (
              <span className="max-w-[40%] shrink-0 truncate text-[11.5px] text-[var(--calqo-text-3)]">
                {item.detail}
              </span>
            )}
            {item.group !== 'commands' && (
              <span className="shrink-0 rounded-full bg-[var(--calqo-track)] px-2 py-0.5 text-[11px] text-[var(--calqo-text-2)]">
                {t(`palette.groups.${item.group}`)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {found.length === 0 && (
        <p
          role="status"
          className="px-4 pb-6 pt-3 text-center text-[13px] text-[var(--calqo-text-3)]"
        >
          {t('palette.none')}
        </p>
      )}
    </ModalOverlay>
  );
}
