import { afterEach, describe, expect, it } from 'vitest';
import {
  addLayerPropertyTrack,
  createShapeLayer,
  createTextLayer,
  deleteTimelineKeyframes,
  removeLayerPropertyTrack,
  setLayerPreset,
  setLayerPropertyEasing,
  setLayerPropertyKeyframe,
  undoProject,
} from '@/editor/commands/projectCommands';
import { compileClip, invalidateClipCache } from '@/editor/animation/compiler';
import {
  basicOutline,
  BASIC_SHAPES,
  matchOutlines,
  outlineOfLayer,
} from '@/editor/animation/morph';
import {
  mixColor,
  paintLayer,
  paintPropsFor,
  paintValuesAt,
  type PaintValues,
} from '@/editor/animation/paint';
import { buildTimelineRows, trackItemKey } from '@/editor/animation/timeline';
import { propertyTracks, propertyValueAt } from '@/editor/animation/tracks';
import { defaultPresetInstance } from '@/editor/animation/validate';
import { createClipFrames, type ClipTarget } from '@/editor/rendering/clipFrames';
import { paintMarkup, styleDeclarations } from '@/editor/export/paintCss';
import { findLayerInArtboard } from '@/editor/utils/layers';
import {
  createDefaultProject,
  safeImportProject,
  type CalqoLayer,
  type ShapeLayer,
} from '@/lib/schema';
import { historyStore } from '@/lib/state/historyStore';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';

const SCENE = 4000;

function open(layer: CalqoLayer) {
  const project = createDefaultProject();
  project.artboards[0].layers.push(layer);
  project.artboards[0].timing = { duration: SCENE };
  projectStore.getState().upsertProject(project);
  selectionStore.getState().setActiveArtboard(project.artboards[0].id);
  const artboard = () =>
    projectStore.getState().projects[project.id].artboards[0];
  return {
    id: project.id,
    artboard,
    layer: () => findLayerInArtboard(artboard(), layer.id)!,
  };
}

function rect(color = '#ff0000'): ShapeLayer {
  const layer = createShapeLayer('rect', 0, 0, 100, 80);
  layer.fill = { type: 'solid', color };
  return layer;
}

afterEach(() => {
  projectStore.setState({ projects: {}, saveState: {} });
  historyStore.setState({ histories: {} });
  invalidateClipCache();
});

describe('property tracks', () => {
  it('starts as designed and keeps the new value', () => {
    const base = rect();
    const doc = open(base);
    expect(
      setLayerPropertyKeyframe(doc.id, base.id, 'color', 2000, '#0000ff').ok,
    ).toBe(true);
    const at = (ms: number) => propertyValueAt(doc.layer(), 'color', SCENE, ms);
    expect(at(0)).toBe('#ff0000');
    expect(at(2000)).toBe('#0000ff');
    expect(at(SCENE)).toBe('#0000ff');
    undoProject(doc.id);
    expect(doc.layer().animation).toBeUndefined();
  });

  it('returns to the design after a first keyframe at the start', () => {
    const base = rect();
    const doc = open(base);
    setLayerPropertyKeyframe(doc.id, base.id, 'color', 0, '#0000ff');
    expect(propertyValueAt(doc.layer(), 'color', SCENE, 0)).toBe('#0000ff');
    expect(propertyValueAt(doc.layer(), 'color', SCENE, SCENE)).toBe('#ff0000');
  });

  it('lives beside presets, and leaves nothing behind when removed', () => {
    const base = rect();
    const doc = open(base);
    setLayerPreset(doc.id, base.id, 'enter', defaultPresetInstance('fade'));
    addLayerPropertyTrack(doc.id, base.id, 'corner-radius', 1000);
    expect(doc.layer().animation).toMatchObject({
      mode: 'preset',
      enter: { kind: 'fade' },
      paint: [{ prop: 'corner-radius' }],
    });
    removeLayerPropertyTrack(doc.id, base.id, 'corner-radius');
    expect(doc.layer().animation?.paint).toBeUndefined();
    expect(doc.layer().animation).toMatchObject({ enter: { kind: 'fade' } });
  });

  it('refuses a property the layer does not have', () => {
    const base = rect();
    const doc = open(base);
    expect(setLayerPropertyKeyframe(doc.id, base.id, 'letter-spacing', 0, 4)).toEqual(
      { ok: false, code: 'unsupported' },
    );
    expect(paintPropsFor(base)).not.toContain('photo-brightness');
    expect(paintPropsFor(createTextLayer(createDefaultProject(), 0, 0))).toContain(
      'letter-spacing',
    );
  });

  it('gives each property a timeline row whose keyframes can be deleted', () => {
    const base = rect();
    const doc = open(base);
    for (const [ms, color] of [[1000, '#00ff00'], [3000, '#0000ff']] as const)
      setLayerPropertyKeyframe(doc.id, base.id, 'color', ms, color);
    const row = buildTimelineRows(doc.artboard())[0];
    expect(row.tracks.map((track) => track.prop)).toEqual(['color']);
    expect(row.tracks[0].items.map((item) => item.start)).toEqual([0, 1000, 3000]);
    expect(
      setLayerPropertyEasing(doc.id, base.id, 'color', 1000, 'linear').ok,
    ).toBe(true);
    expect(
      deleteTimelineKeyframes(doc.id, [trackItemKey(base.id, 'color', 1000)]).ok,
    ).toBe(true);
    expect(
      propertyTracks(doc.layer().animation, SCENE)[0].keyframes.map((k) => k.time),
    ).toEqual([0, 3000]);
  });

  it('survives saving and opening', () => {
    const base = rect();
    const doc = open(base);
    setLayerPropertyKeyframe(doc.id, base.id, 'path', 2000, basicOutline('star'));
    setLayerPropertyKeyframe(doc.id, base.id, 'blur', 1000, 12);
    const saved = JSON.parse(
      JSON.stringify(projectStore.getState().projects[doc.id]),
    );
    const read = safeImportProject(saved);
    expect(read.ok).toBe(true);
    if (read.ok)
      expect(read.project.artboards[0].layers[0].animation?.paint).toEqual(
        doc.layer().animation?.paint,
      );
  });
});

