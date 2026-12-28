import { useEffect, useMemo, useRef } from 'react';
import type Konva from 'konva';
import type {
  CalqoArtboard,
  CalqoLayer,
  CalqoProject,
  Camera,
  LayerAnimation,
} from '@/lib/schema';
import {
  useAnimationPlaybackStore,
  type PreviewPreset,
} from '@/lib/state/animationPlaybackStore';
import { compileClipCached } from './compiler';
import { canvasTextMetrics } from '@/editor/typography/richText';
import { LivePlayer } from '@/editor/rendering/livePlayer';
import { previewFrameDue } from './previewRate';
import { playbackTime } from './timeline';
import type { NodeRegistry } from '@/editor/canvas/LayerRenderer';

type WrapperRegistry = Map<string, Konva.Group>;

/** Merge transient previews into an artboard clone so they compile on top of
 * the committed animation without touching the document or history (§6.5). */
function artboardWithPreview(
  artboard: CalqoArtboard,
  preview: PreviewPreset | null,
  previewAnimations: Record<string, LayerAnimation | null> | null = null,
  previewCamera?: Camera,
): CalqoArtboard {
  if (!preview && !previewAnimations) return artboard;
  const clone = structuredClone(artboard);
  if (previewCamera) clone.camera = previewCamera;
  if (previewAnimations) {
    const replace = (layers: CalqoLayer[]) => {
      for (const layer of layers) {
        if (Object.prototype.hasOwnProperty.call(previewAnimations, layer.id)) {
          const next = previewAnimations[layer.id];
          if (next) layer.animation = structuredClone(next);
          else delete layer.animation;
        }
        if (layer.type === 'group') replace(layer.children);
      }
    };
    replace(clone.layers);
  }
  if (!preview) return clone;
  const apply = (layers: CalqoLayer[]): boolean => {
    for (const layer of layers) {
      if (layer.id === preview.layerId) {
        const base =
          layer.animation?.mode === 'preset'
            ? { ...layer.animation }
            : { mode: 'preset' as const };
        base[preview.slot] = preview.instance;
        layer.animation = base;
        return true;
      }
      if (layer.type === 'group' && apply(layer.children)) return true;
    }
    return false;
  };
  apply(clone.layers);
  return clone;
}

interface UseAnimationPlaybackArgs {
  project: CalqoProject;
  artboard: CalqoArtboard;
  /** Only drives wrappers when true (Animate mode on the desktop shell). */
  enabled: boolean;
  nodeRefs: React.MutableRefObject<NodeRegistry>;
  wrapperRefs: React.MutableRefObject<WrapperRegistry>;
  stageRef: React.RefObject<Konva.Stage | null>;
}

/**
 * Drives the live Konva wrapper nodes from the pure evaluator
 * (docs/calqo-animation-extension-plan.md §6.2). Writes overrides **only to
 * wrapper groups** — never to base nodes — so React re-renders and playback
 * never fight over the same attributes. When disabled (Design mode) every
 * wrapper is reset to identity, so static editing is untouched.
 *
 * Runs its own RAF loop while playing; it does not push a store update every
 * frame — only a throttled `reportTime` so the transport can render without a
 * 60 fps React storm.
 */
