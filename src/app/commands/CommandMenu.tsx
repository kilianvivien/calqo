import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Menu } from 'lucide-react';
import {
  appCommandDefinitions,
  getAppCommandState,
  invokeAppCommandSync,
  type AppCommandId,
} from './appCommands';

export function CommandMenu({
  sections,
  onClose,
  children,
  navigation,
  trigger,
}: {
  sections: AppCommandId[][];
  onClose: () => void;
  children?: ReactNode;
  navigation?: ReactNode;
  trigger?: { current: HTMLButtonElement | null };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  const pageKey = sections[0]?.[0];
  useEffect(() => {
    const el = ref.current!;
    el.querySelector<HTMLButtonElement>('[role=menuitem]:enabled')?.focus({
      preventScroll: true,
    });
  }, [pageKey]);
  useEffect(() => {
    const outside = (e: Event) => {
      if (
        !trigger?.current?.contains(e.target as Node) &&
        !ref.current?.contains(e.target as Node)
      )
        onClose();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [onClose, trigger]);
  return (
    <div
      ref={ref}
      className="pop-in glass glass-strong flex max-h-[inherit] overflow-hidden rounded-xl border border-[var(--calqo-divider)] text-[var(--calqo-text)] shadow-xl"
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          trigger?.current?.focus();
          return;
        }
        const items = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'),
        );
        const i = items.indexOf(e.target as HTMLButtonElement);
        const next = (
          {
            ArrowDown: i + 1,
            ArrowUp: i - 1,
            Home: 0,
            End: items.length - 1,
          } as Record<string, number>
        )[e.key];
        if (next !== undefined) {
          e.preventDefault();
          items[(next + items.length) % items.length]?.focus();
        }
      }}
    >
      {children}
      <div
        role="menu"
        key={pageKey}
        className="calqo-scroll min-w-0 flex-1 overflow-y-auto overscroll-contain p-1"
      >
        {navigation}
        {sections.map((section, i) => (
          <div
            key={i}
            className={
              i ? 'mt-1 border-t border-[var(--calqo-divider)] pt-1' : ''
            }
          >
            {section.map((id) => {
              const command = appCommandDefinitions.find((c) => c.id === id)!;
              return (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  aria-label={t(command.labelKey)}
                  disabled={!getAppCommandState(id).enabled}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] enabled:hover:bg-[var(--calqo-hover)] focus-visible:bg-[var(--calqo-hover)] disabled:opacity-40 ${id === 'edit.delete' ? 'text-red-500' : ''}`}
                  onClick={() => {
                    // A dialog gives focus back to what had it: the menu's own
                    // button, as this item is about to go.
                    trigger?.current?.focus();
                    onClose();
                    invokeAppCommandSync(id);
                  }}
                >
                  {t(command.labelKey)}
                  {command.accelerator && (
                    <kbd
                      aria-hidden="true"
                      className="text-[10px] text-[var(--calqo-text-3)]"
                    >
                      {command.accelerator
                        .replace(
                          'CmdOrCtrl+',
                          navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+',
                        )
                        .replace('Alt+', '⌥')
                        .replace('Shift+', '⇧')}
                    </kbd>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

const groups = [
  'file',
  'edit',
  'insert',
  'object',
  'view',
  'ai',
  'window',
  'help',
  'app',
] as const;
export function BrowserMenu() {
  const { t } = useTranslation('common');
  const [group, setGroup] = useState<(typeof groups)[number] | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const ids = appCommandDefinitions
    .map((c) => c.id)
    .filter(
      (id) =>
        id.startsWith(group + '.') &&
        !['app.quit', 'app.checkUpdates', 'ai.toggleAgentDrawing'].includes(id),
    );
  return (
    <div className="relative shrink-0">
      <button
        ref={trigger}
        type="button"
        className="rounded-md p-1 hover:bg-[var(--calqo-hover)]"
        aria-label={t('menu.open')}
        aria-expanded={!!group}
        onPointerDown={(e) => {
          if (group) e.preventDefault();
        }}
        onClick={() => setGroup(group ? null : 'file')}
      >
        <Menu size={17} />
      </button>
      {group && (
        <div className="absolute left-0 top-full z-[100] mt-2 max-h-[calc(100dvh-56px)] w-[min(390px,90vw)]">
          <CommandMenu
            trigger={trigger}
            sections={[ids]}
            onClose={() => setGroup(null)}
          >
            <div className="calqo-scroll flex flex-col overflow-y-auto border-r border-[var(--calqo-divider)] p-1">
              {groups.map((key) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={key === group}
                  onClick={() => setGroup(key)}
                  className="rounded-md px-3 py-1.5 text-left text-xs hover:bg-[var(--calqo-hover)] aria-pressed:bg-[var(--calqo-accent-soft)]"
                >
                  {t('menu.groups.' + (key === 'app' ? 'calqo' : key))}
                </button>
              ))}
            </div>
          </CommandMenu>
        </div>
      )}
    </div>
  );
}
