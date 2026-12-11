import { z } from 'zod';
import { appSettings, assetStorage } from '@/lib/adapters';
import { imageFiltersSchema, type ImageFilters } from '@/lib/schema';

export const looks: Record<string, ImageFilters> = {
  vivid: { vibrance: 60, contrast: 12, clarity: 15 },
  linen: { temperature: 22, blacks: 20, highlights: -24, saturation: -0.15 },
  dusk: { tint: 28, temperature: -20, exposure: -0.35, vignette: 35 },
  ember: { temperature: 42, tint: 12, contrast: 14 },
  frost: { temperature: -36, highlights: 12, vibrance: -25 },
  portrait: { shadows: 24, temperature: 10, clarity: -25 },
  ink: { saturation: -1, contrast: 28, blacks: -24 },
  silver: { saturation: -1, shadows: 24, grain: 12 },
  sepia: { saturation: -1, temperature: 38, tint: 6, grain: 18 },
  matte: { blacks: 38, whites: -26, contrast: -8 },
  cinema: { temperature: -15, tint: -10, contrast: 22, vignette: 40 },
  punch: { contrast: 26, vibrance: 35, sharpen: 24 },
  pastel: { exposure: 0.3, vibrance: -45, blacks: 24 },
  night: { exposure: -0.6, temperature: -28, shadows: 25 },
  beach: { exposure: 0.2, temperature: 20, vibrance: 40 },
  forest: { tint: -22, clarity: 28, shadows: -15 },
  vintage: { grain: 32, blacks: 24, temperature: 24, vignette: 28 },
  crisp: { sharpen: 30, clarity: 32, whites: 10 },
  glow: { exposure: 0.25, clarity: -50, highlights: 24 },
  drama: { shadows: -32, highlights: 32, clarity: 48, vignette: 45 },
};

const preset = z.object({
  name: z.string().min(1).max(64),
  filters: imageFiltersSchema.omit({ lut: true }),
  atlas: z
    .string()
    .max(2000000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/)
    .optional(),
});
export type PhotoPreset = z.infer<typeof preset>;
const key = 'photo.presets';
export async function loadPresets() {
  const parsed = z.array(preset).safeParse(await appSettings.get(key));
  return parsed.success ? parsed.data : [];
}
export async function storePresets(list: PhotoPreset[]) {
  await appSettings.set(key, z.array(preset).parse(list));
}
export async function capturePreset(
  name: string,
  f: ImageFilters,
): Promise<PhotoPreset> {
  const { lut, ...filters } = f;
  if (!lut) return { name, filters };
  const blob = await assetStorage.getAssetBlob(lut.assetId);
  if (!blob || blob.type !== 'image/png' || blob.size > 1500000)
    throw Error('Invalid LUT');
  const atlas = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  return preset.parse({ name, filters, atlas });
}
