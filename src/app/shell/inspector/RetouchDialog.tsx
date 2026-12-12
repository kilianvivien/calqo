import {
  Brush,
  Contrast,
  Crosshair,
  Download,
  LoaderCircle,
  MousePointerClick,
  Redo2,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton, ModalOverlay } from '@/components/glass';
import { useProjectStore } from '@/lib/state/projectStore';
import { useHistoryStore } from '@/lib/state/historyStore';
import { findLayer } from '@/editor/utils/layers';
import { assetStorage } from '@/lib/adapters';
import type { ImageLayer, RetouchStroke } from '@/lib/schema';
import {
  RETOUCH_LIMITS as limits,
  assertRasterBudget,
} from '@/lib/schema/budgets';
import { readImageEditState } from '@/editor/images/raster';
import { paintRetouch } from '@/editor/images/raster/ops/retouch';
import {
  imageResizeBlocker,
  retouchImage,
  undoProject,
  redoProject,
  resetImageEdits,
  type RetouchAction,
} from '@/editor/commands/projectCommands';
import {
  apiErase,
  FILL_ENGINES,
  localErase,
} from '@/editor/ai/imaging/retouchEngines';
import { useImagingStore } from '@/editor/ai/imaging/imagingStore';
import { useAiSettingsStore } from '@/editor/ai/aiSettings';
import { findManifest } from '@/editor/ai/imaging/bundledManifests';
import type { UpscaleFactor } from '@/editor/ai/imaging/imageSize';
import type { Margins } from '@/editor/images/raster/imageGeometry';
import { LicenseDialog } from '../ImageModelsPane';
import { isEditableKeyboardTarget } from '@/app/keyboardGuards';
import { ExpandPanel, UpscalePanel } from './ImageSizePanel';
import {
  ApiNote,
  SliderRow,
  Steps,
  ToolRail,
  type RetouchTool,
} from './RetouchParts';

type Point = [number, number];
const EDGES = ['left', 'top', 'right', 'bottom'] as const;
const noMargins: Margins = { left: 0, top: 0, right: 0, bottom: 0 };
const manifest = findManifest('migan')!;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

