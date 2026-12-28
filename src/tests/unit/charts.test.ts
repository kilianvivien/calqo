import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  safeImportProject,
  type ChartLayer,
} from '@/lib/schema';
import {
  createChartLayer,
  growthFor,
  pastedRange,
  readChartTable,
} from '@/editor/charts/chartData';
import { formatValue } from '@/editor/charts/format';
import { chartAt, chartGroup } from '@/editor/charts/chartLayers';
import { compileClip } from '@/editor/animation/compiler';
import {
  addChart,
  addChartFromFile,
  kindForTable,
  setChartKind,
} from '@/editor/commands/chartCommands';
import type { CompiledClip } from '@/editor/animation/types';
import { paintLayer, paintValuesAt } from '@/editor/animation/paint';
import { runPreflight } from '@/editor/preflight/preflight';
import { flattenLayers } from '@/editor/utils/layers';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';

const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');
const board = { width: 1080, height: 1080 };
const words = (layer: ChartLayer, locale = 'en') =>
  flattenLayers([chartGroup(layer, locale)]).flatMap((own) =>
    own.type === 'text' ? [plain(Object.values(own.text)[0])] : [],
  );

const applyPaintAt = (clip: CompiledClip, layer: ChartLayer, tMs: number) =>
  paintLayer(
    layer,
    paintValuesAt(clip.paint![0].tracks, tMs / clip.sceneDuration),
  );

describe('reading a table', () => {
  it('reads a range copied from Numbers in French', () => {
    const read = readChartTable(
      '\tVentes\tCoûts\n2024\t1 250,5 €\t900 €\n2025\t2 000 €\t',
      'fr',
    )!;
    expect(read.data.columns.map((c) => c.name.fr)).toEqual([
      'Ventes',
      'Coûts',
    ]);
    expect(read.data.rows.map((r) => r.label.fr)).toEqual(['2024', '2025']);
    expect(read.data.rows.map((r) => r.values)).toEqual([
      [1250.5, 900],
      [2000, null],
    ]);
    expect(read.format).toEqual({ style: 'currency', currency: 'EUR' });
  });

  it('reads English numbers, percentages and negative amounts', () => {
    expect(
      readChartTable('Name,Value\nA,"1,234,567"\nB,(12)', 'en')!.data.rows.map(
        (r) => r.values[0],
      ),
    ).toEqual([1234567, -12]);
    expect(readChartTable('A;42 %\nB;58 %', 'fr')!.format.style).toBe(
      'percent',
    );
  });

  it('leaves sentences and tables without numbers alone', () => {
    expect(pastedRange('Hello, 12 friends', 'en')).toBeNull();
    expect(pastedRange('a\tb\nc\td', 'en')).toBeNull();
    expect(pastedRange('A\t1\nB\t2', 'en')).not.toBeNull();
  });

  it('keeps what fits and says that it cut', () => {
    const rows = Array.from({ length: 40 }, (_, i) => `R${i},${i}`).join('\n');
    const read = readChartTable(rows, 'en')!;
    expect(read.cut).toBe(true);
    expect(read.data.rows).toHaveLength(24);
    expect(kindForTable(read)).toBe('line');
  });
});

