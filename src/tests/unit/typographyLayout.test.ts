import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ARTBOARD_PRESETS,
  createDefaultProject,
  fixtureProject,
  projectSchema,
  safeImportProject,
  textLayerSchema,
  type CalqoArtboard,
  type CalqoLayer,
  type CalqoProject,
  type GroupLayer,
  type TextLayer,
} from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { historyStore } from '@/lib/state/historyStore';
import { selectionStore } from '@/lib/state/selectionStore';
import {
  setActiveContentLocale,
  undoProject,
  updateLayerInActiveArtboard,
  updateTextForLocale,
} from '@/editor/commands/projectCommands';
import {
  addAutoLayout,
  applySpacingSuggestion,
  createTypographyStyle,
  deleteTypographyStyle,
  inferAutoLayout,
  linkTypographyStyle,
  setLayoutGrid,
  snapTextToBaselineGrid,
  updateTypographyStyle,
} from '@/editor/commands/typographyLayoutCommands';
import {
  artboardForLocale,
  layoutGroup,
  reorderByPosition,
  type LayoutContext,
} from '@/editor/layout/autoLayout';
import { resizeCopy } from '@/editor/resize/magicResize';
import { findLayer } from '@/editor/utils/layers';
import {
  linkedUpdatePatch,
  pickTypography,
  previewTypography,
  typographyDiff,
  typographyImpact,
} from '@/editor/typography/typographyStyles';
import { gridGeometry, snapTextToBaseline } from '@/editor/layout/layoutGrid';
import { findUnevenGaps, findWidow, spacingSuggestions } from '@/editor/layout/spacingSuggestions';
import type { TextMetricsProvider } from '@/editor/typography/richText';
import { exportArtboardSvg } from '@/editor/export/svgExport';

const metrics: TextMetricsProvider = { width: (text) => Array.from(text).length * 10 };
const ctx = (locale: string): LayoutContext => ({ locale, metrics });

function text(id: string, value: Record<string, string>, extra: Partial<TextLayer> = {}): TextLayer {
  return textLayerSchema.parse({
    id,
    name: id,
    type: 'text',
    x: 0,
    y: 0,
    w: 300,
    h: 40,
    text: value,
    style: { fontSize: 20, lineHeight: 1.5 },
    ...extra,
  });
}

/** Headline, copy and a button (label over a background that fills it). */
function announcement(): GroupLayer {
  const button: GroupLayer = {
    id: 'cta',
    name: 'Button',
    type: 'group',
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    layout: {
      direction: 'horizontal',
      gap: 0,
      padding: { top: 10, right: 20, bottom: 10, left: 20 },
      align: 'center',
      width: 'hug',
      height: 'hug',
    },
    children: [
      {
        id: 'bg',
        name: 'Background',
        type: 'shape',
        shape: 'rect',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        fill: { type: 'solid', color: '#000' },
        layoutItem: { width: 'fill', height: 'fill', absolute: true },
      } as CalqoLayer,
      text('label', { en: 'Shop', fr: 'Acheter' }),
    ],
  };
  return {
    id: 'stack',
    name: 'Stack',
    type: 'group',
    x: 40,
    y: 40,
    w: 300,
    h: 10,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    layout: {
      direction: 'vertical',
      gap: 16,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      align: 'start',
      width: 'fixed',
      height: 'hug',
    },
    children: [
      text('headline', { en: 'Big sale', fr: 'Les grandes soldes commencent aujourd’hui' }),
      text('copy', { en: 'All week', fr: 'Toute la semaine' }),
      button,
    ],
  };
}

const kids = (group: GroupLayer) =>
  Object.fromEntries(group.children.map((c) => [c.id, c])) as Record<string, CalqoLayer>;

function expectNoOverlap(group: GroupLayer) {
  const flow = group.children.filter((c) => !c.layoutItem?.absolute);
  flow.slice(1).forEach((child, i) => {
    expect(child.y).toBeGreaterThanOrEqual(flow[i].y + flow[i].h + group.layout!.gap - 0.01);
  });
}

