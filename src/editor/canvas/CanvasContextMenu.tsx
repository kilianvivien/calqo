import { CommandMenu } from '@/app/commands/CommandMenu';
import type { AppCommandId } from '@/app/commands/appCommands';

export function CanvasContextMenu({
  x,
  y,
  hasSelection,
  onClose,
}: {
  x: number;
  y: number;
  hasSelection: boolean;
  onClose: () => void;
}) {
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
  return (
    <div
      className="absolute z-50 w-[min(254px,100%)]"
      style={{
        left: `clamp(0px, ${x}px, 100% - 260px)`,
        top: `clamp(0px, ${y}px, 100% - 530px)`,
        maxHeight: 'min(524px, 100%)',
      }}
    >
      <CommandMenu sections={sections} onClose={onClose} />
    </div>
  );
}
