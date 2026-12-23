import { stages, type Stage } from 'konva/lib/Stage';
import type { Image as KonvaImage } from 'konva/lib/shapes/Image';
import {
  DRAG_LAYER_ID,
  FIXTURE_VERSION,
  TEXT_LAYER_ID,
  type FixtureId,
} from './fixtures';
import {
  buildCalqoFileText,
  importProjectFile,
} from '@/editor/export/calqoFile';
import { exportArtboardRaster } from '@/editor/export/rasterExport';
import {
  closeProject,
  deleteProject,
  nudgeSelectedLayers,
  redoProject,
  saveProject,
  undoProject,
} from '@/editor/commands/projectCommands';
import { flattenLayers } from '@/editor/utils/layers';
import {
  resetStageTimings,
  stageTimings,
} from '@/lib/diagnostics/stageTimings';
import { animationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import { workspaceStore } from '@/lib/state/workspaceStore';

/**
 * Benchmark runner (docs/performance/README.md). It runs inside the page so
 * Chrome, Safari, phones and the packaged app all measure the same thing. It
 * sends DOM events, so the numbers cover everything after the browser delivers
 * the input, up to the task that follows the painted frame.
 */

export interface Summary {
  samples: number;
  median: number;
  p95: number;
  max: number;
}

export interface RunOptions {
  /** Interactions measured per workload. */
  interactions: number;
  /** Undo and redo steps. */
  undoSteps: number;
  /** PNG files exported; the campaign has 120. */
  exports: number;
  /** Open, edit and close cycles for the memory check. */
  memoryCycles: number;
}

export const QUICK: RunOptions = {
  interactions: 20,
  undoSteps: 20,
  exports: 12,
  memoryCycles: 2,
};

export const FULL: RunOptions = {
  interactions: 120,
  undoSteps: 80,
  exports: 120,
  memoryCycles: 5,
};

export interface OpenResult {
  /** File chosen to the first frame that shows the document. */
  previewMs: number;
  /** File chosen to every photo drawn and the canvas accepting a click. */
  editableMs: number;
  /** Time per stage while opening. Stages can overlap. */
  stages: ReturnType<typeof stageTimings>;
}

export interface FixtureResult {
  fixture: FixtureId;
  fixtureVersion: number;
  environment: Record<string, string | number>;
  launchMs: number | null;
  /** Wall clock when the window became usable, to subtract a launch start
   * recorded outside the page. */
  usableAtEpochMs: number | null;
  open: OpenResult;
  timings: Record<string, Summary>;
  saveMs: number;
  serializeMs: number;
  exportPng: { files: number; elapsedMs: number; filesPerMinute: number };
  playback: { frames: Summary; fps: number } | null;
  memory: {
    /** Decoded photo bytes still alive after each close. Needs `gc()`. */
    retainedDecodedBytes: number[] | null;
    heapBytesAfterClose: number[] | null;
  };
}

/** Shows which step a stuck run is on. */
const step = (name: string) => console.info(`[bench] ${name}`);

let launch: { ms: number; epoch: number } | null = null;

const nextFrame = () =>
  new Promise<number>((resolve) => requestAnimationFrame(resolve));

/** Resolves in the first task after the next frame is produced. */
function afterPaint(): Promise<number> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve(performance.now());
      };
      channel.port2.postMessage(null);
    });
  });
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const round = (value: number) => Math.round(value * 100) / 100;

export function summarize(values: number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b);
  // Nearest rank, so a percentile is always a value that was measured.
  const rank = (p: number) =>
    round(sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? NaN);
  return {
    samples: sorted.length,
    median: rank(0.5),
    p95: rank(0.95),
    max: rank(1),
  };
}

async function waitFor<T>(
  label: string,
  probe: () => T | null | undefined | false,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const value = probe();
    if (value) return value;
    await nextFrame();
  }
  throw new Error(`Benchmark timed out waiting for ${label}.`);
}

/** Record when the first control is on screen. */
export async function trackLaunch(): Promise<void> {
  await waitFor('the app window', () => document.querySelector('#root button'));
  launch = { ms: await afterPaint(), epoch: Date.now() };
}

/** The editor stage: the one on screen with the most nodes. Thumbnails and
 * exports use their own, smaller stages. */