export function useAnimationPlayback({
  project,
  artboard,
  enabled,
  nodeRefs,
  wrapperRefs,
  stageRef,
}: UseAnimationPlaybackArgs): void {
  const status = useAnimationPlaybackStore((s) => s.status);
  // The playhead is read imperatively (see `seekEpoch` in the store): subscribing
  // to `timeMs` would re-render the whole stage — and re-run the effect below,
  // re-anchoring the loop — on each ~20 Hz time report from our own
  // RAF loop, which is what made text reveals flicker in the editor preview.
  const seekEpoch = useAnimationPlaybackStore((s) => s.seekEpoch);
  const preview = useAnimationPlaybackStore((s) => s.preview);
  const previewAnimations = useAnimationPlaybackStore((s) => s.previewAnimations);
  const previewScene = useAnimationPlaybackStore((s) => s.previewScene);
  const loopRange = useAnimationPlaybackStore((s) => s.loopRange);
  const bind = useAnimationPlaybackStore((s) => s.bind);
  const stopAndReset = useAnimationPlaybackStore((s) => s.stopAndReset);
  const reportTime = useAnimationPlaybackStore((s) => s.reportTime);

  const rafRef = useRef<number | null>(null);
  const player = useMemo(
    () => new LivePlayer(() => stageRef.current?.batchDraw()),
    [stageRef],
  );
  useEffect(() => () => player.reset(), [player]);
  // Previews are part of the scene, so scrubbing one does not build it again.
  const shown = useMemo(
    () =>
      artboardWithPreview(
        artboard,
        preview,
        previewAnimations,
        previewScene?.camera,
      ),
    [artboard, preview, previewAnimations, previewScene],
  );

  const locale = project.activeContentLocale;
  const fps = project.clipSettings?.fps ?? 30;
  const sceneDuration = artboard.timing?.duration ?? 5000;
  const loopFade =
    previewScene?.loopFade === undefined
      ? project.clipSettings?.loopFade
      : (previewScene.loopFade ?? undefined);

  // Bind the transport to this artboard; a context switch stops & rewinds.
  useEffect(() => {
    if (enabled) bind(project.id, artboard.id, sceneDuration);
  }, [enabled, project.id, artboard.id, sceneDuration, bind]);

  // Any context switch (tab/artboard/locale) or leaving Animate mode stops
  // playback and clears wrappers so handlers read base geometry (§6.2).
  useEffect(() => {
    if (!enabled) stopAndReset();
    return () => stopAndReset();
  }, [enabled, project.id, artboard.id, locale, stopAndReset]);

  useEffect(() => {
    const stage = stageRef.current;

    if (!enabled) {
      player.reset();
      stage?.batchDraw();
      return;
    }

    player.load({
      artboard: shown,
      clip: compileClipCached({
        projectId: project.id,
        artboard: shown,
        locale,
        fps,
        textMetrics: canvasTextMetrics(),
      }).clip,
      locale,
      wrappers: wrapperRefs.current,
      nodes: nodeRefs.current,
    });

    player.fadeIntoStart(loopFade);

    const draw = (tMs: number) => {
      player.draw(tMs);
      stage?.batchDraw();
    };

    const seekTime = useAnimationPlaybackStore.getState().timeMs;

    if (status !== 'playing') {
      // Paused / idle / preview: draw once at the current playhead.
      draw(preview ? Math.min(seekTime, sceneDuration) : seekTime);
      return;
    }

    // Playing: run a RAF loop from an origin anchored to the current playhead.
    const originPerf = performance.now();
    const originMs = loopRange
      ? playbackTime(seekTime, 0, sceneDuration, loopRange)
      : seekTime >= sceneDuration
        ? 0
        : seekTime;
    // Draw the anchor frame now. A freshly loaded scene is at rest (all text
    // revealed); waiting for the first RAF would let Konva paint that
    // settled state for a frame.
    draw(originMs);
    let lastReport = 0;
    let lastDraw = 0;
    const tick = () => {
      rafRef.current = requestAnimationFrame(tick);
      const elapsed = performance.now() - originPerf;
      if (!previewFrameDue(elapsed - lastDraw)) return;
      lastDraw = elapsed;
      // Loop continuously for live preview, inside the loop range when one is
      // set (exports never loop — §4.5).
      const tMs = playbackTime(originMs, elapsed, sceneDuration, loopRange);
      draw(tMs);
      // Throttle the store update (~20 Hz) so the transport re-renders cheaply.
      if (elapsed - lastReport > 50) {
        lastReport = elapsed;
        reportTime(tMs);
      }
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
    // A seek (or play/stop/bind) bumps `seekEpoch`, which re-runs this effect and
    // re-anchors the RAF origin to the playhead read once at that moment. Time
    // reports from the loop itself do not, so the loop runs uninterrupted.
  }, [
    enabled,
    status,
    seekEpoch,
    preview,
    shown,
    player,
    loopRange,
    loopFade,
    project.id,
    locale,
    fps,
    sceneDuration,
    nodeRefs,
    wrapperRefs,
    stageRef,
    reportTime,
  ]);
}
