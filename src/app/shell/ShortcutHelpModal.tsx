import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalHeader, ModalOverlay } from '@/components/glass';

export function ShortcutHelpModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation('common');
  const groups = useMemo(
    () => [
      {
        title: t('shortcuts.file'),
        items: [
          ['⌘K', t('shortcuts.palette')],
          ['⌘S', t('shortcuts.save')],
          ['⌘Z', t('shortcuts.undo')],
          ['⇧⌘Z / ⌘Y', t('shortcuts.redo')],
          ['⌘D', t('shortcuts.duplicate')],
        ],
      },
      {
        title: t('shortcuts.tools'),
        items: [
          ['V', t('shortcuts.selectTool')],
          ['M', t('shortcuts.marqueeTool')],
          ['H', t('shortcuts.panTool')],
          ['T', t('shortcuts.textTool')],
          ['⇧L', t('shortcuts.listTool')],
          ['R / E / L', t('shortcuts.shapeTools')],
          ['I', t('shortcuts.imageTool')],
        ],
      },
      {
        title: t('shortcuts.navigation'),
        items: [
          ['Space', t('shortcuts.holdHand')],
          [t('shortcuts.twoFingers'), t('shortcuts.scrollPan')],
          [t('shortcuts.pinchOrWheel'), t('shortcuts.zoomAtPointer')],
          [t('shortcuts.doubleClick'), t('shortcuts.zoomToggle')],
          ['⌘+ / ⌘−', t('shortcuts.zoomStep')],
          ['⌘0', t('shortcuts.zoomFit')],
        ],
      },
      {
        title: t('shortcuts.layers'),
        items: [
          ['⌘A', t('shortcuts.selectAll')],
          ['⌘G', t('shortcuts.group')],
          ['⇧⌘G', t('shortcuts.ungroup')],
          ['[ / ]', t('shortcuts.order')],
          ['Delete', t('shortcuts.delete')],
          ['← ↑ → ↓', t('shortcuts.nudge')],
          ['⇧ + ←↑→↓', t('shortcuts.nudgeLarge')],
        ],
      },
    ],
    [t],
  );

  return (
    <ModalOverlay
      open={open}
      onClose={onClose}
      labelledBy="shortcut-help-title"
      className="w-[min(560px,100%)] p-5"
    >
      <ModalHeader
        id="shortcut-help-title"
        title={t('shortcuts.title')}
        subtitle={t('shortcuts.subtitle')}
        onClose={onClose}
      />

      <div className="grid gap-3 sm:grid-cols-2">
        {groups.map((group) => (
          <section
            key={group.title}
            className="glass-thin rounded-[var(--calqo-radius-md)] p-3"
          >
            <h3 className="mb-2 text-[12px] font-semibold text-[var(--calqo-text-2)]">
              {group.title}
            </h3>
            <dl className="space-y-2">
              {group.items.map(([shortcut, label]) => (
                <div
                  key={shortcut}
                  className="flex items-center justify-between gap-3"
                >
                  <dt className="text-[11.5px] text-[var(--calqo-text-3)]">
                    {label}
                  </dt>
                  <dd>
                    <kbd className="mono whitespace-nowrap rounded-[6px] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--calqo-text-2)]">
                      {shortcut}
                    </kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </ModalOverlay>
  );
}
