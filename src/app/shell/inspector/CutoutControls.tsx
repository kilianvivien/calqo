import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GlassButton,
  GlassSegmentedControl,
  ModalOverlay,
} from '@/components/glass';
import { useImagingStore } from '@/editor/ai/imaging/imagingStore';
import { useAiSettingsStore } from '@/editor/ai/aiSettings';
import { apiCutout, localCutout, visionCutout } from '@/editor/ai/imaging/cutoutEngines';
import { findManifest } from '@/editor/ai/imaging/bundledManifests';
import {
  resetSmartCutout,
  smartCutout,
} from '@/editor/commands/projectCommands';
import type { CutoutEdit, ImageLayer, MaskStroke } from '@/lib/schema';
import { COLLECTION_LIMITS } from '@/lib/schema/budgets';
import { assetStorage, desktop } from '@/lib/adapters';
import { SubjectPicker } from './SubjectPicker';
import { maskCanvas } from '@/editor/canvas/layerMask';
import { compositeSubject } from '@/editor/images/raster/ops/cutout';
import { LicenseDialog } from '../ImageModelsPane';

type Refinement = Pick<
  CutoutEdit['params'],
  'maskStrokes' | 'feather' | 'decontaminate'
>;
export default function CutoutControls({
  projectId,
  layers,
  manual,
  mobile = false,
  startLocal = false,
}: {
  projectId: string;
  layers: ImageLayer[];
  manual?: ReactNode;
  mobile?: boolean;
  startLocal?: boolean;
}) {
  const { t } = useTranslation('editor');
  const [tab, setTab] = useState('smart');
  const [license, setLicense] = useState(false);
  const [choice, setChoice] = useState<string>();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [refining, setRefining] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const store = useImagingStore();
  const keyReady = useAiSettingsStore(
    (s) => !!s.settings.providers.gemini.apiKey.trim(),
  );
  const [vision, setVision] = useState(false);
  const [subjects, setSubjects] = useState<number[]>([]);
  const manifest = findManifest(localCutout.capabilities.packId!)!;
  const state = store.packs[manifest.id];
  const installed = state?.status === 'installed';
  const active =
    choice ??
    (vision
      ? visionCutout().id
      : installed
        ? localCutout.id
        : (store.apiEngines.cutout ?? localCutout.id));
  const system = vision && active === visionCutout().id;
  const engine = system
    ? visionCutout(subjects)
    : active === apiCutout.id
      ? apiCutout
      : localCutout;
  const remote = !engine.capabilities.local;
  const ready = system || (remote ? keyReady : installed);
  const ids = layers.map((l) => l.id);
  const last = layers.length === 1 ? layers[0].rasterEdits?.at(-1) : undefined;
  const edit = last?.kind === 'cutout' ? last : undefined;
  const hasResult = layers.some(
    (l) =>
      l.rasterEdits?.at(-1)?.kind === 'cutout' ||
      (l.layerMask?.kind === 'brush' && l.layerMask.subject),
  );
  useEffect(() => {
    void useImagingStore.getState().load();
    let mounted = true;
    void desktop
      .visionAvailable()
      .catch(() => false)
      .then((available) => mounted && setVision(available));
    return () => {
      mounted = false;
      controller.current?.abort();
    };
  }, []);
  async function run(mode: 'remove' | 'select' | Refinement) {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setError(false);
    setProgress(0);
    try {
      await smartCutout(
        projectId,
        ids,
        typeof mode === 'string'
          ? { mode, engine }
          : { mode: 'refine', changes: mode },
        { signal: abort.signal, onProgress: setProgress },
      );
      setRefining(false);
    } catch {
      if (!abort.signal.aborted) setError(true);
    } finally {
      controller.current = null;
      setProgress(null);
    }
  }
  // The phone toolbar can request a local-only run on opening this sheet.
  // Never substitute a network engine, even if the pack has just disappeared.
  const initialRun = useRef(startLocal && installed && !remote ? run : null);
  useEffect(() => {
    let closed = false;
    queueMicrotask(() => {
      if (!closed) void initialRun.current?.('remove');
    });
    return () => {
      closed = true;
    };
  }, []);
  const status = (
    <>
      {progress !== null && (
        <div className="flex items-center gap-2">
          <progress
            className="min-w-0 flex-1 accent-[var(--calqo-accent)]"
            aria-label={t('cutout.progress')}
            value={progress}
            max={1}
          />
          <GlassButton onClick={() => controller.current?.abort()}>
            {t('cutout.cancel')}
          </GlassButton>
        </div>
      )}
      {error && <p role="alert">{t('cutout.error')}</p>}
    </>
  );
  return (
    <div className="tool-controls flex min-w-0 flex-col gap-2 px-2 py-1.5">
      {manual && (
        <GlassSegmentedControl
          ariaLabel={t('cutout.title')}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'smart', label: t('cutout.smart') },
            {
              value: 'manual',
              label: t('cutout.manual'),
              disabled: progress !== null,
            },
          ]}
        />
      )}
      {tab === 'manual' ? (
        edit ? (
          <GlassButton onClick={() => resetSmartCutout(projectId, ids)}>
            {t('cutout.reset')}
          </GlassButton>
        ) : (
          manual
        )
      ) : (
        <>
          <fieldset
            disabled={progress !== null}
            className="flex min-w-0 flex-col gap-2"
          >
            <select
              aria-label={t('cutout.engine')}
              className="w-full rounded-lg border border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] p-2"
              value={engine.id}
              onChange={(e) => setChoice(e.target.value)}
            >
              {vision && (
                <option value={visionCutout().id}>
                  {t('cutout.device')} · Apple Vision
                </option>
              )}
              <option value={localCutout.id}>
                {t('cutout.device')} · {manifest.name}
              </option>
              <option value={apiCutout.id}>{apiCutout.label} API</option>
            </select>
            {remote ? (
              <p>
                {keyReady
                  ? t('cutout.disclose', { count: layers.length })
                  : t('cutout.key')}
              </p>
            ) : system ? (
              layers.length === 1 && (
                <SubjectPicker
                  key={edit?.source.assetId ?? layers[0].assetId}
                  assetId={edit?.source.assetId ?? layers[0].assetId}
                  value={subjects}
                  onChange={setSubjects}
                />
              )
            ) : (
              !installed && (
                <>
                  {state?.status === 'downloading' ? (
                    <>
                      <progress
                        className="w-full"
                        value={state.progress?.receivedBytes ?? 0}
                        max={state.progress?.totalBytes ?? 1}
                      />
                      <GlassButton onClick={() => store.cancel(manifest.id)}>
                        {t('cutout.cancel')}
                      </GlassButton>
                    </>
                  ) : state?.status === 'unsupported' ? (
                    <p>{t('cutout.unsupported')}</p>
                  ) : (
                    <>
                      <GlassButton onClick={() => setLicense(true)}>
                        {t('cutout.install', {
                          mb: (manifest.artifacts[0].size / 1024 ** 2).toFixed(
                            1,
                          ),
                          license: manifest.license.spdx,
                        })}
                      </GlassButton>
                      {state?.status === 'error' && (
                        <p role="alert">{t('cutout.installError')}</p>
                      )}
                    </>
                  )}
                  <button
                    className="text-[var(--calqo-accent)]"
                    onClick={() => setChoice(apiCutout.id)}
                  >
                    {t('cutout.api')}
                  </button>
                </>
              )
            )}
            {ready && (
              <>
                <GlassButton
                  variant="primary"
                  onClick={() => void run('remove')}
                >
                  {t('cutout.remove', { count: layers.length })}
                </GlassButton>
                {!mobile && layers.every((l) => !l.layerMask) && (
                  <GlassButton onClick={() => void run('select')}>
                    {t('cutout.select')}
                  </GlassButton>
                )}
              </>
            )}
            {edit && !mobile && (
              <GlassButton onClick={() => setRefining(true)}>
                {t('cutout.refine')}
              </GlassButton>
            )}
            {hasResult && (
              <GlassButton onClick={() => resetSmartCutout(projectId, ids)}>
                {t('cutout.reset')}
              </GlassButton>
            )}
          </fieldset>
          {!refining && status}
          <LicenseDialog
            manifest={license ? manifest : null}
            onClose={() => setLicense(false)}
          />
          {edit && refining && (
            <Refine
              edit={edit}
              busy={progress !== null}
              onClose={() => {
                controller.current?.abort();
                setRefining(false);
              }}
              onSave={(changes) => void run(changes)}
            >
              {status}
            </Refine>
          )}
        </>
      )}
    </div>
  );
}

