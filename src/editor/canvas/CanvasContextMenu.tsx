import { CommandMenu } from '@/app/commands/CommandMenu';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  getAppCommandState,
  type AppCommandId,
} from '@/app/commands/appCommands';

export function CanvasContextMenu({
  x,
  y,
  hasSelection,
  height,
  onClose,
}: {
  x: number;
  y: number;
  hasSelection: boolean;
  height: number;
  onClose: () => void;
}) {
  const [more, setMore] = useState(false);
  const { t } = useTranslation('common');
  const sections: AppCommandId[][] = hasSelection
    ? [
        [
          'edit.cut',
          'edit.copy',
          'edit.paste',
          'edit.duplicate',
          'edit.delete',
        ],
        [
          'object.group',
          'object.ungroup',
          'object.lock',
          'object.unlock',
          'object.hide',
          'object.show',
        ],
        ['object.front', 'object.forward', 'object.backward', 'object.back'],
        [
          'object.alignLeft',
          'object.alignCenterH',
          'object.alignRight',
          'object.alignTop',
          'object.alignMiddle',
          'object.alignBottom',
          'object.distributeH',
          'object.distributeV',
        ],
        [
          'edit.selectAll',
          'edit.undo',
          'edit.redo',
          'view.review',
          'file.export',
        ],
      ]
    : [
        ['edit.paste', 'insert.imageFromClipboard', 'edit.selectAll'],
        [
          'insert.text',
          'insert.image',
          'insert.svg',
          'insert.qr',
          'insert.chart',
          'insert.brush',
          'insert.pen',
          'insert.rect',
          'insert.ellipse',
        ],
        [
          'edit.undo',
          'edit.redo',
          'view.review',
          'view.overview',
          'view.fit',
          'view.zoomIn',
          'view.zoomOut',
          'view.toggleSnap',
          'file.export',
        ],
      ];
  const split = hasSelection ? 3 : 1;
  const page = (more ? sections.slice(split) : sections.slice(0, split))
    .map((section) =>
      section.filter(
        (id) => !id.startsWith('object.') || getAppCommandState(id).enabled,
      ),
    )
    .filter((section) => section.length);
  const Direction = more ? ChevronLeft : ChevronRight;
  return (
    <div
      data-canvas-menu
      className="absolute z-50 w-[min(254px,100%)] [&_[role=menuitem]]:py-1"
      style={{
        left: `clamp(0px, ${x}px, 100% - 254px)`,
        // Open toward the larger half, keeping one edge at the click.
        ...(y > height / 2 ? { bottom: `calc(100% - ${y}px)` } : { top: y }),
        maxHeight: `min(380px, max(${y}px, 100% - ${y}px))`,
      }}
    >
      <CommandMenu
        sections={page}
        onClose={onClose}
        navigation={
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center justify-between rounded-md px-2 py-1 text-[12.5px] hover:bg-[var(--calqo-hover)] focus-visible:bg-[var(--calqo-hover)]"
            onClick={() => setMore(!more)}
          >
            {t(more ? 'menu.back' : 'menu.more')}
            <Direction size={14} />
          </button>
        }
      />
    </div>
  );
}