function editorStage(): Stage | null {
  let best: Stage | null = null;
  let most = 0;
  for (const stage of stages) {
    if (!stage.container()?.isConnected) continue;
    const box = stage.container().getBoundingClientRect();
    if (box.width < 200 || box.right < 0) continue;
    const count = stage.find('Shape').length;
    if (count > most) {
      best = stage;
      most = count;
    }
  }
  return best;
}

type Photo = HTMLImageElement | ImageBitmap;
const photoBytes = (image: Photo) =>
  ('naturalWidth' in image
    ? image.naturalWidth * image.naturalHeight
    : image.width * image.height) * 4;

function loadedImages(stage: Stage): Photo[] {
  return stage
    .find<KonvaImage>('Image')
    .map((node) => node.image())
    .filter((image): image is Photo =>
      Boolean(
        image &&
        ('naturalWidth' in image
          ? image.naturalWidth
          : image instanceof ImageBitmap && image.width),
      ),
    );
}

function layerCentre(
  stage: Stage,
  projectId: string,
  layerId: string,
): { x: number; y: number } {
  const board = projectStore.getState().projects[projectId].artboards[0];
  const layer = board.layers.find((candidate) => candidate.id === layerId)!;
  // The viewport moves the content layer, not the stage.
  const content = stage
    .getLayers()
    .reduce((a, b) =>
      b.find('Shape').length > a.find('Shape').length ? b : a,
    );
  const point = content.getAbsoluteTransform().point({
    x: layer.x + layer.w / 2,
    y: layer.y + layer.h / 2,
  });
  const box = stage.container().getBoundingClientRect();
  return { x: box.left + point.x, y: box.top + point.y };
}

async function openFixture(
  file: File,
): Promise<{ id: string; result: OpenResult }> {
  resetStageTimings();
  const start = performance.now();
  const id = await importProjectFile(file);
  const board = projectStore.getState().projects[id].artboards[0];
  const photos = flattenLayers(board.layers).filter(
    (layer) => layer.type === 'image',
  ).length;
  const stage = await waitFor('the canvas', () => {
    const candidate = editorStage();
    return candidate && candidate.find('Shape').length >= board.layers.length
      ? candidate
      : null;
  });
  const previewMs = (await afterPaint()) - start;
  await waitFor('photos', () => loadedImages(stage).length >= photos);
  await waitFor('hit testing', () => {
    const box = stage.container().getBoundingClientRect();
    const at = layerCentre(stage, id, DRAG_LAYER_ID);
    return stage.getIntersection({ x: at.x - box.left, y: at.y - box.top });
  });
  const editableMs = (await afterPaint()) - start;
  return {
    id,
    result: {
      previewMs: round(previewMs),
      editableMs: round(editableMs),
      stages: stageTimings(),
    },
  };
}

function canvasTarget(stage: Stage): Element {
  return stage.content.querySelector('canvas') ?? stage.content;
}

/** One frame per input: dispatch, then wait for the frame that shows it. */
async function measureInputs(
  count: number,
  dispatch: (index: number) => void,
): Promise<number[]> {
  const samples: number[] = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    dispatch(i);
    samples.push((await afterPaint()) - start);
  }
  return samples;
}

/** Continuous input: one event per frame, measuring the frame interval. */
async function measureFrames(
  count: number,
  dispatch: (index: number) => void,
): Promise<number[]> {
  const samples: number[] = [];
  let last = await nextFrame();
  for (let i = 0; i < count; i++) {
    dispatch(i);
    const now = await nextFrame();
    samples.push(now - last);
    last = now;
  }
  return samples;
}

async function measureDrag(stage: Stage, id: string, count: number) {
  const from = layerCentre(stage, id, DRAG_LAYER_ID);
  const target = canvasTarget(stage);
  const send = (type: string, x: number, y: number, buttons: number) =>
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: 0,
        buttons,
        view: window,
      }),
    );
  const position = () => {
    const board = projectStore.getState().projects[id].artboards[0];
    const { x, y } = board.layers.find((l) => l.id === DRAG_LAYER_ID)!;
    return `${x},${y}`;
  };
  const before = position();
  send('mousemove', from.x, from.y, 0);
  send('mousedown', from.x, from.y, 1);
  await afterPaint();
  let x = from.x;
  let y = from.y;
  const samples = await measureInputs(count, (i) => {
    const angle = (i / 20) * Math.PI * 2;
    x = from.x + 20 + Math.cos(angle) * 40;
    y = from.y + Math.sin(angle) * 40;
    send('mousemove', x, y, 1);
  });
  const start = performance.now();
  send('mouseup', x, y, 0);
  const dropMs = (await afterPaint()) - start;
  if (position() === before)
    throw new Error('The benchmark drag did not move the layer.');
  return { samples, dropMs };
}

