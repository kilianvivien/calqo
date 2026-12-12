import { z } from 'zod';
import type { AIProvider } from '@/editor/ai/AIProvider';
import { resizeHintsSchema, type CalqoArtboard } from '@/lib/schema';

export async function suggestAnchors(
  provider: AIProvider,
  source: CalqoArtboard,
  signal?: AbortSignal,
) {
  if (!provider.complete) throw Error('AI unavailable');
  const { text } = await provider.complete({
    format: 'json',
    signal,
    system:
      'Suggest responsive layout constraints for social post layers. Return JSON {"hints":[{"horizontal":"start","vertical":"end","keepAspect":true}]} with one object per layer in input order. Each axis accepts start (pin near edge), end (pin far edge), center or scale (proportional). Preserve the aspect of logos and foreground subjects. Stretch backgrounds.',
    user: JSON.stringify({
      width: source.width,
      height: source.height,
      layers: source.layers.map(({ type, x, y, w, h }) => ({
        type,
        x,
        y,
        w,
        h,
      })),
    }),
  });
  return z
    .object({
      hints: z.array(resizeHintsSchema.strict()).length(source.layers.length),
    })
    .strict()
    .parse(JSON.parse(text)).hints;
}
