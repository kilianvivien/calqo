import { textStyleSchema } from '@/lib/schema';

/** Agents most often fail an edit by putting a field one level off: typography
 * beside a text layer instead of in its `style`, or `addLayer` and
 * `updateLayer` shapes swapped. The schema either rejects these with a bare
 * "Unrecognized key" or, for a layer, silently drops them. These checks name
 * where the field belongs instead. */

export interface FieldHint {
  path: string;
  message: string;
  code: 'misplaced_field';
}

const STYLE_KEYS = new Set(Object.keys(textStyleSchema.shape));
/** Patch fields that also exist outside `style` for other layer types. */
const SHARED_PATCH_KEYS = new Set(['color', 'stroke']);
const STYLED_TYPES = new Set(['text', 'list', 'chart']);

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function styleHint(path: string, keys: string[], where: string): FieldHint {
  const sample = keys
    .map((key) => `"${key}": …`)
    .join(', ');
  return {
    path,
    code: 'misplaced_field',
    message: `${keys.join(', ')} ${keys.length > 1 ? 'go' : 'goes'} inside ${where}: { ${sample} }.`,
  };
}

function layerHints(layer: unknown, path: string, hints: FieldHint[]): void {
  if (!isObject(layer)) return;
  if (typeof layer.type === 'string' && STYLED_TYPES.has(layer.type)) {
    const misplaced = Object.keys(layer).filter((key) => STYLE_KEYS.has(key));
    if (misplaced.length) hints.push(styleHint(path, misplaced, `${path}.style`));
  }
  if (Array.isArray(layer.children))
    layer.children.forEach((child, index) =>
      layerHints(child, `${path}.children[${index}]`, hints),
    );
}

/** `layerType` resolves an existing layer id once the project is known, so a
 * patch that would silently do nothing on a text layer is caught too. */
export function misplacedFieldHints(
  raw: unknown,
  layerType?: (id: string) => string | undefined,
): FieldHint[] {
  const hints: FieldHint[] = [];
  if (!isObject(raw) || !Array.isArray(raw.operations)) return hints;
  raw.operations.forEach((operation, index) => {
    if (!isObject(operation)) return;
    const path = `operations[${index}]`;
    if (operation.type === 'addLayer') {
      if (!('layer' in operation) && ('layerId' in operation || 'patch' in operation))
        hints.push({
          path,
          code: 'misplaced_field',
          message:
            'addLayer creates a layer from a full `layer` object. To change an existing layer, use { "type": "updateLayer", "layerId": "…", "patch": { … } }.',
        });
      layerHints(operation.layer, `${path}.layer`, hints);
    } else if (operation.type === 'updateLayer') {
      if ('layer' in operation && !('patch' in operation))
        hints.push({
          path,
          code: 'misplaced_field',
          message:
            'updateLayer takes "layerId" and a partial "patch". To create a layer, use { "type": "addLayer", "layer": { … } }.',
        });
      if (!isObject(operation.patch)) return;
      const target =
        typeof operation.layerId === 'string'
          ? layerType?.(operation.layerId)
          : undefined;
      const misplaced = Object.keys(operation.patch).filter(
        (key) =>
          STYLE_KEYS.has(key) &&
          (!SHARED_PATCH_KEYS.has(key) || (target && STYLED_TYPES.has(target))),
      );
      if (misplaced.length)
        hints.push(styleHint(`${path}.patch`, misplaced, `${path}.patch.style`));
    } else if (
      typeof operation.type === 'string' &&
      /^(add|create|insert)(text|shape|rect|image|svg|ellipse|list)/i.test(
        operation.type,
      )
    ) {
      hints.push({
        path: `${path}.type`,
        code: 'misplaced_field',
        message: `There is no "${operation.type}" operation. Every layer is created with { "type": "addLayer", "layer": { "type": "text" | "shape" | "list" | "group", … } }; add SVG markup with calqo_insert_svg and image files with calqo_insert_image.`,
      });
    }
  });
  return hints;
}