export default function RetouchDialog({
  projectId,
  layer,
  onClose,
}: {
  projectId: string;
  layer: ImageLayer;
  onClose: () => void;
}) {
  const { t } = useTranslation('editor');
  const history = useHistoryStore((s) => s.histories[projectId]);
  function changesPhoto(direction: 'past' | 'future') {
    const snapshot = history?.[direction].at(-1);
    return snapshot?.artboards.some((board) => {
      const other = findLayer(board.layers, layer.id);
      return (
        other?.type === 'image' &&
        other.assetId !== layer.assetId &&
        (other.rasterEdits?.length ||
          layer.rasterEdits?.length ||
          other.backgroundRemoval ||
          layer.backgroundRemoval)
      );
    });
  }
  const [tool, setTool] = useState<RetouchTool>('heal');
  const [margins, setMargins] = useState(noMargins);
  const [expandText, setExpandText] = useState('');
  const [factor, setFactor] = useState<UpscaleFactor>(2);
  const [upscaler, setUpscaler] = useState<string>();
  const [diameter, setDiameter] = useState(32);
  const [opacity, setOpacity] = useState(100);
  const [aligned, setAligned] = useState(true);
  const [origin, setOrigin] = useState<Point>();
  const [offset, setOffset] = useState<Point>();
  const [strokes, setStrokes] = useState<RetouchStroke[]>([]);
  const [prompt, setPrompt] = useState('');
  const [fillChoice, setFillChoice] = useState<string>();
  const [choice, setChoice] = useState<string>();
  const [license, setLicense] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState<{
    id: string;
    photo: HTMLCanvasElement;
    width: number;
    height: number;
  }>();
  // Shows the brush on the photo while its size changes.
  const [sizingBrush, setSizingBrush] = useState(false);
  // Delayed, so that quick local edits do not flash a progress bar.
  const [slow, setSlow] = useState(false);
  const [ping, setPing] = useState<{ at: Point; size: number; id: number }>();
  const [original, setOriginal] = useState<string>();
  const [comparing, setComparing] = useState(false);
  const edge = useRef<{ from: number; at: number; scale: number } | null>(null);
  const project = useProjectStore((s) => s.projects[projectId]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<RetouchStroke | null>(null);
  const controller = useRef<AbortController | null>(null);
  const store = useImagingStore();
  const providers = useAiSettingsStore((s) => s.settings.providers);
  const fill =
    FILL_ENGINES.find(
      (e) => e.id === (fillChoice ?? store.apiEngines.generativeFill),
    ) ??
    FILL_ENGINES.find((e) =>
      providers[e.capabilities.provider!].apiKey.trim(),
    ) ??
    FILL_ENGINES[0];
  const pack = store.packs[manifest.id],
    installed = pack?.status === 'installed';
  const erase =
    choice ??
    (installed ? localErase.id : (store.apiEngines.inpaint ?? localErase.id));
  const engine =
    tool === 'generativeFill'
      ? fill
      : erase === apiErase.id
        ? apiErase
        : localErase;
  const gemini = engine.capabilities.provider === 'gemini';
  const keyReady = !!providers[gemini ? 'gemini' : 'openai'].apiKey.trim();
  const sizing = tool === 'expand' || tool === 'upscale';
  const ai = tool === 'generativeFill' || tool === 'inpaint';
  const busy = progress !== null,
    ready = preview?.id === layer.assetId;
  const photoSize =
    ready && preview
      ? { width: preview.width, height: preview.height }
      : undefined;
  // Show the new margins around the photo while expanding.
  const ratio = preview ? preview.photo.width / preview.width : 1;
  const frame = tool === 'expand' ? margins : noMargins;
  const view = {
    left: Math.round(frame.left * ratio),
    top: Math.round(frame.top * ratio),
    width:
      (preview?.photo.width ?? 1) +
      Math.round(frame.left * ratio) +
      Math.round(frame.right * ratio),
    height:
      (preview?.photo.height ?? 1) +
      Math.round(frame.top * ratio) +
      Math.round(frame.bottom * ratio),
  };
  useEffect(() => {
    void useImagingStore.getState().load();
    return () => controller.current?.abort();
  }, []);
  useEffect(() => {
    let stale = false;
    async function load() {
      const blob = await assetStorage.getAssetBlob(layer.assetId);
      if (!blob) throw Error('Missing image');
      const image = await createImageBitmap(blob);
      try {
        if (stale) return;
        const { width, height } = image;
        assertRasterBudget(width, height, 1);
        const scale = Math.min(1, limits.preview / Math.max(width, height));
        const photo = document.createElement('canvas');
        photo.width = Math.max(1, Math.round(width * scale));
        photo.height = Math.max(1, Math.round(height * scale));
        photo
          .getContext('2d')!
          .drawImage(image, 0, 0, photo.width, photo.height);
        setPreview({ photo, width, height, id: layer.assetId });
      } finally {
        image.close();
      }
    }
    void load().catch(() => {
      if (!stale) setError(true);
    });
    return () => {
      stale = true;
      stroke.current = null;
    };
  }, [layer.assetId]);

  useEffect(() => {
    setSlow(false);
    if (!busy) return;
    const timer = window.setTimeout(() => setSlow(true), 300);
    return () => window.clearTimeout(timer);
  }, [busy]);
  const edited = !!layer.rasterEdits?.length || !!layer.backgroundRemoval;
  const sourceId = readImageEditState(layer).sourceAssetId;
  useEffect(() => {
    if (!edited) return;
    let url: string | undefined;
    let stale = false;
    void assetStorage
      .getAssetBlob(sourceId)
      .then((blob) => {
        if (!blob || stale) return;
        url = URL.createObjectURL(blob);
        setOriginal(url);
      })
      .catch(() => undefined);
    return () => {
      stale = true;
      setOriginal(undefined);
      setComparing(false);
      if (url) URL.revokeObjectURL(url);
    };
  }, [edited, sourceId]);

  function draw(pointer?: Point) {
    const element = canvas.current;
    if (!element || !preview) return;
    const { photo, width, height } = preview;
    const ctx = element.getContext('2d')!;
    ctx.clearRect(0, 0, element.width, element.height);
    if (sizing) {
      ctx.fillStyle = 'rgba(236,65,112,.18)';
      ctx.fillRect(0, 0, element.width, element.height);
      ctx.clearRect(view.left, view.top, photo.width, photo.height);
      ctx.drawImage(photo, view.left, view.top);
      return;
    }
    ctx.drawImage(photo, 0, 0);
    ctx.save();
    ctx.scale(photo.width / width, photo.height / height);
    ctx.strokeStyle = 'rgba(236,65,112,.55)';
    paintRetouch(
      ctx,
      stroke.current ? [...strokes, stroke.current] : strokes,
      width,
      height,
    );
    function circle([x, y]: Point, color: string) {
      ctx.beginPath();
      ctx.arc(x * width, y * height, diameter / 2, 0, Math.PI * 2);
      ctx.strokeStyle = '#222';
      ctx.lineWidth = (3 * width) / photo.width;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = (1.5 * width) / photo.width;
      ctx.stroke();
    }
    if (tool === 'clone' && origin)
      circle(
        pointer && offset
          ? [pointer[0] + offset[0], pointer[1] + offset[1]]
          : origin,
        '#4efce3',
      );
    if (pointer) circle(pointer, 'white');
    ctx.restore();
  }
  useEffect(() => {
    draw(sizingBrush && !sizing ? [0.5, 0.5] : undefined);
  });
  async function run(action: RetouchAction) {
    if (controller.current || !ready) return;
    const abort = new AbortController();
    controller.current = abort;
    setProgress(0);
    setError(false);
    try {
      await retouchImage(projectId, layer.id, action, {
        signal: abort.signal,
        onProgress: setProgress,
      });
      setStrokes([]);
      setMargins(noMargins);
      if (action.kind === 'heal' || action.kind === 'clone') {
        const { coordinates, diameter: size } = action.params;
        setPing({
          at: [coordinates.at(-2)!, coordinates.at(-1)!],
          size,
          id: Date.now(),
        });
      }
    } catch {
      if (!abort.signal.aborted) setError(true);
    } finally {
      controller.current = null;
      setProgress(null);
    }
  }
  function point(e: PointerEvent<HTMLCanvasElement>): Point {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      clamp((e.clientX - r.left) / r.width),
      clamp((e.clientY - r.top) / r.height),
    ];
  }
  function start(e: PointerEvent<HTMLCanvasElement>) {
    if (
      sizing ||
      !ready ||
      busy ||
      !e.isPrimary ||
      e.button !== 0 ||
      strokes.length >= limits.strokes
    )
      return;
    const p = point(e);
    if (tool === 'clone') {
      if (!origin || e.altKey) {
        setOrigin(p);
        setOffset(undefined);
        return;
      }
      if (!aligned || !offset) setOffset([origin[0] - p[0], origin[1] - p[1]]);
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    stroke.current = { diameter, coordinates: p };
    draw(p);
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (!e.isPrimary || busy || sizing) return;
    const p = point(e),
      coords = stroke.current?.coordinates;
    if (
      coords &&
      (coords.at(-2) !== p[0] || coords.at(-1) !== p[1]) &&
      coords.length < limits.coordinates &&
      e.currentTarget.hasPointerCapture(e.pointerId)
    )
      coords.push(...p);
    draw(p);
  }
  function finish(e: PointerEvent<HTMLCanvasElement>) {
    const params = stroke.current;
    if (!params || !e.isPrimary) return;
    stroke.current = null;
    if (ai) setStrokes([...strokes, params]);
    else if (tool === 'clone' && offset) {
      void run({
        kind: 'clone',
        params: {
          ...params,
          dx: offset[0],
          dy: offset[1],
          opacity: opacity / 100,
        },
      });
      if (!aligned) setOffset(undefined);
    } else if (tool === 'heal') void run({ kind: 'heal', params });
  }
  const close = () => {
    controller.current?.abort();
    onClose();
  };
  const openSettings = () => {
    close();
    window.dispatchEvent(new CustomEvent('calqo:open-ai-settings'));
  };
  function chooseTool(next: RetouchTool) {
    setTool(next);
    setError(false);
    if (next !== 'inpaint' && next !== 'generativeFill') setStrokes([]);
  }
  const canUndo = !busy && (!!strokes.length || !!changesPhoto('past'));
  const canRedo = !busy && !strokes.length && !!changesPhoto('future');
  const undo = () =>
    strokes.length ? setStrokes(strokes.slice(0, -1)) : undoProject(projectId);

  // The modal guard keeps the editor's shortcuts out of this dialog.
  const onKey = useRef<(event: KeyboardEvent) => void>(undefined);
  useEffect(() => {
    onKey.current = (event) => {
      if (license || stroke.current || isEditableKeyboardTarget(event.target))
        return;
      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey) {
        if (key !== 'z' && key !== 'y') return;
        event.preventDefault();
        if (key === 'y' || event.shiftKey) {
          if (canRedo) redoProject(projectId);
        } else if (canUndo) undo();
      } else if ((key === '[' || key === ']') && !sizing && !busy) {
        const step = Math.max(1, Math.round(diameter * 0.15));
        setDiameter(
          Math.max(
            1,
            Math.min(limits.diameter, diameter + (key === '[' ? -step : step)),
          ),
        );
      }
    };
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey.current?.(event);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  const canExpand =
    tool === 'expand' &&
    ready &&
    !busy &&
    !imageResizeBlocker(project, layer, 'expand');
  function dragEdge(
    side: (typeof EDGES)[number],
    e: PointerEvent<HTMLSpanElement>,
  ) {
    if (!edge.current || !preview) return;
    const across = side === 'left' || side === 'right';
    const outwards = side === 'left' || side === 'top' ? -1 : 1;
    const moved = (across ? e.clientX : e.clientY) - edge.current.at;
    const value = edge.current.from + outwards * moved * edge.current.scale;
    setMargins({
      ...margins,
      [side]: Math.round(
        Math.max(0, Math.min(across ? preview.width : preview.height, value)),
      ),
    });
  }

  const hint =
    tool === 'heal'
      ? 'healHint'
      : tool === 'clone'
        ? origin
          ? 'stamp'
          : 'pick'
        : tool === 'expand'
          ? 'expandDrag'
          : tool === 'upscale'
            ? 'upscaleTip'
            : !strokes.length
              ? 'paint'
              : tool === 'generativeFill' && !prompt.trim()
                ? 'describe'
                : 'ready';
  const HintIcon =
    tool === 'clone' && !origin
      ? Crosshair
      : sizing
        ? MousePointerClick
        : Brush;
  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="retouch-title"
      className="retouch tool-dialog tool-controls glass glass-strong calqo-scroll w-[min(1120px,100%)] max-h-[94dvh] overflow-auto p-4 text-xs"
    >
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 className="text-base font-semibold" id="retouch-title">
            {t('retouch.title')}
          </h2>
          <p>{t('retouch.scope')}</p>
        </div>
        <GlassButton className="shrink-0 px-4" onClick={close}>
          {t('retouch.done')}
        </GlassButton>
      </div>
      <div className="retouch-body">
        <ToolRail value={tool} disabled={busy} onChange={chooseTool} />
        <div className="retouch-stage">
          <div className="retouch-view">
            <div
              className="retouch-photo"
              data-loading={!preview || undefined}
              style={
                {
                  '--ratio': preview ? view.width / view.height : 1.5,
                } as CSSProperties
              }
            >
              <canvas
                ref={canvas}
                width={view.width}
                height={view.height}
                aria-label={t('retouch.canvas')}
                data-brush={!sizing || undefined}
                onPointerDown={start}
                onPointerMove={move}
                onPointerUp={finish}
                onPointerLeave={() => draw()}
                onPointerCancel={() => {
                  stroke.current = null;
                  draw();
                }}
              />
              {canExpand &&
                EDGES.map((side) => (
                  // Pointer shortcut for the labelled sliders in the panel.
                  <span
                    key={side}
                    aria-hidden="true"
                    className="retouch-edge"
                    data-side={side}
                    onPointerDown={(e) => {
                      if (!e.isPrimary || e.button !== 0) return;
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      edge.current = {
                        from: margins[side],
                        at:
                          side === 'left' || side === 'right'
                            ? e.clientX
                            : e.clientY,
                        scale:
                          view.width /
                          ratio /
                          canvas.current!.getBoundingClientRect().width,
                      };
                    }}
                    onPointerMove={(e) => dragEdge(side, e)}
                    onLostPointerCapture={() => {
                      edge.current = null;
                    }}
                  />
                ))}
              {ping && preview && !sizing && (
                <span
                  key={ping.id}
                  aria-hidden="true"
                  className="retouch-ping"
                  style={{
                    left: `${ping.at[0] * 100}%`,
                    top: `${ping.at[1] * 100}%`,
                    width: `${(ping.size / preview.width) * 100}%`,
                  }}
                  onAnimationEnd={() => setPing(undefined)}
                />
              )}
              {slow && <span aria-hidden="true" className="retouch-shimmer" />}
              {original && (
                <img
                  src={original}
                  alt=""
                  className="retouch-original"
                  data-visible={comparing || undefined}
                />
              )}
            </div>
          </div>
          {slow ? (
            <div className="retouch-hint" role="status">
              <LoaderCircle
                size={14}
                className="animate-spin"
                aria-hidden="true"
              />
              {t('retouch.working')}
              <progress
                className="min-w-0 max-w-40 flex-1"
                value={progress || undefined}
                max={1}
              />
              <GlassButton onClick={() => controller.current?.abort()}>
                {t('cutout.cancel')}
              </GlassButton>
            </div>
          ) : error ? (
            <p className="retouch-hint" role="alert">
              {t('retouch.error')}
            </p>
          ) : (
            <p className="retouch-hint" aria-live="polite" key={hint}>
              <HintIcon size={14} aria-hidden="true" />
              {t('retouch.' + hint)}
            </p>
          )}
          <div className="retouch-bar">
            <GlassButton variant="ghost" disabled={!canUndo} onClick={undo}>
              <Undo2 size={15} aria-hidden="true" />
              {t('cutout.undo')}
            </GlassButton>
            <GlassButton
              variant="ghost"
              disabled={!canRedo}
              onClick={() => redoProject(projectId)}
            >
              <Redo2 size={15} aria-hidden="true" />
              {t('retouch.redo')}
            </GlassButton>
            <GlassButton
              variant="ghost"
              className="touch-none md:ml-auto"
              title={t('photo.before')}
              aria-pressed={comparing}
              disabled={!original}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setComparing(true);
              }}
              onPointerUp={() => setComparing(false)}
              onLostPointerCapture={() => setComparing(false)}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') setComparing(true);
              }}
              onKeyUp={() => setComparing(false)}
              onBlur={() => setComparing(false)}
            >
              <Contrast size={15} aria-hidden="true" />
              {t('retouch.compare')}
            </GlassButton>
            <GlassButton
              variant="ghost"
              disabled={busy || (!edited && !strokes.length)}
              onClick={() => {
                setStrokes([]);
                setMargins(noMargins);
                setOffset(undefined);
                if (edited) resetImageEdits(projectId, layer.id);
              }}
            >
              <RotateCcw size={15} aria-hidden="true" />
              {t('retouch.reset')}
            </GlassButton>
          </div>
        </div>
        <fieldset
          disabled={busy}
          aria-label={t('retouch.settings')}
          className="retouch-panel glass-thin calqo-scroll"
        >
          <div className="retouch-panel-content panel-anim" key={tool}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{t('retouch.' + tool)}</h3>
              {!sizing && (!ai || engine.capabilities.local) && (
                <span className="retouch-badge">{t('retouch.local')}</span>
              )}
            </div>
            {!sizing && <p>{t('retouch.about.' + tool)}</p>}
            {tool === 'clone' && (
              <Steps
                steps={[
                  ['source', !!origin],
                  ['stamp', false],
                ]}
              />
            )}
            {ai && (
              <Steps
                steps={[
                  ['brush', !!strokes.length],
                  ...(tool === 'generativeFill'
                    ? [['describe', !!prompt.trim()] as [string, boolean]]
                    : []),
                  ['apply', false],
                ]}
              />
            )}
            {!sizing && (
              <SliderRow
                label={t('retouch.size')}
                text={`${diameter} px`}
                title={t('retouch.sizeKeys')}
                adornment={
                  <span className="retouch-dot" aria-hidden="true">
                    <span
                      style={{
                        width: 3 + (19 * diameter) / limits.diameter,
                      }}
                    />
                  </span>
                }
                min={1}
                max={limits.diameter}
                value={diameter}
                onPointerDown={() => setSizingBrush(true)}
                onPointerUp={() => setSizingBrush(false)}
                onPointerCancel={() => setSizingBrush(false)}
                onBlur={() => setSizingBrush(false)}
                onChange={(e) => setDiameter(+e.target.value)}
              />
            )}
            {tool === 'expand' && (
              <ExpandPanel
                projectId={projectId}
                layer={layer}
                photo={photoSize}
                margins={margins}
                onMargins={setMargins}
                prompt={expandText}
                onPrompt={setExpandText}
                onRun={(action) => void run(action)}
                onSettings={openSettings}
              />
            )}
            {tool === 'upscale' && (
              <UpscalePanel
                projectId={projectId}
                layer={layer}
                photo={photoSize}
                factor={factor}
                onFactor={setFactor}
                choice={upscaler}
                onChoice={setUpscaler}
                onRun={(action) => void run(action)}
                onSettings={openSettings}
              />
            )}
            {tool === 'clone' && (
              <>
                <SliderRow
                  label={t('retouch.opacity')}
                  text={`${opacity}%`}
                  min={1}
                  max={100}
                  value={opacity}
                  onChange={(e) => setOpacity(+e.target.value)}
                />
                <label className="flex items-center justify-between gap-2 font-medium">
                  {t('retouch.aligned')}
                  <input
                    type="checkbox"
                    className="tool-switch"
                    checked={aligned}
                    onChange={(e) => {
                      setAligned(e.target.checked);
                      setOffset(undefined);
                    }}
                  />
                </label>
                <GlassButton
                  disabled={!origin}
                  onClick={() => {
                    setOrigin(undefined);
                    setOffset(undefined);
                  }}
                >
                  <Crosshair size={14} aria-hidden="true" />
                  {t('retouch.repick')}
                </GlassButton>
              </>
            )}
            {ai && (
              <>
                {tool === 'inpaint' ? (
                  <label className="grid gap-1.5 font-medium">
                    {t('retouch.engine')}
                    <select
                      value={engine.id}
                      onChange={(e) => setChoice(e.target.value)}
                    >
                      <option value={localErase.id}>
                        {t('cutout.device')} · MI-GAN
                      </option>
                      <option value={apiErase.id}>{apiErase.label}</option>
                    </select>
                  </label>
                ) : (
                  <>
                    <textarea
                      rows={3}
                      aria-label={t('retouch.prompt')}
                      placeholder={t('retouch.prompt')}
                      value={prompt}
                      maxLength={limits.prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                    />
                    <label className="grid gap-1.5 font-medium">
                      {t('generate.engine')}
                      <select
                        value={fill.id}
                        onChange={(e) => setFillChoice(e.target.value)}
                      >
                        {FILL_ENGINES.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                {engine.capabilities.local ? (
                  !installed && (
                    <>
                      {pack?.status === 'downloading' ? (
                        <>
                          <progress
                            className="w-full"
                            value={pack.progress?.receivedBytes ?? 0}
                            max={pack.progress?.totalBytes ?? 1}
                          />
                          <GlassButton
                            onClick={() => store.cancel(manifest.id)}
                          >
                            {t('cutout.cancel')}
                          </GlassButton>
                        </>
                      ) : pack?.status === 'unsupported' ? (
                        <p>{t('cutout.unsupported')}</p>
                      ) : (
                        <GlassButton onClick={() => setLicense(true)}>
                          <Download size={14} aria-hidden="true" />
                          {t('cutout.install', {
                            mb: (
                              manifest.artifacts[0].size /
                              1024 ** 2
                            ).toFixed(1),
                            license: manifest.license.spdx,
                          })}
                        </GlassButton>
                      )}
                      {pack?.status === 'error' && (
                        <p role="alert">{t('cutout.installError')}</p>
                      )}
                    </>
                  )
                ) : (
                  <ApiNote ready={keyReady} onSettings={openSettings}>
                    {keyReady
                      ? t('retouch.disclose', {
                          provider: gemini ? 'Google Gemini' : 'OpenAI',
                        })
                      : t(gemini ? 'retouch.geminiKey' : 'retouch.key')}
                  </ApiNote>
                )}
                <GlassButton
                  variant="primary"
                  className="retouch-apply"
                  disabled={
                    !ready ||
                    !strokes.length ||
                    (engine.capabilities.local ? !installed : !keyReady) ||
                    (tool === 'generativeFill' && !prompt.trim())
                  }
                  onClick={() =>
                    void run({
                      kind: tool,
                      strokes,
                      engine,
                      prompt: tool === 'generativeFill' ? prompt : undefined,
                    })
                  }
                >
                  {t('retouch.apply')}
                </GlassButton>
              </>
            )}
          </div>
        </fieldset>
      </div>
      <LicenseDialog
        manifest={license ? manifest : null}
        onClose={() => setLicense(false)}
      />
    </ModalOverlay>
  );
}
