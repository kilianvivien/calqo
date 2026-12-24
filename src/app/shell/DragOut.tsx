import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImageDown, LoaderCircle } from 'lucide-react';
import { GlassIconButton } from '@/components/glass';
import { desktop } from '@/lib/adapters';
import {
  fillDragData,
  renderDragPng,
  stageNativeDrag,
} from '@/editor/export/dragOut';
import { useActiveArtboard, useActiveProject } from '@/lib/state/selectors';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';

interface Ready {
  key: object;
  file: File;
  url: string;
  path?: string;
}

/** Drag the selection, or the whole board, to Finder, Mail or another app as a
 * PNG. A drag must have its file from the first moment, so the PNG is rendered
 * when the pointer arrives. A click saves nothing and explains the gesture. */
export function DragOut() {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  const board = useActiveArtboard();
  const selected = useSelectionStore((s) => s.selectedLayerIds);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<Ready | null>(null);
  const running = useRef<object | null>(null);

  const url = ready?.url;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  // Any edit, selection or board change makes the prepared file stale.
  useEffect(() => {
    running.current = null;
    setReady(null);
    setBusy(false);
  }, [project, board, selected]);

  if (!project || !board) return null;

  const prepare = async () => {
    if (ready || running.current) return;
    const job = (running.current = {});
    setBusy(true);
    try {
      const file = await renderDragPng(project, board, selected);
      const path = desktop.isMac ? await stageNativeDrag(file) : undefined;
      if (running.current !== job) return;
      setReady({ key: job, file, url: URL.createObjectURL(file), path });
    } catch (error) {
      console.error('[Calqo] could not prepare the PNG to drag', error);
    } finally {
      if (running.current === job) {
        running.current = null;
        setBusy(false);
      }
    }
  };

  return (
    <span
      draggable={!desktop.isMac && !!ready}
      onPointerEnter={() => void prepare()}
      onFocus={() => void prepare()}
      onDragStart={(event) => {
        if (ready) fillDragData(event.dataTransfer, ready.file, ready.url);
        else event.preventDefault();
      }}
      onMouseMove={(event) => {
        // AppKit owns the drag on the Mac: the web view cannot offer a file.
        if (!desktop.isMac || event.buttons !== 1 || !ready?.path) return;
        const { path } = ready;
        setReady(null);
        void desktop
          .dragFile(path, event.clientX, event.clientY)
          .catch((error) => console.error('[Calqo] drag failed', error));
      }}
    >
      <GlassIconButton
        label={t(selected.length ? 'dragOut.selection' : 'dragOut.board')}
        size={22}
        tooltipPlacement="top"
        className="cursor-grab"
        onClick={() => useUiStore.getState().setToast(t('dragOut.hint'))}
      >
        {busy ? (
          <LoaderCircle size={13} className="animate-spin" />
        ) : (
          <ImageDown size={13} />
        )}
      </GlassIconButton>
    </span>
  );
}
