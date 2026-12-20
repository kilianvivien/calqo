import { afterEach, describe, expect, it } from 'vitest';
import {
  applyLayerAnimations,
  createShapeLayer,
  redoProject,
  setLayerPreset,
  undoProject,
} from '@/editor/commands/projectCommands';
import { defaultPresetInstance } from '@/editor/animation/validate';
import {
  createEditableMotion,
  upsertMotionKeyframe,
} from '@/editor/animation/keyframes';
import {
  buildTimelineRows,
  itemKey,
  layerStartTime,
  moveDeltaRange,
  playbackTime,
  planStagger,
  planTimelineMove,
  seamLoopRange,
  snapDelta,
  stepFrame,
} from '@/editor/animation/timeline';
import { findLayerInArtboard } from '@/editor/utils/layers';
import { invalidateClipCache } from '@/editor/animation/compiler';
import {
  createDefaultProject,
  type CalqoArtboard,
  type CalqoProject,
} from '@/lib/schema';
import { historyStore } from '@/lib/state/historyStore';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { animationPlaybackStore } from '@/lib/state/animationPlaybackStore';

function setup(count = 3): { project: CalqoProject; ids: string[] } {
  const project = createDefaultProject();
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const layer = createShapeLayer('rect', 10 + i * 120, 20 + i * 40, 100, 80);
    layer.name = `Layer ${i + 1}`;
    project.artboards[0].layers.push(layer);
    ids.push(layer.id);
  }
  project.artboards[0].timing = { duration: 5000 };
  projectStore.getState().upsertProject(project);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
  for (const id of ids) {
    selectionStore.getState().selectOne(id);
    setLayerPreset(project.id, id, 'enter', defaultPresetInstance('fade'));
  }
  historyStore.setState({ histories: {} });
  return { project, ids };
}

function board(projectId: string): CalqoArtboard {
  return projectStore.getState().projects[projectId].artboards[0];
}

function starts(projectId: string, ids: string[]): Array<number | null> {
  const artboard = board(projectId);
  return ids.map((id) =>
    layerStartTime(findLayerInArtboard(artboard, id)!, 5000),
  );
}

