import { z } from 'zod';
import { appSettings } from '@/lib/adapters';
import {
  blendModeSchema,
  layerEffectsSchema,
  textEffectsSchema,
  textStyleSchema,
  type CalqoLayer,
  type StackEffect,
} from '@/lib/schema';
import { createId } from '@/lib/utils/ids';
import { listBrandProfiles, saveBrandProfile } from './brandService';

const schema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(64),
  blendMode: blendModeSchema,
  effects: layerEffectsSchema.optional(),
  /** Text styles (1.0 B7) also carry typography and text effects. */
  text: z
    .object({
      style: textStyleSchema.partial(),
      textEffects: textEffectsSchema.optional(),
    })
    .optional(),
});
export type LayerStyle = z.infer<typeof schema>;

/** Typography and text effects worth saving. Image fills point at a
 * project's own asset, so they are not portable between projects. */
function textPart(layer: CalqoLayer): LayerStyle['text'] {
  if (layer.type !== 'text') return undefined;
  const { fill, ...rest } = layer.textEffects ?? {};
  const textEffects = fill?.type === 'image' ? rest : layer.textEffects;
  return {
    style: layer.style,
    ...(textEffects && Object.keys(textEffects).length ? { textEffects } : {}),
  };
}
export const STYLE_SETTINGS_KEY = 'layer.styles';
export async function listStyles(): Promise<LayerStyle[]> {
  const result = z
    .array(schema)
    .safeParse(await appSettings.get(STYLE_SETTINGS_KEY));
  return result.success ? result.data : [];
}
export async function saveStyle(name: string, layer: CalqoLayer) {
  const styles = await listStyles();
  const next = schema.parse({
    id: createId('style'),
    name,
    blendMode: layer.blendMode ?? 'normal',
    effects: layer.effects,
    text: textPart(layer),
  });
  if (styles.some((style) => style.name === next.name))
    throw Error('Duplicate style');
  const updated = [...styles, next];
  await appSettings.set(STYLE_SETTINGS_KEY, updated);
  return updated;
}
export async function removeStyle(id: string) {
  const updated = (await listStyles()).filter((style) => style.id !== id);
  for (const profile of await listBrandProfiles()) {
    if (profile.styleIds?.includes(id))
      await saveBrandProfile({
        ...profile,
        styleIds: profile.styleIds.filter((item) => item !== id),
      });
  }
  await appSettings.set(STYLE_SETTINGS_KEY, updated);
  return updated;
}

const shadow = {
  color: '#000000',
  blur: 16,
  offsetX: 4,
  offsetY: 8,
  opacity: 0.45,
};
export const defaultEffects: Record<StackEffect['type'], StackEffect> = {
  dropShadow: { type: 'dropShadow', ...shadow },
  innerShadow: { type: 'innerShadow', ...shadow },
  outerGlow: { type: 'outerGlow', color: '#788AFF', opacity: 0.8, blur: 24 },
  innerGlow: { type: 'innerGlow', color: '#FFFFFF', opacity: 0.85, blur: 20 },
  colorOverlay: { type: 'colorOverlay', color: '#7963FF', opacity: 0.6 },
  gradientOverlay: {
    type: 'gradientOverlay',
    color: '#413ACC',
    endColor: '#FF9870',
    angle: 45,
    opacity: 0.8,
  },
  duotone: {
    type: 'duotone',
    color: '#24145D',
    endColor: '#FFD994',
    opacity: 1,
  },
};

/** Brand profiles restore as new records. Clone their styles as well so
 * restoring an older backup never changes the styles of an existing brand. */
export async function restoreStyles(raw: unknown) {
  const mapping = new Map<string, string>();
  if (raw == null) return mapping;
  const incoming = z.array(schema).parse(raw);
  const styles = await listStyles();
  const names = new Set(styles.map((style) => style.name));
  for (const style of incoming) {
    const id = createId('style');
    let name = style.name;
    for (let n = 2; names.has(name); n++) {
      const suffix = ` (${n})`;
      name = style.name.slice(0, 64 - suffix.length) + suffix;
    }
    names.add(name);
    mapping.set(style.id, id);
    styles.push({ ...style, id, name });
  }
  await appSettings.set(STYLE_SETTINGS_KEY, styles);
  return mapping;
}