describe('auto-layout groups', () => {
  it('stacks children, hugs text height and lets a longer locale push the button down', () => {
    const en = structuredClone(announcement());
    layoutGroup(en, ctx('en'));
    const fr = structuredClone(announcement());
    layoutGroup(fr, ctx('fr'));
    const a = kids(en);
    const b = kids(fr);
    expect(a.headline.h).toBeCloseTo(30.5);
    expect(b.headline.h).toBeCloseTo(60.5); // two lines at 300 px
    expect(b.cta.y).toBeGreaterThan(a.cta.y);
    expectNoOverlap(en);
    expectNoOverlap(fr);
    expect(en.h).toBeCloseTo(a.cta.y + a.cta.h);
  });

  it('sizes a button around its label with a background that fills it', () => {
    const group = structuredClone(announcement());
    layoutGroup(group, ctx('fr'));
    const button = kids(group).cta as GroupLayer;
    const parts = kids(button);
    expect(parts.label.w).toBe(70);
    expect(button.w).toBe(70 + 40);
    expect(button.h).toBeCloseTo(30.5 + 20);
    expect(parts.bg).toMatchObject({ x: 0, y: 0, w: button.w, h: button.h });
    expect(parts.label).toMatchObject({ x: 20, y: 10 });
  });

  it('stretches, fills and aligns on the cross axis', () => {
    const group = structuredClone(announcement());
    group.layout!.align = 'stretch';
    layoutGroup(group, ctx('en'));
    expect(kids(group).copy.w).toBe(300);
    const row = structuredClone(announcement());
    row.layout = { ...row.layout!, direction: 'horizontal', width: 'fixed', align: 'end' };
    row.w = 600;
    row.children[1].layoutItem = { width: 'fill' };
    layoutGroup(row, ctx('en'));
    const parts = kids(row);
    expect(parts.copy.x).toBe(parts.headline.x + parts.headline.w + 16);
    expect(parts.cta.x + parts.cta.w).toBeCloseTo(600);
  });

  it('resolves another locale for export without touching the stored artboard', () => {
    const board = { ...structuredClone(fixtureProject.artboards[0]), layers: [announcement()] } as CalqoArtboard;
    const en = artboardForLocale(board, 'en', metrics);
    const fr = artboardForLocale(board, 'fr', metrics);
    expect((fr.layers[0] as GroupLayer).h).toBeGreaterThan((en.layers[0] as GroupLayer).h);
    expect((board.layers[0] as GroupLayer).h).toBe(10);
    const plain = structuredClone(fixtureProject.artboards[0]);
    expect(artboardForLocale(plain, 'fr')).toBe(plain);
  });

  it('reorders the flow when a child is dropped elsewhere', () => {
    const group = structuredClone(announcement());
    layoutGroup(group, ctx('en'));
    group.children[2].y = -50;
    reorderByPosition(group);
    expect(group.children.map((c) => c.id)).toEqual(['cta', 'headline', 'copy']);
  });

  it('infers direction and gap from the selection', () => {
    const a = text('a', { en: 'a' }, { x: 0, y: 0, h: 40 });
    const b = text('b', { en: 'b' }, { x: 0, y: 60, h: 40 });
    const c = text('c', { en: 'c' }, { x: 0, y: 124, h: 40 });
    expect(inferAutoLayout([a, b, c])).toMatchObject({ direction: 'vertical', gap: 22 });
    expect(inferAutoLayout([a, { ...b, x: 400, y: 0 }]).direction).toBe('horizontal');
  });

  it('keeps the flow through Magic Resize to a story', () => {
    const board = {
      ...structuredClone(fixtureProject.artboards[0]),
      width: 1080,
      height: 1080,
      layers: [announcement()],
    } as CalqoArtboard;
    const story = Object.values(ARTBOARD_PRESETS).find((p) => p.height > p.width)!;
    const copy = resizeCopy(board, story, ['fr', 'en']);
    const group = copy.layers[0] as GroupLayer;
    expectNoOverlap(group);
    const resolved = artboardForLocale(copy, 'fr');
    expectNoOverlap(resolved.layers[0] as GroupLayer);
  });
});

describe('typography styles', () => {
  const base = text('h', { en: 'Hi' }).style;
  const values = pickTypography(base);

  it('diffs, previews and scales a resized copy proportionally', () => {
    expect(typographyDiff(base, values)).toEqual([]);
    expect(typographyDiff({ ...base, fontWeight: 800 }, values)).toEqual(['fontWeight']);
    const bigger = { ...values, fontSize: 30, fontWeight: 700 };
    expect(linkedUpdatePatch(base, values, bigger)).toEqual({ fontSize: 30, fontWeight: 700 });
    // A copy resized to 40 px follows the 20 → 30 change as 40 → 60.
    expect(linkedUpdatePatch({ ...base, fontSize: 40 }, values, bigger).fontSize).toBe(60);
    const layer = { ...text('h', { en: 'Hi' }), typographyStyleId: 's1' };
    const [shown] = previewTypography([layer], { styleId: 's1', before: values, after: bigger });
    expect((shown as TextLayer).style.fontSize).toBe(30);
    expect(previewTypography([layer], null)[0]).toBe(layer);
  });
});

