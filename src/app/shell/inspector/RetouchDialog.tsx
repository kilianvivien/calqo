import { Brush, Undo2, Redo2, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GlassButton,
  GlassSegmentedControl,
  ModalOverlay,
} from '@/components/glass';
import { useHistoryStore } from '@/lib/state/historyStore';
import { findLayer } from '@/editor/utils/layers';
import { assetStorage } from '@/lib/adapters';
import type { ImageLayer, RetouchStroke, RetouchEdit } from '@/lib/schema';
import {
  RETOUCH_LIMITS as limits,
  assertRasterBudget,
} from '@/lib/schema/budgets';
import { paintRetouch } from '@/editor/images/raster/ops/retouch';
import {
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
import { useFeatureFlag } from '@/lib/flags';
import { LicenseDialog } from '../ImageModelsPane';
import { ExpandPanel, UpscalePanel } from './ImageSizePanel';

type Point = [number, number];
type Tool = RetouchEdit['kind'];
const brushTools: Tool[] = ['heal', 'clone', 'inpaint', 'generativeFill'];
const sizeTools: Tool[] = ['expand', 'upscale'];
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
  const retouch = useFeatureFlag('retouch');
  const tools = [...(retouch ? brushTools : []), ...sizeTools];
  const [tool, setTool] = useState<Tool>(retouch ? 'heal' : 'expand');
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
    draw();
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
  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="retouch-title"
      className="tool-dialog tool-controls glass glass-strong calqo-scroll w-[min(960px,100%)] max-h-[92dvh] overflow-auto rounded-[22px] p-5 text-xs"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2
            className="mb-1 flex items-center gap-2 text-base font-semibold"
            id="retouch-title"
          >
            <Brush
              size={17}
              className="text-[var(--calqo-accent)]"
              aria-hidden="true"
            />
            {t(retouch ? 'retouch.title' : 'retouch.sizeTitle')}
          </h2>
          <p className="text-[var(--calqo-text-2)]">{t('retouch.scope')}</p>
        </div>
        <GlassButton onClick={close}>{t('retouch.done')}</GlassButton>
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(272px,32%)]">
        <div className="grid min-h-40 min-w-0 place-items-center overflow-hidden rounded-[var(--calqo-radius-md)] bg-[var(--calqo-workspace)] p-2">
          <canvas
            ref={canvas}
            width={view.width}
            height={view.height}
            aria-label={t('retouch.canvas')}
            className={`block h-auto max-h-[62dvh] w-auto max-w-full touch-none ${sizing ? '' : 'cursor-crosshair'}`}
            style={{
              width: preview
                ? 'min(100%, ' + (62 * view.width) / view.height + 'dvh)'
                : undefined,
            }}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={finish}
            onPointerLeave={() => draw()}
            onPointerCancel={() => {
              stroke.current = null;
              draw();
            }}
          />
        </div>
        <div className="glass-thin flex min-w-0 flex-col gap-3 rounded-[var(--calqo-radius-md)] border border-[var(--calqo-divider)] p-3">
          <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
            <GlassSegmentedControl
              className="grid grid-cols-2"
              ariaLabel={t('retouch.title')}
              options={tools.map((value) => ({
                value,
                label: t('retouch.' + value),
              }))}
              value={tool}
              onChange={(v: Tool) => {
                setTool(v);
                setError(false);
                if (v !== 'inpaint' && v !== 'generativeFill') setStrokes([]);
              }}
            />
            {!sizing && (
              <label>
                {t('retouch.size')} · {diameter} px
                <input
                  className="block w-full"
                  type="range"
                  min={1}
                  max={limits.diameter}
                  value={diameter}
                  onChange={(e) => setDiameter(+e.target.value)}
                />
              </label>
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
              />
            )}
            {tool === 'heal' && <p>{t('retouch.healHint')}</p>}
            {tool === 'clone' && (
              <>
                <p>{t(origin ? 'retouch.stamp' : 'retouch.pick')}</p>
                <GlassButton
                  disabled={!origin}
                  onClick={() => {
                    setOrigin(undefined);
                    setOffset(undefined);
                  }}
                >
                  {t('retouch.repick')}
                </GlassButton>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={aligned}
                    onChange={(e) => {
                      setAligned(e.target.checked);
                      setOffset(undefined);
                    }}
                  />
                  {t('retouch.aligned')}
                </label>
                <label>
                  {t('retouch.opacity')} · {opacity}%
                  <input
                    className="block w-full"
                    type="range"
                    min={1}
                    max={100}
                    value={opacity}
                    onChange={(e) => setOpacity(+e.target.value)}
                  />
                </label>
              </>
            )}
            {ai && (
              <>
                <p>{t('retouch.paint')}</p>
                {tool === 'inpaint' ? (
                  <select
                    className="rounded-lg border border-[var(--calqo-divider)] p-2"
                    aria-label={t('retouch.engine')}
                    value={engine.id}
                    onChange={(e) => setChoice(e.target.value)}
                  >
                    <option value={localErase.id}>
                      {t('cutout.device')} · MI-GAN
                    </option>
                    <option value={apiErase.id}>{apiErase.label}</option>
                  </select>
                ) : (
                  <>
                    <label className="grid gap-1">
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
                    <textarea
                      className="rounded-lg border border-[var(--calqo-divider)] p-2"
                      aria-label={t('retouch.prompt')}
                      placeholder={t('retouch.prompt')}
                      value={prompt}
                      maxLength={limits.prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                    />
                  </>
                )}
                {engine.capabilities.local ? (
                  !installed && (
                    <>
                      {pack?.status === 'downloading' ? (
                        <>
                          <progress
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
                  <p>
                    {keyReady
                      ? t('retouch.disclose', {
                          provider: gemini ? 'Google Gemini' : 'OpenAI',
                        })
                      : t(gemini ? 'retouch.geminiKey' : 'retouch.key')}
                  </p>
                )}
                <GlassButton
                  variant="primary"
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
            <div className="grid grid-cols-2 gap-2 border-t border-[var(--calqo-divider)] pt-3">
              <GlassButton
                disabled={!strokes.length && !changesPhoto('past')}
                onClick={() =>
                  strokes.length
                    ? setStrokes(strokes.slice(0, -1))
                    : undoProject(projectId)
                }
              >
                <Undo2 size={14} aria-hidden="true" />
                {t('cutout.undo')}
              </GlassButton>
              <GlassButton
                disabled={!!strokes.length || !changesPhoto('future')}
                onClick={() => redoProject(projectId)}
              >
                <Redo2 size={14} aria-hidden="true" />
                {t('retouch.redo')}
              </GlassButton>
              <GlassButton
                variant="ghost"
                className="col-span-2"
                disabled={
                  !layer.rasterEdits &&
                  !layer.backgroundRemoval &&
                  !strokes.length
                }
                onClick={() => {
                  setStrokes([]);
                  setMargins(noMargins);
                  setOffset(undefined);
                  if (layer.rasterEdits || layer.backgroundRemoval)
                    resetImageEdits(projectId, layer.id);
                }}
              >
                <RotateCcw size={14} aria-hidden="true" />
                {t('retouch.reset')}
              </GlassButton>
            </div>
          </fieldset>
          {busy && (
            <>
              <progress
                className="w-full"
                value={progress || undefined}
                max={1}
              />
              <GlassButton onClick={() => controller.current?.abort()}>
                {t('cutout.cancel')}
              </GlassButton>
            </>
          )}
          {error && <p role="alert">{t('retouch.error')}</p>}
        </div>
      </div>
      <LicenseDialog
        manifest={license ? manifest : null}
        onClose={() => setLicense(false)}
      />
    </ModalOverlay>
  );
}
