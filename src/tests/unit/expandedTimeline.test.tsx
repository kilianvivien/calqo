import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AnimationTransport } from '@/app/shell/animation/AnimationTransport';
import { createDefaultProject, type CalqoProject } from '@/lib/schema';
import {
  createShapeLayer,
  setLayerPreset,
  setLayerPropertyKeyframe,
  undoProject,
} from '@/editor/commands/projectCommands';
import { defaultPresetInstance } from '@/editor/animation/validate';
import { findLayerInArtboard } from '@/editor/utils/layers';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { historyStore } from '@/lib/state/historyStore';
import { animationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { timelineStore } from '@/lib/state/timelineStore';

function setup(): { project: CalqoProject; ids: string[] } {
  const project = createDefaultProject();
  const ids: string[] = [];
  for (const name of ['Headline', 'Photo', 'Button']) {
    const layer = createShapeLayer('rect', ids.length * 200, 0, 100, 100);
    layer.name = name;
    project.artboards[0].layers.push(layer);
    ids.push(layer.id);
  }
  project.artboards[0].timing = { duration: 5000 };
  projectStore.getState().upsertProject(project);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
  useWorkspaceStore.setState({
    openTabIds: [project.id],
    activeProjectId: project.id,
    modeByProject: { [project.id]: 'animate' },
  });
  for (const id of ids)
    setLayerPreset(project.id, id, 'enter', defaultPresetInstance('fade'));
  historyStore.setState({ histories: {} });
  animationPlaybackStore
    .getState()
    .bind(project.id, project.artboards[0].id, 5000);
  timelineStore.setState({
    expanded: true,
    selectedKeys: [],
    pxPerSecond: 100,
  });
  return { project, ids };
}

function enterDelay(projectId: string, id: string): number | undefined {
  const layer = findLayerInArtboard(
    projectStore.getState().projects[projectId].artboards[0],
    id,
  );
  return layer?.animation?.mode === 'preset'
    ? layer.animation.enter?.delay
    : undefined;
}

describe('expanded timeline', () => {
  afterEach(() => {
    projectStore.setState({ projects: {}, saveState: {} });
    historyStore.setState({ histories: {} });
    selectionStore.setState({
      activeArtboardId: null,
      selectedLayerIds: [],
      hoveredLayerId: null,
    });
    useWorkspaceStore.setState({
      openTabIds: [],
      activeProjectId: null,
      modeByProject: {},
    });
    timelineStore.setState({
      expanded: false,
      selectedKeys: [],
      pxPerSecond: null,
      openLayers: [],
    });
    animationPlaybackStore.getState().stopAndReset();
  });

  it('selects the canvas layer from its row and nudges by one frame from the keyboard', async () => {
    const { project, ids } = setup();
    await act(async () => {
      render(<AnimationTransport />);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Headline' }));
    expect(selectionStore.getState().selectedLayerIds).toEqual([ids[0]]);
    fireEvent.keyDown(screen.getByRole('group', { name: 'Timeline' }), {
      key: 'ArrowRight',
    });
    expect(enterDelay(project.id, ids[0])).toBe(33);
    fireEvent.keyDown(screen.getByRole('group', { name: 'Timeline' }), {
      key: 'ArrowRight',
      shiftKey: true,
    });
    expect(enterDelay(project.id, ids[0])).toBe(366);
  });

  it('goes from item to item with the arrows and keeps the focus', async () => {
    const { project, ids } = setup();
    await act(async () => {
      render(<AnimationTransport />);
    });
    const group = screen.getByRole('group', { name: 'Timeline' });
    const press = (key: string) =>
      fireEvent.keyDown(document.activeElement ?? group, { key });
    group.focus();
    press('ArrowDown');
    expect(document.activeElement?.getAttribute('role')).toBe('gridcell');
    const first = document.activeElement;
    // Tab stops once in the whole list.
    expect(
      screen.getAllByRole('gridcell').filter((cell) => cell.tabIndex === 0),
    ).toEqual([first]);
    press('ArrowDown');
    expect(document.activeElement).not.toBe(first);
    press('ArrowUp');
    expect(document.activeElement).toBe(first);
    press('Enter');
    press('ArrowRight');
    const [moved] = selectionStore.getState().selectedLayerIds;
    expect(ids).toContain(moved);
    expect(enterDelay(project.id, moved)).toBe(33);
    expect(document.activeElement).toBe(first);
  });

  it('commits a drag as one undo step and Escape cancels it', async () => {
    const { project, ids } = setup();
    await act(async () => {
      render(<AnimationTransport />);
    });
    const bar = screen.getByRole('gridcell', { name: /Photo: Enter/ });
    // 100 px per second: 50 px is 500 ms. Option/Alt turns snapping off.
    fireEvent.pointerDown(bar, { button: 0, pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 50, altKey: true });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 50 });
    expect(enterDelay(project.id, ids[1])).toBe(0);

    fireEvent.pointerDown(bar, { button: 0, pointerId: 2, clientX: 0 });
    fireEvent.pointerMove(bar, { pointerId: 2, clientX: 50, altKey: true });
    expect(screen.getByRole('status').textContent).toContain('+500 ms');
    fireEvent.pointerUp(bar, { pointerId: 2, clientX: 50 });
    expect(enterDelay(project.id, ids[1])).toBe(500);
    expect(historyStore.getState().histories[project.id].past).toHaveLength(1);
    undoProject(project.id);
    expect(enterDelay(project.id, ids[1])).toBe(0);
  });

  it('staggers the selected layers with a live preview and applies once', async () => {
    const { project, ids } = setup();
    selectionStore.getState().setSelection(ids);
    await act(async () => {
      render(<AnimationTransport />);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Stagger' }));
    const dialog = screen.getByRole('dialog', { name: 'Stagger' });
    expect(dialog).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'left-right' },
    });
    fireEvent.change(screen.getByRole('spinbutton'), {
      target: { value: '150' },
    });
    expect(animationPlaybackStore.getState().previewAnimations).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(ids.map((id) => enterDelay(project.id, id))).toEqual([0, 150, 300]);
    expect(animationPlaybackStore.getState().previewAnimations).toBeNull();
    expect(historyStore.getState().histories[project.id].past).toHaveLength(1);
  });

  it('opens a layer into its properties and deletes one of their keyframes', async () => {
    const { project, ids } = setup();
    setLayerPropertyKeyframe(project.id, ids[0], 'blur', 2000, 10);
    setLayerPropertyKeyframe(project.id, ids[0], 'blur', 3000, 0);
    await act(async () => {
      render(<AnimationTransport />);
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Properties of Headline' }),
    );
    const key = screen.getByRole('gridcell', {
      name: 'Headline: Blur at 2.00s',
    });
    fireEvent.keyDown(key, { key: 'Enter' });
    fireEvent.keyDown(screen.getByRole('group', { name: 'Timeline' }), {
      key: 'Delete',
    });
    const layer = findLayerInArtboard(
      projectStore.getState().projects[project.id].artboards[0],
      ids[0],
    );
    expect(layer?.animation?.paint?.[0].keyframes).toHaveLength(2);

    // The diamond beside the name keeps the value at the playhead.
    act(() => animationPlaybackStore.getState().seek(1000));
    fireEvent.click(
      screen.getByRole('button', { name: 'Keyframe for Blur at the playhead' }),
    );
    expect(
      screen.getByRole('gridcell', { name: 'Headline: Blur at 1.00s' }),
    ).toBeTruthy();
  });
});
