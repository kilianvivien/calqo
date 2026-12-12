import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { GlassButton } from '@/components/glass';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  adjustImages,
  applyPhotoAtlas,
  beginHistoryCoalescing,
  endHistoryCoalescing,
} from '@/editor/commands/projectCommands';
import {
  capturePreset,
  loadPresets,
  looks,
  storePresets,
  type PhotoPreset,
} from '@/editor/canvas/photoPresets';
import { cubePng, neutralCurve } from '@/editor/canvas/colorCube';
import { usePhotoPreview } from '@/lib/state/photoPreview';
import type { ImageLayer } from '@/lib/schema';

const groups = {
  light: [
    'exposure',
    'brightness',
    'contrast',
    'highlights',
    'shadows',
    'whites',
    'blacks',
  ],
  color: ['temperature', 'tint', 'vibrance', 'saturation'],
  detail: ['clarity', 'sharpen', 'grain', 'vignette', 'blur'],
} as const;
const bands = [
  'red',
  'orange',
  'yellow',
  'green',
  'aqua',
  'blue',
  'purple',
  'magenta',
];
const button = 'tool-action disabled:opacity-40';
let clipboard: PhotoPreset | undefined;

function finishDrag() {
  endHistoryCoalescing();
  usePhotoPreview.setState({ dragging: false });
}

function Range({
  label,
  value,
  min = -100,
  max = 100,
  step = 1,
  previewOnly = false,
  change,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  previewOnly?: boolean;
  change: (v: number) => void;
}) {
  return (
    <label className="grid grid-cols-[minmax(76px,38%)_1fr_38px] items-center gap-2 py-1">
      {label}
      <input
        className="h-6 w-full min-w-0 accent-[var(--calqo-accent)]"
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={() => {
          if (previewOnly) return;
          beginHistoryCoalescing();
          usePhotoPreview.setState({ dragging: true });
        }}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onBlur={finishDrag}
        onChange={(event) => change(event.currentTarget.valueAsNumber)}
      />
      <output className="rounded-[var(--calqo-radius-xs)] bg-[var(--calqo-hover)] py-0.5 text-center text-[11px] tabular-nums">
        {Number(value.toFixed(2))}
      </output>
    </label>
  );
}

