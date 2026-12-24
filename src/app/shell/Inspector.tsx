import { useUiStore } from '@/lib/state/uiStore';
import { Suspense, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Clapperboard,
  Library,
  SlidersHorizontal,
  Layers,
  Palette,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { PropertiesPane } from './inspector/PropertiesPane';
import { LayersPane } from './inspector/LayersPane';
import { StylePane } from './inspector/StylePane';
import { LibraryPane } from './LibraryPane';
import { AgentPane, AnimationInspector } from './lazyPanes';
import { LoadingNote } from './ProgressNotice';
import { appSettings } from '@/lib/adapters';

type PaneId =
  'agent' | 'properties' | 'layers' | 'style' | 'library' | 'animate';

/** The single right-hand inspector (GeoCarto §4.4): a tabbed panel with a
 * persistent header. In Animate mode the Properties/Style tabs are replaced by
 * an Animation tab (§6.1); Layers stays available in both modes. */
export function Inspector() {
  const { t } = useTranslation('editor');
  const prefix = useId();
  const activeProjectId = useWorkspaceStore((s) => s.activeProjectId);
  const animate = useWorkspaceStore(
    (s) =>
      (activeProjectId
        ? (s.modeByProject[activeProjectId] ?? 'design')
        : 'design') === 'animate',
  );
  const [wide, setWide] = useState(false);
  const [visited, visit] = useState(false);
  const [attention, notify] = useState(false);
  useEffect(() => {
    let open = true;
    void appSettings.get<boolean>('agentWide').then((v) => {
      if (open) setWide(!!v);
    });
    return () => {
      open = false;
    };
  }, []);
  const [pane, setPane] = useState<PaneId>('properties');

  const brushing = useUiStore((s) => s.activeTool === 'brush');
  useEffect(() => {
    if (brushing && !animate) setPane('properties');
  }, [brushing, animate]);

  // Keep the active tab valid when switching modes: Design defaults to
  // Properties, Animate defaults to the Animation tab.
  useEffect(() => {
    setPane((current) => {
      if (current === 'agent') return current;
      if (animate) return current === 'layers' ? current : 'animate';
      return current === 'layers' || current === 'library'
        ? current
        : 'properties';
    });
  }, [animate]);

  useEffect(() => {
    const inspect = () => setPane(animate ? 'layers' : 'properties');
    window.addEventListener('calqo:inspect-layer', inspect);
    return () => window.removeEventListener('calqo:inspect-layer', inspect);
  }, [animate]);

  const tabs: { id: PaneId; icon: LucideIcon; label: string }[] = animate
    ? [
        {
          id: 'animate',
          icon: Clapperboard,
          label: t('animate.inspector.title'),
        },
        { id: 'layers', icon: Layers, label: t('panels.layers') },
      ]
    : [
        {
          id: 'properties',
          icon: SlidersHorizontal,
          label: t('panels.properties'),
        },
        { id: 'layers', icon: Layers, label: t('panels.layers') },
        { id: 'style', icon: Palette, label: t('panels.style') },
        { id: 'library', icon: Library, label: t('panels.library') },
      ];

  tabs.push({ id: 'agent', icon: Sparkles, label: t('chat.tab') });
  return (
    <aside
      className={cn(
        'glass panel-anim m-1.5 flex flex-col overflow-hidden',
        pane === 'agent' && wide ? 'w-[min(460px,40vw)]' : 'w-[340px]',
      )}
    >
      <div
        role="tablist"
        aria-label={t('panels.inspector')}
        className={cn(
          'grid shrink-0 gap-1 border-b border-[var(--calqo-divider)] p-1.5',
          animate ? 'grid-cols-3' : 'grid-cols-5',
        )}
      >
        {tabs.map(({ id, icon: Icon, label }, index) => {
          const active = id === pane;
          return (
            <button
              key={id}
              role="tab"
              type="button"
              id={`${prefix}-${id}`}
              aria-controls={active ? `${prefix}-panel` : undefined}
              tabIndex={active ? 0 : -1}
              onKeyDown={(event) => {
                const next = {
                  ArrowRight: (index + 1) % tabs.length,
                  ArrowLeft: (index + tabs.length - 1) % tabs.length,
                  Home: 0,
                  End: tabs.length - 1,
                }[event.key];
                if (next === undefined) return;
                event.preventDefault();
                const target =
                  event.currentTarget.parentElement?.querySelectorAll('button')[
                    next
                  ];
                target?.focus();
                target?.click();
              }}
              aria-selected={active}
              onClick={() => {
                if (id === 'agent') visit(true);
                setPane(id);
              }}
              className={cn(
                'relative flex h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-[var(--calqo-radius-sm)] focus-visible:ring-2 focus-visible:ring-[var(--calqo-accent)]',
                'transition-colors duration-[var(--calqo-t-fast)]',
                active
                  ? 'bg-[var(--calqo-accent-soft)] text-[var(--calqo-accent)]'
                  : 'text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)] hover:text-[var(--calqo-text)]',
              )}
            >
              <Icon
                aria-hidden="true"
                size={17}
                strokeWidth={active ? 2.1 : 1.75}
              />
              <span className="max-w-full truncate text-[10.5px] leading-tight">
                {label}
              </span>
              {id === 'agent' && attention && (
                <span className="absolute right-2 top-2 size-1.5 rounded-full bg-orange-500" />
              )}
            </button>
          );
        })}
      </div>

      {visited && activeProjectId && (
        <div
          role="tabpanel"
          id={pane === 'agent' ? `${prefix}-panel` : undefined}
          aria-labelledby={`${prefix}-agent`}
          className={pane === 'agent' ? 'min-h-0 flex-1' : 'hidden'}
        >
          <Suspense fallback={<LoadingNote />}>
            <AgentPane
              key={activeProjectId}
              projectId={activeProjectId}
              visible={pane === 'agent'}
              wide={wide}
              toggle={() => {
                setWide(!wide);
                void appSettings.set('agentWide', !wide);
              }}
              attention={notify}
            />
          </Suspense>
        </div>
      )}
      <div
        role="tabpanel"
        id={pane !== 'agent' ? `${prefix}-panel` : undefined}
        aria-labelledby={`${prefix}-${pane}`}
        className={
          pane === 'agent'
            ? 'hidden'
            : 'inspector-body min-h-0 min-w-0 flex-1 overflow-y-auto calqo-scroll p-3'
        }
      >
        <div key={pane} className="reveal">
          {pane === 'properties' && (
            <PropertiesPane onOpenArtboardSettings={() => setPane('style')} />
          )}
          {pane === 'layers' && <LayersPane />}
          {pane === 'style' && <StylePane />}
          {pane === 'library' && <LibraryPane />}
          {pane === 'animate' && (
            <Suspense fallback={<LoadingNote />}>
              <AnimationInspector />
            </Suspense>
          )}
        </div>
      </div>
    </aside>
  );
}