describe('typography and layout commands', () => {
  afterEach(() => {
    vi.useRealTimers();
    projectStore.setState({ projects: {}, saveState: {} });
    historyStore.setState({ histories: {} });
    selectionStore.setState({ activeArtboardId: null, selectedLayerIds: [], hoveredLayerId: null });
  });

  function open(layers: CalqoLayer[], extra: Partial<CalqoProject> = {}): CalqoProject {
    vi.useFakeTimers();
    const project = createDefaultProject();
    project.contentLocales = ['en', 'fr'];
    project.activeContentLocale = 'en';
    project.artboards[0].layers = layers;
    Object.assign(project, extra);
    projectStore.getState().upsertProject(project);
    selectionStore.getState().setActiveArtboard(project.artboards[0].id);
    return project;
  }
  const current = (id: string) => projectStore.getState().projects[id];
  const layerOf = (id: string, layerId: string) =>
    findLayer(current(id).artboards[0].layers, layerId) as CalqoLayer;

  it('links layers to a style, previews the impact and updates them in one undo step', () => {
    const project = open([
      text('a', { en: 'One' }),
      text('b', { en: 'Two' }, { style: { ...text('x', { en: '' }).style, fontSize: 40 } }),
    ]);
    const id = createTypographyStyle(project.id, 'a', 'Headline')!;
    expect(id).toBeTruthy();
    linkTypographyStyle(project.id, ['b'], id);
    expect((layerOf(project.id, 'b') as TextLayer).style.fontSize).toBe(20);
    const next = { ...current(project.id).typographyStyles![0].style, fontWeight: 800 };
    expect(typographyImpact(current(project.id), id, next).map((i) => i.layerId)).toEqual(['a', 'b']);
    updateTypographyStyle(project.id, id, next);
    expect((layerOf(project.id, 'a') as TextLayer).style.fontWeight).toBe(800);
    expect((layerOf(project.id, 'b') as TextLayer).style.fontWeight).toBe(800);
    undoProject(project.id);
    expect((layerOf(project.id, 'b') as TextLayer).style.fontWeight).toBe(400);
    deleteTypographyStyle(project.id, id);
    expect((layerOf(project.id, 'a') as TextLayer).typographyStyleId).toBeUndefined();
    expect(current(project.id).typographyStyles).toBeUndefined();
  });

  it('moves styled ranges with every text edit and seeds a new locale', () => {
    const project = open([
      text('t', { en: 'Save 30% now' }, { runs: { en: [{ start: 5, end: 8, fontWeight: 700 }] } }),
    ]);
    updateTextForLocale(project.id, 't', 'en', 'Save up to 30% now');
    expect((layerOf(project.id, 't') as TextLayer).runs?.en).toEqual([
      { start: 11, end: 14, fontWeight: 700 },
    ]);
    updateTextForLocale(project.id, 't', 'fr', 'Économisez 30% maintenant');
    expect((layerOf(project.id, 't') as TextLayer).runs?.fr).toEqual([
      { start: 11, end: 14, fontWeight: 700 },
    ]);
  });

  it('reflows auto-layout for the active locale on edits and locale switches', () => {
    const project = open([announcement()]);
    updateLayerInActiveArtboard(project.id, 'stack', { opacity: 0.9 });
    const enButton = layerOf(project.id, 'cta').y;
    setActiveContentLocale(project.id, 'fr');
    expect(layerOf(project.id, 'cta').y).toBeGreaterThan(enButton);
    expectNoOverlap(layerOf(project.id, 'stack') as GroupLayer);
  });

  it('turns a selection into an auto-layout group in flow order', () => {
    const project = open([
      text('b', { en: 'Second' }, { y: 200 }),
      text('a', { en: 'First' }, { y: 40 }),
    ]);
    selectionStore.getState().setSelection(['b', 'a']);
    addAutoLayout(project.id);
    const group = current(project.id).artboards[0].layers[0] as GroupLayer;
    expect(group.layout?.direction).toBe('vertical');
    expect(group.children.map((c) => c.id)).toEqual(['a', 'b']);
    undoProject(project.id);
    expect(current(project.id).artboards[0].layers).toHaveLength(2);
  });

  it('adds column and baseline guides and snaps text to the baseline grid', () => {
    const project = open([text('t', { en: 'Grid' }, { y: 37 })]);
    const board = current(project.id).artboards[0];
    setLayoutGrid(project.id, board.id, {
      columns: 4,
      gutter: 20,
      margin: 40,
      baseline: 8,
      baselineOffset: 0,
      visible: true,
    });
    const grid = gridGeometry(current(project.id).artboards[0])!;
    expect(grid.columns).toHaveLength(4);
    expect(grid.columns[1].x).toBe(40 + grid.columns[0].width + 20);
    expect(snapTextToBaselineGrid(project.id, 't')).toBe(true);
    const layer = layerOf(project.id, 't') as TextLayer;
    expect((layer.style.fontSize * layer.style.lineHeight) % 8).toBeCloseTo(0);
    const fit = snapTextToBaseline(layer.y, layer.style, { baseline: 8, baselineOffset: 0 })!;
    expect(fit.y).toBeCloseTo(layer.y);
  });

  it('suggests balancing a widow and evening out gaps, and applies them', () => {
    const widow = text('w', { en: 'Summer sale starts today' }, { w: 210 });
    expect(findWidow(widow, 'en', metrics)).toBe('today');
    const stack = [
      text('a', { en: 'a' }, { y: 0, h: 40 }),
      text('b', { en: 'b' }, { y: 60, h: 40 }),
      text('c', { en: 'c' }, { y: 126, h: 40 }),
    ];
    const [gaps] = findUnevenGaps(stack);
    expect(gaps).toMatchObject({ kind: 'unevenGaps', gaps: [20, 26], target: 23 });
    const project = open(stack);
    applySpacingSuggestion(project.id, gaps);
    expect(layerOf(project.id, 'b').y).toBe(63);
    expect(layerOf(project.id, 'c').y).toBe(126);
    expect(spacingSuggestions(current(project.id).artboards[0], 'en')).toEqual([]);
  });

  it('exports each locale with its own auto-layout', async () => {
    const project = open([announcement()]);
    const board = current(project.id).artboards[0];
    const en = await exportArtboardSvg(board, 'en');
    const fr = await exportArtboardSvg(board, 'fr');
    expect(en.svg).toContain('Big sale');
    expect(fr.svg).toContain('Les grandes soldes');
    // The French headline wraps, so the button group sits lower.
    const offset = (svg: string, label: string) => {
      const at = svg.indexOf(label);
      const opens = [...svg.slice(0, at).matchAll(/translate\(([\d.]+) ([\d.]+)\)/g)];
      // stack, headline, copy, button, background, label
      return Number(opens.at(-3)?.[2]);
    };
    expect(offset(fr.svg, 'Acheter')).toBeGreaterThan(offset(en.svg, 'Shop'));
  });
});