describe('timeline model', () => {
  afterEach(() => {
    projectStore.setState({ projects: {}, saveState: {} });
    historyStore.setState({ histories: {} });
    selectionStore.setState({
      activeArtboardId: null,
      selectedLayerIds: [],
      hoveredLayerId: null,
    });
    animationPlaybackStore.getState().stopAndReset();
    invalidateClipCache();
  });

  it('lists rows top of the stack first with their preset bars', () => {
    const { project, ids } = setup();
    const rows = buildTimelineRows(board(project.id));
    expect(rows.map((row) => row.layerId)).toEqual([...ids].reverse());
    expect(rows[0].items).toMatchObject([
      { kind: 'enter', start: 0, end: 500, movable: true },
    ]);
  });

  it('staggers by 150 ms, shifts by 500 ms as one unit and survives undo/redo', () => {
    const { project, ids } = setup();
    const stagger = planStagger(board(project.id), ids, {
      order: 'left-right',
      interval: 150,
    });
    expect(stagger.overflow).toBe(false);
    expect(stagger.entries.map((entry) => entry.to)).toEqual([0, 150, 300]);
    expect(applyLayerAnimations(project.id, stagger.animations).ok).toBe(true);
    expect(starts(project.id, ids)).toEqual([0, 150, 300]);

    const keys = ids.map((id) => itemKey(id, 'enter'));
    const move = planTimelineMove(board(project.id), keys, 500);
    expect(move.delta).toBe(500);
    expect(applyLayerAnimations(project.id, move.animations).ok).toBe(true);
    expect(starts(project.id, ids)).toEqual([500, 650, 800]);

    // Two edits, two undo steps — each restores every affected layer.
    expect(historyStore.getState().histories[project.id].past).toHaveLength(2);
    undoProject(project.id);
    expect(starts(project.id, ids)).toEqual([0, 150, 300]);
    redoProject(project.id);
    expect(starts(project.id, ids)).toEqual([500, 650, 800]);
  });

  it('stops a group move at the scene bounds', () => {
    const { project, ids } = setup();
    const keys = ids.map((id) => itemKey(id, 'enter'));
    const range = moveDeltaRange(board(project.id), keys);
    expect(range).toEqual({ min: 0, max: 4500 });
    expect(planTimelineMove(board(project.id), keys, 9000).delta).toBe(4500);
    expect(planTimelineMove(board(project.id), keys, -200).delta).toBe(0);
  });

  it('stops an enter bar at its own exit', () => {
    const { project, ids } = setup(1);
    setLayerPreset(project.id, ids[0], 'exit', {
      ...defaultPresetInstance('fade'),
      duration: 1000,
    });
    const range = moveDeltaRange(board(project.id), [itemKey(ids[0], 'enter')]);
    expect(range.max).toBe(3500);
  });

  it('snaps the moving edge to the playhead', () => {
    const { project, ids } = setup();
    const snap = snapDelta(
      board(project.id),
      [itemKey(ids[0], 'enter')],
      1190,
      {
        playheadMs: 1200,
        thresholdMs: 40,
      },
    );
    expect(snap).toEqual({ delta: 1200, target: 1200 });
    const free = snapDelta(
      board(project.id),
      [itemKey(ids[0], 'enter')],
      1100,
      {
        playheadMs: 1200,
        thresholdMs: 40,
      },
    );
    expect(free.target).toBeNull();
  });

  it('moves poses without crossing their neighbours', () => {
    const { project, ids } = setup(1);
    let motion = createEditableMotion(5000);
    motion = upsertMotionKeyframe(motion, 5000, 1000, {
      dx: 40,
      dy: 0,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      opacity: 1,
    });
    motion = upsertMotionKeyframe(motion, 5000, 2000, {
      dx: 80,
      dy: 0,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      opacity: 1,
    });
    applyLayerAnimations(project.id, new Map([[ids[0], motion]]));
    const key = itemKey(ids[0], 'pose', 1000);
    expect(moveDeltaRange(board(project.id), [key])).toEqual({
      min: -990,
      max: 990,
    });
    const plan = planTimelineMove(board(project.id), [key], 5000);
    expect(plan.delta).toBe(990);
    expect(plan.keys).toEqual([itemKey(ids[0], 'pose', 1990)]);
    expect(applyLayerAnimations(project.id, plan.animations).ok).toBe(true);
  });

  it('flags a stagger that overflows the scene before applying', () => {
    const { project, ids } = setup();
    const plan = planStagger(board(project.id), ids, {
      order: 'stack',
      interval: 3000,
    });
    expect(plan.overflow).toBe(true);
    expect(plan.entries.filter((entry) => entry.overflow)).toHaveLength(1);
  });

  it('skips layers without animation when staggering', () => {
    const { project, ids } = setup(2);
    const extra = createShapeLayer('rect', 0, 0, 10, 10);
    projectStore.getState().patchProject(project.id, (draft) => {
      draft.artboards[0].layers.push(extra);
    });
    const plan = planStagger(board(project.id), [...ids, extra.id], {
      order: 'stack',
      interval: 100,
    });
    expect(plan.skipped).toEqual([extra.id]);
    expect(plan.entries).toHaveLength(2);
  });
});

describe('timeline playback helpers', () => {
  it('loops the whole scene without a range', () => {
    expect(playbackTime(4000, 1500, 5000, null)).toBe(500);
  });

  it('cycles inside a loop range and jumps in when outside it', () => {
    const range = { start: 1000, end: 2000 };
    expect(playbackTime(1500, 400, 5000, range)).toBe(1900);
    expect(playbackTime(1500, 600, 5000, range)).toBe(1100);
    expect(playbackTime(4000, 0, 5000, range)).toBe(1000);
  });

  it('wraps a seam range across the scene boundary', () => {
    const range = seamLoopRange(5000);
    expect(range).toEqual({ start: 4000, end: 1000 });
    expect(playbackTime(4000, 500, 5000, range)).toBe(4500);
    expect(playbackTime(4000, 1500, 5000, range)).toBe(500);
    expect(playbackTime(4000, 2000, 5000, range)).toBe(4000);
  });

  it('steps on the frame grid', () => {
    expect(stepFrame(0, 30, 1, 5000)).toBe(33);
    expect(stepFrame(1010, 30, -1, 5000)).toBe(967);
    expect(stepFrame(4990, 30, 5, 5000)).toBe(5000);
  });
});