async function measureTyping(count: number): Promise<number[]> {
  selectionStore.getState().selectOne(TEXT_LAYER_ID);
  await afterPaint();
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  );
  const area = await waitFor('the text editor', () =>
    document.activeElement instanceof HTMLTextAreaElement
      ? document.activeElement
      : null,
  );
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )!.set!;
  const samples = await measureInputs(count, (i) => {
    setValue.call(area, `Headline ${'abcdefghij'.slice(0, (i % 10) + 1)}`);
    area.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  area.blur();
  await afterPaint();
  return samples;
}

function heapBytes(): number | null {
  const memory = (
    performance as Performance & { memory?: { usedJSHeapSize: number } }
  ).memory;
  return memory ? memory.usedJSHeapSize : null;
}

/** Open, edit and close the document, then count the decoded photos that are
 * still reachable after a forced collection. */
async function measureMemory(file: File, cycles: number) {
  const gc = (globalThis as { gc?: () => void }).gc;
  const refs: { ref: WeakRef<Photo>; bytes: number }[] = [];
  const retained: number[] = [];
  const heap: number[] = [];
  for (let i = 0; i < cycles; i++) {
    const { id } = await openFixture(file);
    for (const image of loadedImages(editorStage()!))
      refs.push({
        ref: new WeakRef(image),
        bytes: photoBytes(image),
      });
    selectionStore.getState().selectOne(DRAG_LAYER_ID);
    nudgeSelectedLayers(id, 1, 0);
    await afterPaint();
    await closeProject(id);
    // Two rounds, because a WeakRef stays strong until its task has ended.
    for (let round = 0; round < 2; round++) {
      await sleep(250);
      gc?.();
    }
    await sleep(0);
    retained.push(
      refs.reduce((n, { ref, bytes }) => (ref.deref() ? n + bytes : n), 0),
    );
    const used = heapBytes();
    if (used !== null) heap.push(used);
    await deleteProject(id);
  }
  return {
    retainedDecodedBytes: gc ? retained : null,
    heapBytesAfterClose: heap.length ? heap : null,
  };
}

async function measureExport(id: string, limit: number) {
  const project = projectStore.getState().projects[id];
  const jobs = project.contentLocales.flatMap((locale) =>
    project.artboards.map((artboard) => ({ artboard, locale })),
  );
  // A single-board document repeats its board so throughput has a sample.
  const files =
    jobs.length > 1 ? Math.min(limit, jobs.length) : Math.min(limit, 5);
  const start = performance.now();
  for (let i = 0; i < files; i++) {
    const { artboard, locale } = jobs[i % jobs.length];
    await exportArtboardRaster({
      artboard,
      locale,
      format: 'png',
      pixelRatio: 1,
      transparent: false,
    });
  }
  const elapsedMs = performance.now() - start;
  return {
    files,
    elapsedMs: round(elapsedMs),
    filesPerMinute: round((files / elapsedMs) * 60_000),
  };
}

async function measurePlayback(id: string) {
  const board = projectStore.getState().projects[id].artboards[0];
  if (!board.timing) return null;
  selectionStore.getState().clearSelection();
  workspaceStore.getState().setMode(id, 'animate');
  await waitFor(
    'the timeline',
    () =>
      animationPlaybackStore.getState().durationMs === board.timing!.duration,
  );
  await sleep(300);
  animationPlaybackStore.getState().play();
  await nextFrame();
  const samples: number[] = [];
  let last = await nextFrame();
  const start = last;
  while (last - start < Math.min(board.timing.duration, 9_000)) {
    const now = await nextFrame();
    samples.push(now - last);
    last = now;
  }
  if (animationPlaybackStore.getState().timeMs === 0)
    throw new Error('The benchmark playback did not start.');
  animationPlaybackStore.getState().stopAndReset();
  workspaceStore.getState().setMode(id, 'design');
  await afterPaint();
  return {
    frames: summarize(samples),
    fps: round((samples.length / (last - start)) * 1000),
  };
}

function environment(): Record<string, string | number> {
  return {
    userAgent: navigator.userAgent,
    cores: navigator.hardwareConcurrency,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    devicePixelRatio: window.devicePixelRatio,
  };
}

/** Open one fixture and stop. For cold opens: use a new page each time. */
export async function openOnly(
  file: File,
): Promise<{ launchMs: number; usableAtEpochMs: number; open: OpenResult }> {
  const started = await waitFor('the app window', () => launch);
  const { result } = await openFixture(file);
  return {
    launchMs: round(started.ms),
    usableAtEpochMs: started.epoch,
    open: result,
  };
}

export async function runFixture(
  fixture: FixtureId,
  file: File,
  options: RunOptions,
): Promise<FixtureResult> {
  await waitFor('the app window', () => launch);
  step('open');
  const { id, result: open } = await openFixture(file);
  const stage = editorStage()!;
  const project = projectStore.getState().projects[id];
  const timings: Record<string, Summary> = {};
  const { interactions } = options;

  useUiStore.getState().setViewport({ zoom: 1, pan: { x: 0, y: 0 } }, false);
  await afterPaint();

  step('drag');
  const drag = await measureDrag(stage, id, interactions);
  timings.dragInputToPaint = summarize(drag.samples);
  timings.dragDrop = summarize([drag.dropMs]);

  const box = stage.container().getBoundingClientRect();
  const wheel = (init: WheelEventInit) =>
    canvasTarget(stage).dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
        ...init,
      }),
    );
  // Shift always pans and Ctrl always zooms, whatever device is guessed.
  const direction = (i: number) => (Math.floor(i / 10) % 2 ? -1 : 1);
  step('pan and zoom');
  timings.panFrame = summarize(
    await measureFrames(interactions, (i) =>
      wheel({ deltaX: 8 * direction(i), deltaY: 1, shiftKey: true }),
    ),
  );
  timings.zoomFrame = summarize(
    await measureFrames(interactions, (i) =>
      wheel({ deltaY: 4 * direction(i), ctrlKey: true }),
    ),
  );

  step('type');
  timings.typeInputToPaint = summarize(await measureTyping(interactions));

  selectionStore.getState().selectOne(DRAG_LAYER_ID);
  await afterPaint();
  step('edit, undo and redo');
  const steps = options.undoSteps;
  timings.editToPaint = summarize(
    await measureInputs(steps, () => nudgeSelectedLayers(id, 1, 0)),
  );
  timings.undoToPaint = summarize(
    await measureInputs(steps, () => undoProject(id)),
  );
  timings.redoToPaint = summarize(
    await measureInputs(steps, () => redoProject(id)),
  );

  step('save');
  let start = performance.now();
  await saveProject(id);
  const saveMs = round(performance.now() - start);
  step('serialize');
  start = performance.now();
  await buildCalqoFileText(projectStore.getState().projects[id] ?? project);
  const serializeMs = round(performance.now() - start);

  step('export');
  const exportPng = await measureExport(id, options.exports);
  step('playback');
  const playback = await measurePlayback(id);
  await closeProject(id);
  await deleteProject(id);
  step('memory');
  const memory = await measureMemory(file, options.memoryCycles);

  return {
    fixture,
    fixtureVersion: FIXTURE_VERSION,
    environment: environment(),
    launchMs: launch && round(launch.ms),
    usableAtEpochMs: launch && launch.epoch,
    open,
    timings,
    saveMs,
    serializeMs,
    exportPng,
    playback,
    memory,
  };
}

/** Render the first artboard for comparison with the committed references. */
export async function renderReference(
  file: File,
  width: number,
): Promise<string> {
  await waitFor('the app window', () => launch);
  const { id } = await openFixture(file);
  const artboard = projectStore.getState().projects[id].artboards[0];
  const blob = await exportArtboardRaster({
    artboard,
    locale: projectStore.getState().projects[id].activeContentLocale,
    format: 'png',
    pixelRatio: width / artboard.width,
    transparent: false,
  });
  await closeProject(id);
  await deleteProject(id);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

/** Mean difference per channel (0–255) between two PNG data URLs. */
export async function pixelDifference(a: string, b: string): Promise<number> {
  const read = async (url: string) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const [left, right] = await Promise.all([read(a), read(b)]);
  if (left.length !== right.length) return 255;
  let sum = 0;
  for (let i = 0; i < left.length; i++) sum += Math.abs(left[i] - right[i]);
  return round(sum / left.length);
}
