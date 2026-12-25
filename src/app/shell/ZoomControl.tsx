import { useTranslation } from 'react-i18next';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { GlassIconButton } from '@/components/glass';
import { ZOOM_STEP } from '@/editor/canvas/viewport';
import { useUiStore } from '@/lib/state/uiStore';

/** Zoom in the status bar, so that nothing covers the artwork. */
export function ZoomControl() {
  const { t } = useTranslation('editor');
  const zoom = useUiStore((s) => s.zoom);
  const setZoom = useUiStore((s) => s.setZoom);
  const requestFit = useUiStore((s) => s.requestFit);

  return (
    <div
      role="group"
      aria-label={t('status.zoom')}
      className="flex items-center gap-0.5"
    >
      <GlassIconButton
        label={t('status.zoomOut')}
        size={22}
        tooltipPlacement="top"
        onClick={() => setZoom(zoom / ZOOM_STEP)}
      >
        <Minus size={13} />
      </GlassIconButton>
      <button
        type="button"
        title={t('status.zoomActual')}
        aria-label={t('status.zoomActual')}
        onClick={() => setZoom(1)}
        className="h-[22px] w-11 rounded-md text-center tabular-nums text-[var(--calqo-text-2)] hover:bg-[var(--calqo-hover)]"
      >
        {Math.round(zoom * 100)}%
      </button>
      <GlassIconButton
        label={t('status.zoomIn')}
        size={22}
        tooltipPlacement="top"
        onClick={() => setZoom(zoom * ZOOM_STEP)}
      >
        <Plus size={13} />
      </GlassIconButton>
      <GlassIconButton
        label={t('status.fitToScreen')}
        size={22}
        tooltipPlacement="top"
        onClick={requestFit}
      >
        <Maximize2 size={12} />
      </GlassIconButton>
    </div>
  );
}
