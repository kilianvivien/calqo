import type { CalqoLayer, LayerAnimation } from '@/lib/schema';
import {
  isEditableMotion,
  motionKeyframeTimes,
  motionPoseAt,
  motionPoseAtIndex,
  type MotionPose,
} from './keyframes';

/**
 * Geometry for the on-canvas motion path (roadmap 1.2, Phase 1 §2). Pure, in
 * artboard coordinates, and composed exactly like the live wrapper node: the
 * base layer rotates about its top-left corner, then the wrapper scales and
 * rotates about the unrotated box centre and translates by `dx/dy`.
 */

export interface Point {
  x: number;
  y: number;
}

function rotate(point: Point, origin: Point, degrees: number): Point {
  if (!degrees) return point;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  return {
    x: origin.x + dx * cos - dy * sin,
    y: origin.y + dx * sin + dy * cos,
  };
}

/** Apply a wrapper pose to a point already in base-layer artboard space. */
export function applyPose(
  point: Point,
  layer: Pick<CalqoLayer, 'x' | 'y' | 'w' | 'h'>,
  pose: MotionPose,
): Point {
  const cx = layer.x + layer.w / 2;
  const cy = layer.y + layer.h / 2;
  const scaled = {
    x: cx + (point.x - cx) * pose.scaleX,
    y: cy + (point.y - cy) * pose.scaleY,
  };
  const turned = rotate(scaled, { x: cx, y: cy }, pose.rotation);
  return { x: turned.x + pose.dx, y: turned.y + pose.dy };
}

/** The four corners of a layer, posed, in artboard coordinates. */
export function posedOutline(
  layer: Pick<CalqoLayer, 'x' | 'y' | 'w' | 'h' | 'rotation'>,
  pose: MotionPose,
): Point[] {
  const origin = { x: layer.x, y: layer.y };
  return [
    { x: layer.x, y: layer.y },
    { x: layer.x + layer.w, y: layer.y },
    { x: layer.x + layer.w, y: layer.y + layer.h },
    { x: layer.x, y: layer.y + layer.h },
  ].map((corner) =>
    applyPose(rotate(corner, origin, layer.rotation), layer, pose),
  );
}

/** Visual centre of the posed layer. */
export function posedCenter(
  layer: Pick<CalqoLayer, 'x' | 'y' | 'w' | 'h' | 'rotation'>,
  pose: MotionPose,
): Point {
  const centre = rotate(
    { x: layer.x + layer.w / 2, y: layer.y + layer.h / 2 },
    { x: layer.x, y: layer.y },
    layer.rotation,
  );
  return applyPose(centre, layer, pose);
}

export interface MotionPathModel {
  /** Sampled centre positions across the scene. */
  samples: Point[];
  /** One entry per stored pose. */
  poses: Array<{
    index: number;
    time: number;
    pose: MotionPose;
    center: Point;
  }>;
}

/** Sample the centre path and collect the stored poses of a compact motion. */
export function motionPathModel(
  layer: CalqoLayer,
  animation: LayerAnimation | undefined,
  sceneDuration: number,
  sampleStepMs = 1000 / 30,
): MotionPathModel | null {
  if (!isEditableMotion(animation, sceneDuration)) return null;
  const samples: Point[] = [];
  const step = Math.max(sampleStepMs, sceneDuration / 400);
  for (let time = 0; time < sceneDuration; time += step) {
    samples.push(
      posedCenter(layer, motionPoseAt(animation, sceneDuration, time)),
    );
  }
  samples.push(
    posedCenter(layer, motionPoseAt(animation, sceneDuration, sceneDuration)),
  );
  const poses = motionKeyframeTimes(animation, sceneDuration).map(
    (time, index) => {
      const pose = motionPoseAtIndex(animation, index);
      return { index, time, pose, center: posedCenter(layer, pose) };
    },
  );
  return { samples, poses };
}