function Refine({
  edit,
  onSave,
  onClose,
  busy,
  children,
}: {
  edit: CutoutEdit;
  onSave: (changes: Refinement) => void;
  onClose: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation('editor');
  const [changes, setChanges] = useState<Refinement>({
    maskStrokes: edit.params.maskStrokes,
    feather: edit.params.feather,
    decontaminate: edit.params.decontaminate,
  });
  const [add, setAdd] = useState(true),
    [size, setSize] = useState(40);
  const [failed, setFailed] = useState(false);
  const [images, setImages] = useState<{
    original: ImageBitmap;
    alpha: ImageBitmap;
  }>();
  const preview = useRef<HTMLCanvasElement>(null);
  const path = useRef<number[]>([]);
  const { subject } = edit.params;
  const scale = Math.min(1, 900 / Math.max(subject.width, subject.height));
  const w = Math.max(1, Math.round(subject.width * scale)),
    h = Math.max(1, Math.round(subject.height * scale));
  useEffect(() => {
    let disposed = false;
    const bitmaps: ImageBitmap[] = [];
    async function read(id: string) {
      const blob = await assetStorage.getAssetBlob(id);
      if (!blob) throw Error('Missing asset');
      const image = await createImageBitmap(blob);
      if (disposed) image.close();
      else bitmaps.push(image);
      return image;
    }
    void Promise.all([read(edit.source.assetId), read(subject.assetId)]).then(
      ([original, alpha]) => {
        if (!disposed) setImages({ original, alpha });
      },
      () => setFailed(true),
    );
    return () => {
      disposed = true;
      bitmaps.forEach((i) => i.close());
    };
  }, [edit.source.assetId, subject.assetId]);
  useEffect(() => {
    if (!images || !preview.current) return;
    const ctx = preview.current.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(images.original, 0, 0, w, h);
    const matte = maskCanvas(
      {
        kind: 'brush',
        feather: Math.round(changes.feather * scale),
        maskStrokes: changes.maskStrokes.map((s) => ({
          ...s,
          size: s.size * scale,
        })),
      },
      w,
      h,
      images.alpha,
    );
    const alpha = matte.getContext('2d')!.getImageData(0, 0, w, h).data;
    ctx.putImageData(
      compositeSubject(
        ctx.getImageData(0, 0, w, h),
        alpha,
        changes.decontaminate,
      ),
      0,
      0,
    );
    // A faint original gives a reference for restoring missing edges.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.globalAlpha = 0.18;
    ctx.drawImage(images.original, 0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }, [images, changes, w, h, scale]);
  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget,
      rect = c.getBoundingClientRect(),
      p = path.current;
    const norm = (x: number) =>
      Math.round(Math.max(0, Math.min(1, x)) * 10000) / 10000;
    const x = norm((e.clientX - rect.left) / rect.width),
      y = norm((e.clientY - rect.top) / rect.height);
    if (
      p.length >= 8192 ||
      (p.length && Math.hypot((x - p.at(-2)!) * w, (y - p.at(-1)!) * h) < 1)
    )
      return;
    const ctx = c.getContext('2d')!;
    ctx.lineWidth = size * scale;
    ctx.lineCap = 'round';
    ctx.strokeStyle = add ? '#00bd8c80' : '#ff414180';
    ctx.beginPath();
    ctx.moveTo((p.at(-2) ?? x) * w, (p.at(-1) ?? y) * h);
    ctx.lineTo(x * w + 0.001, y * h);
    ctx.stroke();
    p.push(x, y);
  }
  return (
    <ModalOverlay
      open
      onClose={onClose}
      labelledBy="cutout-refine"
      className="tool-dialog tool-controls glass glass-strong calqo-scroll max-h-[90dvh] overflow-y-auto w-[min(620px,100%)] space-y-3 rounded-[22px] p-5 text-xs"
    >
      <h2 className="text-base font-semibold" id="cutout-refine">
        {t('cutout.refine')}
      </h2>
      {failed && <p role="alert">{t('cutout.error')}</p>}
      <canvas
        aria-label={t('cutout.refine')}
        ref={preview}
        width={w}
        height={h}
        className="mx-auto max-h-[45dvh] max-w-full touch-none cursor-crosshair rounded-lg tool-preview"
        onPointerDown={(e) => {
          if (
            !images ||
            busy ||
            !e.isPrimary ||
            e.button !== 0 ||
            changes.maskStrokes.length >= COLLECTION_LIMITS.maskStrokes
          )
            return;
          e.currentTarget.setPointerCapture(e.pointerId);
          path.current = [];
          point(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e);
        }}
        onPointerCancel={() => setChanges({ ...changes })}
        onPointerUp={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          point(e);
          const stroke: MaskStroke = {
            mode: add ? 'restore' : 'erase',
            size,
            hardness: 0.85,
            opacity: 1,
            points: path.current,
          };
          setChanges({
            ...changes,
            maskStrokes: [...changes.maskStrokes, stroke],
          });
        }}
      />
      <fieldset disabled={busy} className="flex flex-col gap-2">
        <div className="flex gap-2">
          <GlassSegmentedControl
            ariaLabel={t('cutout.brush')}
            value={add ? 'add' : 'subtract'}
            options={[
              { value: 'add', label: t('cutout.add') },
              { value: 'subtract', label: t('cutout.subtract') },
            ]}
            onChange={(v) => setAdd(v === 'add')}
          />
          <GlassButton
            disabled={!changes.maskStrokes.length}
            onClick={() =>
              setChanges({
                ...changes,
                maskStrokes: changes.maskStrokes.slice(0, -1),
              })
            }
          >
            {t('cutout.undo')}
          </GlassButton>
        </div>
        <label className="flex gap-2">
          {t('lm.size')}
          <input
            className="flex-1"
            type="range"
            min={1}
            max={512}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          />
          {size}
        </label>
        <label className="flex gap-2">
          {t('lm.feather')}
          <input
            className="flex-1"
            type="range"
            min={0}
            max={100}
            value={changes.feather}
            onChange={(e) =>
              setChanges({ ...changes, feather: Number(e.target.value) })
            }
          />
          {changes.feather}
        </label>
        <label>
          <input
            type="checkbox"
            checked={changes.decontaminate}
            onChange={() =>
              setChanges({ ...changes, decontaminate: !changes.decontaminate })
            }
          />{' '}
          {t('cutout.decontaminate')}
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <GlassButton onClick={onClose}>{t('cutout.cancel')}</GlassButton>
          <GlassButton
            variant="primary"
            disabled={!images}
            onClick={() => onSave(changes)}
          >
            {t('cutout.apply')}
          </GlassButton>
        </div>
      </fieldset>
      {children}
    </ModalOverlay>
  );
}
