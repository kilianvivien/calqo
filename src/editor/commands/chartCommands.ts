import type {
  CalqoArtboard,
  PresetInstance,
  CalqoLayer,
  CalqoProject,
  ChartKind,
  ChartLayer,
} from '@/lib/schema';
import { DEFAULT_SCENE_DURATION_MS } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { selectionStore } from '@/lib/state/selectionStore';
import { useUiStore } from '@/lib/state/uiStore';
import i18n from '@/lib/i18n';
import {
  createChartLayer,
  growthFor,
  readChartTable,
  type ReadChart,
} from '@/editor/charts/chartData';
import { decodeTable, MAX_TABLE_BYTES } from '@/editor/campaign/table';
import { contrastRatio, parseColor } from '@/editor/preflight/color';
import { colorBehind, place, type Placed } from '@/editor/preflight/preflight';
import { flattenLayers } from '@/editor/utils/layers';
import { updateLayer } from '@/editor/utils/layers';
import { addLayerToActiveArtboard, editProject } from './projectCommands';

/** Commands for charts and counters (1.4). */

const DARK = '#111827';
const LIGHT = '#FFFFFF';

/** Words and an accent that suit what is already on the board. */
function lookOf(
  project: CalqoProject,
  board: CalqoArtboard,
  box: Pick<CalqoLayer, 'x' | 'y' | 'w' | 'h'>,
) {
  const layers = flattenLayers(board.layers);
  const words = layers.find((layer) => layer.type === 'text');
  const placed = place(board.layers);
  const behind =
    colorBehind(
      board,
      placed,
      { ancestors: [], order: Infinity, box } as unknown as Placed,
      box,
    ) ?? parseColor(LIGHT)!;
  const against = (color: string) => {
    const own = parseColor(color);
    return own ? contrastRatio(own, behind) : 0;
  };
  const own = words?.type === 'text' ? words.style.color : DARK;
  return {
    color:
      against(own) >= 4.5 ? own : against(DARK) > against(LIGHT) ? DARK : LIGHT,
    fontFamily: words?.type === 'text' ? words.style.fontFamily : 'Inter',
    accent: project.palette.find((color) => against(color) >= 2),
  };
}

const moves = (layers: readonly CalqoLayer[]): boolean =>
  flattenLayers([...layers]).some((layer) => layer.animation);

/** Add a chart to the active artboard, from a table when there is one. */
export function addChart(
  projectId: string,
  kind: ChartKind,
  { read, at }: { read?: ReadChart; at?: { x: number; y: number } } = {},
): string | null {
  const project = projectStore.getState().projects[projectId];
  if (!project) return null;
  const activeId = selectionStore.getState().activeArtboardId;
  const board =
    project.artboards.find(({ id }) => id === activeId) ?? project.artboards[0];
  if (!board) return null;
  const base = {
    kind,
    locale: project.activeContentLocale,
    name: i18n.t(`editor:chart.kinds.${kind}`),
    board,
    read,
  };
  const sized = createChartLayer(base);
  const layer: ChartLayer = {
    ...createChartLayer({ ...base, look: lookOf(project, board, sized) }),
    ...(at
      ? {
          x: Math.round(
            Math.max(0, Math.min(board.width - sized.w, at.x - sized.w / 2)),
          ),
          y: Math.round(
            Math.max(0, Math.min(board.height - sized.h, at.y - sized.h / 2)),
          ),
        }
      : {}),
  };
  // A countdown that stands still says nothing.
  if (kind === 'countdown' || moves(board.layers))
    layer.animation = {
      mode: 'preset',
      enter: {
        kind: 'grow',
        delay: 0,
        ...growthFor(
          layer,
          board.timing?.duration ?? DEFAULT_SCENE_DURATION_MS,
        ),
      },
    };
  addLayerToActiveArtboard(projectId, layer);
  if (read?.cut) useUiStore.getState().setToast(i18n.t('editor:chart.cut'));
  return layer.id;
}

/** Show the same table another way. A countdown reads seconds and runs at a
 * steady pace; the others do neither. */
export function setChartKind(
  projectId: string,
  layerId: string,
  kind: ChartKind,
): void {
  editProject(
    projectId,
    (draft) => {
      for (const board of draft.artboards)
        updateLayer(board.layers as CalqoLayer[], layerId, (layer) => {
          if (layer.type !== 'chart' || layer.chart === kind) return;
          const timed = kind === 'countdown';
          const changes = timed !== (layer.chart === 'countdown');
          layer.chart = kind;
          if (!changes) return;
          if (timed || layer.format.style === 'time')
            layer.format = { style: timed ? 'time' : 'number' };
          const enter: PresetInstance = {
            kind: 'grow',
            delay: 0,
            ...growthFor(
              layer,
              board.timing?.duration ?? DEFAULT_SCENE_DURATION_MS,
            ),
          };
          const { animation } = layer;
          if (animation?.mode === 'preset' && animation.enter?.kind === 'grow')
            animation.enter = enter;
          else if (timed && !animation)
            layer.animation = { mode: 'preset', enter };
        });
    },
    { undoable: true },
  );
}

/** One value is a counter, and years or months in a row are a line's job, but
 * columns are the safe reading of a table. */
export const kindForTable = ({ data }: ReadChart): ChartKind =>
  data.rows.length === 1 && data.columns.length === 1
    ? 'counter'
    : data.rows.length > 12
      ? 'line'
      : 'column';

export const isTableFile = (name: string): boolean =>
  /\.(csv|tsv)$/i.test(name);

/** Put a CSV file on the board as a chart. */
export function addChartFromFile(
  projectId: string,
  bytes: Uint8Array,
  at?: { x: number; y: number },
): boolean {
  const project = projectStore.getState().projects[projectId];
  if (!project) return false;
  const read =
    bytes.length <= MAX_TABLE_BYTES
      ? readChartTable(decodeTable(bytes), project.activeContentLocale)
      : null;
  if (!read) {
    useUiStore.getState().setToast(i18n.t('editor:chart.unreadable'));
    return false;
  }
  addChart(projectId, kindForTable(read), { read, at });
  return true;
}
