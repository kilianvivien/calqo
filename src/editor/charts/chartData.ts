import {
  CHART_LIMITS,
  type ChartData,
  type ChartFormat,
  type ChartKind,
  type ChartLayer,
} from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { hasHeader, parseTable } from '@/editor/campaign/table';

/** Turns a small table into a chart, and makes the starting ones. */

const SYMBOLS: Record<string, string> = {
  '€': 'EUR',
  $: 'USD',
  '£': 'GBP',
  '¥': 'JPY',
};

const NUMBER =
  /^[+\-−(]?[\s€$£¥]*[+\-−]?\d[\d\s\u00a0\u202f.,'’]*[%€$£¥\s]*\)?$/;

/** The character that `cells` use for decimals. */
function decimalMark(cells: string[], locale: string): '.' | ',' {
  const usual = (() => {
    try {
      return (1.5).toLocaleString(locale).includes(',') ? ',' : '.';
    } catch {
      return '.';
    }
  })();
  for (const cell of cells) {
    const comma = cell.lastIndexOf(',');
    const point = cell.lastIndexOf('.');
    if (comma >= 0 && point >= 0) return comma > point ? ',' : '.';
  }
  for (const mark of [',', '.'] as const) {
    const having = cells.filter((cell) => cell.includes(mark));
    if (!having.length) continue;
    // 1,234,567 groups. 12,5 cannot.
    if (having.some((cell) => cell.split(mark).length > 2))
      return mark === ',' ? '.' : ',';
    if (having.some((cell) => !new RegExp(`\\${mark}\\d{3}(?!\\d)`).test(cell)))
      return mark;
    return usual;
  }
  return usual;
}

function readNumber(cell: string, mark: '.' | ','): number | null {
  if (!NUMBER.test(cell)) return null;
  const digits = cell
    .replace(mark === ',' ? /\./g : /,/g, '')
    .replace(mark, '.')
    .replace(/[^\d.]/g, '');
  const value = Number(digits);
  if (!digits || !Number.isFinite(value) || value > 1e15) return null;
  return /^\s*\(|[-−]/.test(cell) ? -value : value;
}

export interface ReadChart {
  data: ChartData;
  format: ChartFormat;
  /** Rows or columns that did not fit. */
  cut: boolean;
}

/** The chart inside a table: labels in the first column, unless it holds
 * numbers too, and one series for each column of numbers. */
export function readChartTable(
  source: string,
  locale: string,
): ReadChart | null {
  const table = parseTable(source);
  if (!table.length || table.length > 2_000) return null;
  const width = table[0].length;
  const all = table.flat();
  const isNumber = (cell: string) => NUMBER.test(cell);
  // A corner cell is often empty, and years are numbers that name columns.
  const [first, ...others] = table;
  const named =
    others.length > 0 &&
    (hasHeader(table) ||
      (!first[0] && first.slice(1).some(Boolean)) ||
      (!isNumber(first[0]) &&
        first.slice(1).every((cell) => cell && !isNumber(cell))));
  const rows = named ? others : table;
  const numeric = Array.from(
    { length: width },
    (_, i) =>
      rows.some((row) => isNumber(row[i])) &&
      rows.every((row) => !row[i] || isNumber(row[i])),
  );
  const hasLabels =
    !numeric[0] ||
    (width > 1 && numeric.slice(1).some(Boolean) && named && !first[0]);
  const series = numeric.flatMap((is, i) =>
    is && !(hasLabels && i === 0) ? [i] : [],
  );
  if (!series.length) return null;
  const used = series.slice(0, CHART_LIMITS.columns);
  const kept = rows.slice(0, CHART_LIMITS.rows);
  const cells = kept.flatMap((row) => used.map((i) => row[i]));
  const mark = decimalMark(cells, locale);
  const text = (value: string) => ({ [locale]: value.slice(0, 200) });
  const data: ChartData = {
    columns: used.map((i) => ({
      id: createId('col'),
      name: text(named ? first[i] : ''),
    })),
    rows: kept.map((row) => ({
      id: createId('row'),
      label: text(hasLabels ? row[0] : ''),
      values: used.map((i) => readNumber(row[i], mark)),
    })),
  };
  const symbol = all.join('').match(/[€$£¥]/)?.[0];
  const filled = cells.filter(Boolean);
  const format: ChartFormat = symbol
    ? { style: 'currency', currency: SYMBOLS[symbol] }
    : filled.every((cell) => cell.includes('%'))
      ? { style: 'percent' }
      : { style: 'number' };
  return {
    data,
    format,
    cut: used.length < series.length || kept.length < rows.length,
  };
}

/** Whether a copied text is a range of a spreadsheet, and not a sentence. */
export function pastedRange(text: string, locale: string): ReadChart | null {
  if (text.length > 20_000 || !text.includes('\t')) return null;
  const table = parseTable(text);
  if (table.length < 2 && (table[0]?.length ?? 0) < 3) return null;
  return readChartTable(text, locale);
}

const PALETTE = [
  '#2563EB',
  '#F59E0B',
  '#10B981',
  '#EC4899',
  '#8B5CF6',
  '#64748B',
];

const SAMPLES: Record<ChartKind, [string, number][]> = {
  column: [
    ['2023', 24],
    ['2024', 38],
    ['2025', 61],
  ],
  bar: [
    ['A', 72],
    ['B', 54],
    ['C', 31],
  ],
  line: [
    ['1', 12],
    ['2', 19],
    ['3', 17],
    ['4', 32],
  ],
  pie: [
    ['A', 55],
    ['B', 30],
    ['C', 15],
  ],
  donut: [
    ['A', 55],
    ['B', 30],
    ['C', 15],
  ],
  progress: [['', 72]],
  counter: [['', 1250]],
  countdown: [['', 10]],
};

/** A sample table for a kind of chart. */
export function sampleData(kind: ChartKind, locale: string): ChartData {
  return {
    columns: [{ id: createId('col'), name: { [locale]: '' } }],
    rows: SAMPLES[kind].map(([label, value]) => ({
      id: createId('row'),
      label: { [locale]: label },
      values: [value],
    })),
  };
}

export const sampleFormat = (kind: ChartKind): ChartFormat => ({
  style:
    kind === 'progress' || kind === 'pie' || kind === 'donut'
      ? 'percent'
      : kind === 'countdown'
        ? 'time'
        : 'number',
});

const isSingle = (kind: ChartKind) =>
  kind === 'counter' || kind === 'countdown';

export interface NewChart {
  kind: ChartKind;
  locale: string;
  name: string;
  board: { width: number; height: number };
  /** The color and font of words that are already on the board. */
  look?: { color: string; fontFamily: string; accent?: string };
  read?: Pick<ReadChart, 'data' | 'format'>;
}

export function createChartLayer({
  kind,
  locale,
  name,
  board,
  look,
  read,
}: NewChart): ChartLayer {
  const { width, height } = board;
  const short = Math.min(width, height);
  const w = Math.round(isSingle(kind) ? short * 0.6 : width * 0.8);
  const data = read?.data ?? sampleData(kind, locale);
  const h = Math.round(
    kind === 'progress'
      ? short * Math.min(0.6, 0.11 * data.rows.length)
      : isSingle(kind)
        ? short * 0.22
        : short * 0.5,
  );
  return {
    id: createId('layer'),
    type: 'chart',
    name,
    x: Math.round((width - w) / 2),
    y: Math.round((height - h) / 2),
    w,
    h,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    chart: kind,
    data,
    format: read?.format ?? sampleFormat(kind),
    style: {
      fontFamily: look?.fontFamily ?? 'Inter',
      fontSize: Math.round(short * (isSingle(kind) ? 0.14 : 0.034)),
      fontWeight: isSingle(kind) ? 700 : 600,
      fontStyle: 'normal',
      textDecoration: 'none',
      color: look?.color ?? '#111827',
      align: 'center',
      verticalAlign: 'middle',
      lineHeight: 1.25,
      letterSpacing: 0,
    },
    colors: look?.accent
      ? [look.accent, ...PALETTE.filter((color) => color !== look.accent)]
      : [...PALETTE],
  };
}

/** The entrance of a chart. A countdown runs for as long as it shows, when the
 * scene is long enough. */
export function growthFor(
  layer: ChartLayer,
  sceneDuration: number,
): { duration: number; easing: 'linear' | 'ease-out' } {
  if (layer.chart !== 'countdown')
    return { duration: 1200, easing: 'ease-out' };
  const seconds = layer.data.rows[0].values[0] ?? 0;
  const real = layer.format.style === 'time' ? seconds * 1000 : 0;
  return {
    duration: real >= 200 && real <= sceneDuration ? real : sceneDuration,
    easing: 'linear',
  };
}