describe('schema', () => {
  it('parses projects without 1.2 fields unchanged', () => {
    const parsed = projectSchema.parse(structuredClone(fixtureProject));
    expect(parsed).toEqual(projectSchema.parse(parsed));
    expect(parsed.typographyStyles).toBeUndefined();
  });

  it('round-trips runs, typography styles, auto-layout and layout grids', () => {
    const project = structuredClone(fixtureProject) as CalqoProject;
    project.typographyStyles = [
      { id: 's', name: 'Headline', style: pickTypography(text('x', { en: '' }).style) },
    ];
    project.artboards[0].layoutGrid = {
      columns: 6,
      gutter: 16,
      margin: 48,
      baseline: 8,
      baselineOffset: 4,
      visible: true,
    };
    project.artboards[0].layers.push(announcement(), text('r', { en: 'Hi' }, {
      runs: { en: [{ start: 0, end: 2, fontWeight: 700 }] },
      typographyStyleId: 's',
      style: { ...text('x', { en: '' }).style, kerningPairs: [{ pair: 'AV', value: -40 }], textWrap: 'balance' },
    }));
    const result = safeImportProject(JSON.parse(JSON.stringify(project)));
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.project).toEqual(projectSchema.parse(JSON.parse(JSON.stringify(project))));
    const group = result.project.artboards[0].layers.find((l) => l.id === 'stack') as GroupLayer;
    expect(group.layout?.direction).toBe('vertical');
    expect(result.project.typographyStyles?.[0].name).toBe('Headline');
  });

  it('rejects empty runs and malformed kerning pairs', () => {
    expect(
      textLayerSchema.safeParse({ ...text('t', { en: 'Hi' }), runs: { en: [{ start: 1, end: 1 }] } }).success,
    ).toBe(false);
    expect(
      textLayerSchema.safeParse({
        ...text('t', { en: 'Hi' }),
        style: { ...text('t', { en: 'Hi' }).style, kerningPairs: [{ pair: 'AVA', value: 0 }] },
      }).success,
    ).toBe(false);
  });
});