describe('shape morphs', () => {
  it('matches the points of every pair of basic shapes', () => {
    for (const a of BASIC_SHAPES)
      for (const b of BASIC_SHAPES) {
        const match = matchOutlines([basicOutline(a)], basicOutline(b));
        expect('problem' in match).toBe(false);
        if (!('problem' in match))
          expect(match.paths[0]).toHaveLength(match.added.length);
      }
  });

  it('explains what cannot morph', () => {
    expect(outlineOfLayer(createShapeLayer('line', 0, 0, 100, 0))).toBeNull();
    const closed = basicOutline('rect');
    const open = closed.map(({ close: _close, ...node }) => node);
    expect(matchOutlines([closed], open)).toEqual({ problem: 'open' });
    expect(matchOutlines([closed], [
      ...closed,
      ...closed.map((node, i) => ({ ...node, move: i === 0 })),
    ])).toMatchObject({
      problem: 'parts',
    });
  });
});

describe('painting a frame', () => {
  it('blends colors and paints the layer without changing it', () => {
    expect(mixColor('#000000', '#ffffff', 0)).toBe('#000000');
    const base = rect();
    const painted = paintLayer(base, { color: '#123456', 'corner-radius': 9 });
    expect(painted).toMatchObject({
      fill: { color: '#123456' },
      cornerRadius: 9,
    });
    expect(base.fill).toEqual({ type: 'solid', color: '#ff0000' });
  });

  it('hands paint and blur to whatever draws the clip', () => {
    const base = rect();
    const doc = open(base);
    setLayerPropertyKeyframe(doc.id, base.id, 'blur', 2000, 20);
    setLayerPropertyKeyframe(doc.id, base.id, 'color', 2000, '#0000ff');
    const { clip } = compileClip({
      projectId: doc.id,
      artboard: doc.artboard(),
      fps: 30,
      locale: 'en',
    });
    expect(clip.paint?.[0].tracks.map((track) => track.prop)).toEqual(['color']);
    const seen: { paint?: PaintValues; blur?: number } = {};
    const target: ClipTarget = {
      applyPaint: (values) => {
        seen.paint = { ...values.get(base.id) };
      },
      applyOverrides: (values) => {
        seen.blur = values.get(base.id)?.blur;
      },
      applyFragmentOverrides: () => {},
    };
    createClipFrames(clip).apply(target, 2000);
    expect(seen.paint?.color).toBe('#0000ff');
    expect(seen.blur).toBeCloseTo(20);
    expect(paintValuesAt(clip.paint![0].tracks, 0).color).toBe('#ff0000');
  });
});

describe('paint on a web page', () => {
  it('reads declarations without splitting urls', () => {
    const style = styleDeclarations('color: red; background: url("data:a;b")');
    expect(style.get('color')).toBe('red');
    expect(style.get('background-image')).toBe('url("data:a;b")');
  });

  it('animates the attributes that change', () => {
    const look = (color: string) => `<div style="color:${color};top:1px">x</div>`;
    const { html, css } = paintMarkup(
      look('red'),
      [look('red'), look('blue')],
      [
        { percent: 0, look: 0 },
        { percent: 100, look: 1 },
      ],
      'layer',
      SCENE,
    );
    expect(html.match(/<div/g)).toHaveLength(1);
    expect(css).toContain('@keyframes');
    expect(css).toContain('blue');
    expect(css).not.toContain('top');
  });
});
