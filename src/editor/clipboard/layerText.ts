import type { CalqoLayer, LocaleCode } from '@/lib/schema';
import { chartTable } from '@/editor/charts/chartLayers';
import { flattenLayers } from '@/editor/utils/layers';

/** What another app receives when layers are copied: their text, or their
 * names when none of them holds text. */
export function collectLayerText(
  layers: CalqoLayer[],
  ids: string[],
  locale: LocaleCode,
): string {
  const chosen = flattenLayers(layers).filter((layer) => ids.includes(layer.id));
  const read = (text: Partial<Record<string, string>>) =>
    text[locale] ?? Object.values(text)[0] ?? '';
  const lines = flattenLayers(chosen).flatMap((layer) =>
    layer.type === 'text'
      ? [read(layer.text)]
      : layer.type === 'list'
        ? layer.items.map((item) => read(item.text))
        : layer.type === 'chart'
          ? [chartTable(layer, locale)]
          : [],
  );
  const text = lines.filter(Boolean).join('\n');
  return text || chosen.map((layer) => layer.name).join('\n');
}