export function PhotoControls({
  projectId,
  layers,
  mobile = false,
}: {
  projectId: string;
  layers: ImageLayer[];
  mobile?: boolean;
}) {
  const { t } = useTranslation('editor');
  const label = (key: string) => t('photo.' + key);
  const [expanded, setExpanded] = useState(false);
  const [presets, setPresets] = useState<PhotoPreset[]>([]);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [channel, setChannel] = useState<'rgb' | 'r' | 'g' | 'b'>('rgb');
  const [band, setBand] = useState(0);
  const [split, setSplit] = useState(0);
  const [held, setHeld] = useState(false);
  const ids = layers.map((layer) => layer.id);
  const selection = JSON.stringify(ids);
  useEffect(() => {
    void loadPresets()
      .then(setPresets)
      .catch(() => setMessage('error'));
    return finishDrag;
  }, []);
  useEffect(() => {
    usePhotoPreview.setState({
      ids: JSON.parse(selection),
      fraction: held ? 1 : split / 100,
    });
    return () => usePhotoPreview.setState({ ids: [], fraction: 0 });
  }, [selection, held, split]);
  if (!layers.length) return null;
  const f = layers[0].filters ?? {};
  const update = (patch: Parameters<typeof adjustImages>[2], replace = false) =>
    adjustImages(projectId, ids, patch, replace);
  const run = async (action: () => Promise<void>, success = '') => {
    try {
      await action();
      setMessage(success);
    } catch {
      setMessage('error');
    }
  };
  const apply = (preset: PhotoPreset) =>
    run(async () => {
      if (!preset.atlas) return update(preset.filters, true);
      const blob = await (await fetch(preset.atlas)).blob();
      await applyPhotoAtlas(projectId, ids, blob, preset.filters);
    });
  const persist = async (next: PhotoPreset[]) => {
    await storePresets(next);
    setPresets(next);
  };
  const curve = f.curves?.[channel] ?? neutralCurve;
  const hsl =
    f.hsl ?? bands.map(() => ({ hue: 0, saturation: 0, lightness: 0 }));
  return (
    <div className="tool-controls flex flex-col gap-2 px-2">
      <div className="grid grid-cols-3 gap-1">
        {Object.entries(looks)
          .slice(0, expanded ? undefined : 8)
          .map(([key, filters]) => (
            <GlassButton
              key={key}
              className="!px-1"
              onClick={() => update(filters, true)}
            >
              {label(key)}
            </GlassButton>
          ))}
        <GlassButton
          variant="ghost"
          className="h-full gap-1 !px-1 text-[var(--calqo-accent)]"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {label(expanded ? 'fewer' : 'more')}
          {expanded ? (
            <ChevronUp size={14} aria-hidden="true" />
          ) : (
            <ChevronDown size={14} aria-hidden="true" />
          )}
        </GlassButton>
      </div>
      {presets.map((preset, i) => (
        <div className="flex gap-1" key={preset.name}>
          <button
            className={button + ' flex-1 truncate'}
            onClick={() => void apply(preset)}
          >
            {preset.name}
          </button>
          <button
            className={button}
            aria-label={label('remove') + ' ' + preset.name}
            onClick={() =>
              void run(() => persist(presets.filter((_, index) => index !== i)))
            }
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      <div className="flex gap-1">
        <input
          className="min-w-0 flex-1"
          maxLength={64}
          aria-label={label('name')}
          placeholder={label('name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          className={button}
          disabled={!name.trim() || presets.some((p) => p.name === name.trim())}
          onClick={() =>
            void run(async () => {
              await persist([...presets, await capturePreset(name.trim(), f)]);
              setName('');
            }, 'saved')
          }
        >
          {label('save')}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <button
          className={button + ' touch-none select-none'}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setHeld(true);
          }}
          onLostPointerCapture={() => setHeld(false)}
          onPointerUp={() => setHeld(false)}
          onKeyDown={(e) => {
            if ([' ', 'Enter'].includes(e.key)) setHeld(true);
          }}
          onKeyUp={() => setHeld(false)}
          onBlur={() => setHeld(false)}
        >
          {label('before')}
        </button>
        <button
          className={button}
          onClick={() =>
            void run(async () => {
              clipboard = await capturePreset('copy', f);
            }, 'copied')
          }
        >
          {label('copy')}
        </button>
        <button
          className={button}
          disabled={!clipboard}
          onClick={() => clipboard && void apply(clipboard)}
        >
          {label('paste')}
        </button>
        <button className={button} onClick={() => update({}, true)}>
          {t('properties.resetFilters')}
        </button>
      </div>
      <Range
        previewOnly
        label={label('split')}
        value={split}
        min={0}
        change={setSplit}
      />
      {message && <span role="status">{label(message)}</span>}
      {Object.entries(groups).map(([group, keys]) => (
        <details
          className="tool-subsection"
          key={group}
          open={group === 'light'}
        >
          <summary className="cursor-pointer py-1 font-medium">
            {label(group)}
          </summary>
          {keys.map((key) => {
            const scale =
              key === 'brightness' || key === 'saturation' ? 100 : 1;
            const exposure = key === 'exposure';
            return (
              <Range
                key={key}
                label={
                  scale === 100 || key === 'contrast' || key === 'blur'
                    ? t('properties.' + key)
                    : label(key)
                }
                value={(f[key] ?? 0) * scale}
                min={
                  exposure
                    ? -4
                    : ['blur', 'sharpen', 'grain', 'vignette'].includes(key)
                      ? 0
                      : -100
                }
                max={exposure ? 4 : key === 'blur' ? 40 : 100}
                step={exposure ? 0.05 : 1}
                change={(v) => update({ [key]: v / scale })}
              />
            );
          })}
        </details>
      ))}
      {!mobile && (
        <>
          <details className="tool-subsection">
            <summary className="cursor-pointer py-1 font-medium">
              {label('curves')}
            </summary>
            <div className="flex gap-1">
              {(['rgb', 'r', 'g', 'b'] as const).map((key) => (
                <button
                  className={
                    button + ' flex-1 aria-pressed:text-[var(--calqo-accent)]'
                  }
                  aria-pressed={key === channel}
                  key={key}
                  onClick={() => setChannel(key)}
                >
                  {label(key)}
                </button>
              ))}
            </div>
            <svg
              className="my-2 w-full overflow-visible rounded border border-[var(--calqo-divider)]"
              viewBox="0 0 200 100"
              aria-hidden="true"
            >
              <path
                d="M0 100L200 0 M50 0V100 M100 0V100 M150 0V100 M0 50H200"
                stroke="currentColor"
                opacity=".18"
              />
              <polyline
                points={curve
                  .map((y, i) => [50 * i, 100 - y].join(','))
                  .join(' ')}
                stroke="var(--calqo-accent)"
                fill="none"
                strokeWidth="2"
              />
              {curve.map((y, i) => (
                <circle
                  key={i}
                  cx={50 * i}
                  cy={100 - y}
                  r="3"
                  fill="currentColor"
                />
              ))}
            </svg>
            {curve.map((v, i) => (
              <Range
                key={i}
                label={label(channel) + ' ' + i * 25 + '%'}
                min={0}
                value={v}
                change={(y) =>
                  update({
                    curves: {
                      [channel]: curve.map((old, j) => (j === i ? y : old)),
                    },
                  })
                }
              />
            ))}
          </details>
          <details className="tool-subsection">
            <summary className="cursor-pointer py-1 font-medium">
              {label('hsl')}
            </summary>
            <select
              className="w-full"
              aria-label={label('hsl')}
              value={band}
              onChange={(e) => setBand(Number(e.target.value))}
            >
              {bands.map((key, i) => (
                <option key={key} value={i}>
                  {label(key)}
                </option>
              ))}
            </select>
            {(['hue', 'saturation', 'lightness'] as const).map((key) => (
              <Range
                key={key}
                label={
                  key === 'saturation' ? t('properties.saturation') : label(key)
                }
                value={hsl[band][key] ?? 0}
                change={(v) =>
                  update((current) => ({
                    hsl: bands.map((_, i) => {
                      const old = current.hsl?.[i] ?? {};
                      return i === band ? { ...old, [key]: v } : old;
                    }),
                  }))
                }
              />
            ))}
          </details>
          <label
            className={
              button + ' cursor-pointer text-center focus-within:outline'
            }
          >
            {label('import')}
            <input
              type="file"
              className="sr-only"
              accept=".cube"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file)
                  void run(
                    async () =>
                      applyPhotoAtlas(projectId, ids, await cubePng(file)),
                    'loaded',
                  );
              }}
            />
          </label>
          {f.lut && (
            <button
              className={button}
              onClick={() => update({ lut: undefined })}
            >
              {label('removeLut')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
