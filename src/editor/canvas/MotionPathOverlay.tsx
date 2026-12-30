import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CalqoArtboard, CalqoLayer } from '@/lib/schema';
import { useAnimationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { setLayerMotionPosePosition } from '@/editor/commands/projectCommands';
import {
  hasMotionKeyframeAt,
  setMotionPosePosition,
} from '@/editor/animation/keyframes';
import { parentGroups } from '@/editor/utils/layers';
import {
  motionPathModel,
  posedOutline,
  type Point,
} from '@/editor/animation/motionPath';

interface DragState {
  pointerId: number;
  index: number;
  time: number;
  originX: number;
  originY: number;
  startDx: number;
  startDy: number;
  dx: number;
  dy: number;
}

/**
 * The selected pose's position path on the canvas (roadmap 1.2, Phase 1 §2).
 * Shows the sampled centre path, a ghost of the previous and next poses, and
 * a handle per pose. Dragging a handle changes only that pose's position: the
 * base layout and the pose's rotation, scale and opacity are preserved. The
 * drag is one undoable edit; Escape cancels it.
 */
export function MotionPathOverlay({
  projectId,
  artboard,
  layer,
  x,
  y,
  zoom,
}: {
  projectId: string;
  artboard: CalqoArtboard;
  layer: CalqoLayer | null | undefined;
  x: number;
  y: number;
  zoom: number;
}) {
  const { t } = useTranslation('editor');
  const timeMs = useAnimationPlaybackStore((s) => s.timeMs);
  const status = useAnimationPlaybackStore((s) => s.status);
  const seek = useAnimationPlaybackStore((s) => s.seek);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const sceneDuration = artboard.timing?.duration ?? 5000;

  // While dragging, preview the edited motion so the whole path follows.
  const animation = useMemo(() => {
    if (!layer) return undefined;
    if (!drag) return layer.animation;
    return (
      setMotionPosePosition(
        layer.animation,
        sceneDuration,
        drag.time,
        drag.dx,
        drag.dy,
      ) ?? layer.animation
    );
  }, [layer, drag, sceneDuration]);

  const model = useMemo(
    () => (layer ? motionPathModel(layer, animation, sceneDuration) : null),
    [layer, animation, sceneDuration],
  );

  useEffect(() => {
    if (!drag) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setDrag(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [drag]);

  if (!layer || !model || status === 'playing') return null;
  const onPose = hasMotionKeyframeAt(layer.animation, sceneDuration, timeMs);
  if (!onPose && !drag) return null;

  const current = drag
    ? model.poses[drag.index]
    : model.poses.find((pose) => pose.time === Math.round(timeMs));
  if (!current) return null;
  const previous = model.poses[current.index - 1];
  const next = model.poses[current.index + 1];

  // Inside a group the path is in the group's own coordinates.
  const groups = parentGroups(artboard.layers, layer.id);
  const turned = groups.reduce((sum, group) => sum + group.rotation, 0);
  const place = (p: Point) =>
    groups.reduceRight((at, group) => {
      const turn = rotated(at, group.rotation);
      return { x: group.x + turn.x, y: group.y + turn.y };
    }, p);
  const sx = (p: Point) => x + place(p).x * zoom;
  const sy = (p: Point) => y + place(p).y * zoom;
  const polyline = (points: Point[]) =>
    points.map((p) => `${sx(p)},${sy(p)}`).join(' ');

  const onPointerDown = (event: React.PointerEvent, index: number) => {
    if (event.button !== 0 || !model) return;
    event.stopPropagation();
    event.preventDefault();
    const pose = model.poses[index];
    useAnimationPlaybackStore.getState().pause();
    if (pose.time !== Math.round(timeMs)) seek(pose.time);
    capturePointer(event);
    setDrag({
      pointerId: event.pointerId,
      index,
      time: pose.time,
      originX: event.clientX,
      originY: event.clientY,
      startDx: pose.pose.dx,
      startDy: pose.pose.dy,
      dx: pose.pose.dx,
      dy: pose.pose.dy,
    });
  };
  const onPointerMove = (event: React.PointerEvent) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const moved = rotated(
      {
        x: (event.clientX - state.originX) / zoom,
        y: (event.clientY - state.originY) / zoom,
      },
      -turned,
    );
    setDrag({
      ...state,
      dx: state.startDx + moved.x,
      dy: state.startDy + moved.y,
    });
  };
  const onPointerUp = (event: React.PointerEvent) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    setDrag(null);
    if (
      Math.abs(state.dx - state.startDx) > 0.01 ||
      Math.abs(state.dy - state.startDy) > 0.01
    ) {
      setLayerMotionPosePosition(
        projectId,
        layer.id,
        state.time,
        state.dx,
        state.dy,
      );
    }
  };

  const ghost = (pose: typeof current | undefined, key: string) =>
    pose ? (
      <polygon
        key={key}
        points={polyline(posedOutline(layer, pose.pose))}
        fill="none"
        stroke="#007AFF"
        strokeOpacity={0.45}
        strokeDasharray="4 3"
        strokeWidth={1}
      />
    ) : null;

  return (
    <svg
      className="pointer-events-none absolute inset-0 z-[5] h-full w-full overflow-visible"
      aria-label={t('animate.path.label', { name: layer.name })}
      role="group"
    >
      {ghost(previous, 'prev')}
      {ghost(next, 'next')}
      {drag && (
        <polygon
          points={polyline(posedOutline(layer, current.pose))}
          fill="rgba(0,122,255,0.08)"
          stroke="#007AFF"
          strokeWidth={1.5}
        />
      )}
      <polyline
        points={polyline(model.samples)}
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity={0.9}
        strokeWidth={3}
      />
      <polyline
        points={polyline(model.samples)}
        fill="none"
        stroke="#007AFF"
        strokeWidth={1.5}
      />
      {model.poses.map((pose) => {
        const active = pose.index === current.index;
        return (
          <circle
            key={pose.index}
            role="button"
            aria-label={t('animate.path.point', {
              time: (pose.time / 1000).toFixed(2),
            })}
            cx={sx(pose.center)}
            cy={sy(pose.center)}
            r={active ? 7 : 5}
            fill={active ? '#007AFF' : '#FFFFFF'}
            stroke="#007AFF"
            strokeWidth={1.5}
            className="pointer-events-auto cursor-move touch-none"
            onPointerDown={(event) => onPointerDown(event, pose.index)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
          />
        );
      })}
    </svg>
  );
}

function rotated(p: Point, degrees: number): Point {
  if (!degrees) return p;
  const cos = Math.cos((degrees * Math.PI) / 180);
  const sin = Math.sin((degrees * Math.PI) / 180);
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

/** Capture the pointer for a drag; harmless when the pointer is not active
 * (synthetic events, a pointer released before the handler ran). */
function capturePointer(event: React.PointerEvent): void {
  try {
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  } catch {
    /* capture is an optimisation only */
  }
}