describe('drawing', () => {
  const make = (kind: ChartLayer['chart'], locale = 'en') =>
    createChartLayer({ kind, locale, name: kind, board });

  it('writes numbers the way of each language', () => {
    const format = { style: 'currency', currency: 'EUR' } as const;
    expect(plain(formatValue(1250.5, format, 'fr', 2))).toBe('1 250,50 €');
    expect(formatValue(1250.5, format, 'en', 2)).toBe('€1,250.50');
    expect(formatValue(75, { style: 'time' }, 'en', 0)).toBe('01:15');
  });

  it('counts up while it grows, and rests on its value', () => {
    const layer = make('counter');
    expect(words(layer)).toEqual(['1,250']);
    expect(words(chartAt(layer, 0))).toEqual(['0']);
    expect(words(chartAt(layer, 0.5))).toEqual(['625']);
  });

  it('keeps a long number on one line, at one size', () => {
    const layer = {
      ...make('counter'),
      format: { style: 'currency' as const, currency: 'EUR' },
    };
    layer.data.rows[0].values = [1234567.5];
    const sizes = [0, 0.3, 1].map((at) => {
      const [text] = chartGroup(chartAt(layer, at), 'en').children;
      return text.type === 'text' ? text.style.fontSize : 0;
    });
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0] * 0.65 * '€1,234,567.50'.length).toBeLessThanOrEqual(
      layer.w,
    );
  });

  it('counts a countdown down to zero', () => {
    const layer = make('countdown');
    expect(words(chartAt(layer, 0))).toEqual(['00:10']);
    expect(words(chartAt(layer, 1))).toEqual(['00:00']);
    expect(growthFor(layer, 15000)).toEqual({
      duration: 10000,
      easing: 'linear',
    });
    expect(growthFor(layer, 5000).duration).toBe(5000);
  });

  it('stays in its box at every size', () => {
    for (const kind of [
      'column',
      'bar',
      'line',
      'pie',
      'donut',
      'progress',
    ] as const)
      for (const [w, h] of [
        [900, 500],
        [240, 160],
      ]) {
        const layer = { ...make(kind), w, h };
        for (const part of chartGroup(layer, 'en').children) {
          expect(part.x, `${kind} ${part.id}`).toBeGreaterThanOrEqual(-1);
          expect(part.y, `${kind} ${part.id}`).toBeGreaterThanOrEqual(-1);
          expect(part.x + part.w, `${kind} ${part.id}`).toBeLessThanOrEqual(
            w + 1,
          );
          expect(part.y + part.h, `${kind} ${part.id}`).toBeLessThanOrEqual(
            h + 1,
          );
          expect(Number.isFinite(part.w + part.h)).toBe(true);
        }
      }
  });

  it('animates through its paint', () => {
    const project = createDefaultProject();
    const layer = make('counter');
    layer.animation = {
      mode: 'preset',
      enter: { kind: 'grow', delay: 0, duration: 1000, easing: 'linear' },
    };
    project.artboards[0].layers = [layer];
    const { clip, issues } = compileClip({
      projectId: 'p',
      artboard: project.artboards[0],
      locale: 'en',
      fps: 30,
    });
    expect(issues).toEqual([]);
    expect(words(applyPaintAt(clip, layer, 500) as ChartLayer)).toEqual([
      '625',
    ]);
    expect(words(applyPaintAt(clip, layer, 3000) as ChartLayer)).toEqual([
      '1,250',
    ]);
  });
});

describe('commands', () => {
  beforeEach(() => {
    const project = createDefaultProject();
    project.id = 'charts';
    projectStore.setState({ projects: { charts: project } });
    selectionStore.setState({ activeArtboardId: project.artboards[0].id });
  });
  const only = () => {
    const layers = projectStore.getState().projects.charts.artboards[0].layers;
    return layers[layers.length - 1] as ChartLayer;
  };

  it('adds a chart that survives a round trip', () => {
    addChart('charts', 'column');
    expect(only().animation).toBeUndefined();
    const project = projectStore.getState().projects.charts;
    expect(safeImportProject(JSON.parse(JSON.stringify(project))).ok).toBe(
      true,
    );
  });

  it('puts a CSV file where it is dropped, and refuses one without numbers', () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    expect(
      addChartFromFile('charts', bytes('Month,Sales\nJan,10\nFeb,20'), {
        x: 0,
        y: 0,
      }),
    ).toBe(true);
    expect(only()).toMatchObject({ chart: 'column', x: 0, y: 0 });
    const before = projectStore.getState().projects.charts;
    expect(addChartFromFile('charts', bytes('hello,you\ngood,bye'))).toBe(
      false,
    );
    expect(projectStore.getState().projects.charts).toBe(before);
  });

  it('runs a countdown for its seconds, whichever way it is made', () => {
    const id = addChart('charts', 'counter')!;
    setChartKind('charts', id, 'countdown');
    expect(only()).toMatchObject({
      format: { style: 'time' },
      animation: { enter: { kind: 'grow', easing: 'linear' } },
    });
    setChartKind('charts', id, 'counter');
    expect(only().format.style).toBe('number');
  });

  it('checks the words of a chart', () => {
    addChart('charts', 'bar');
    const project = structuredClone(projectStore.getState().projects.charts);
    project.contentLocales = ['en', 'fr'];
    const chart = project.artboards[0].layers.at(-1) as ChartLayer;
    chart.data.rows[0].label = { en: 'Sales' };
    chart.style.color = '#fafafa';
    project.artboards[0].background = { type: 'solid', color: '#ffffff' };
    const kinds = runPreflight(project)
      .filter((i) => i.layerId === chart.id)
      .map((i) => i.kind);
    expect(kinds).toContain('missingTranslation');
    expect(kinds).toContain('contrast');
  });
});
