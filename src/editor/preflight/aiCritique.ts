import type { CalqoArtboard, CalqoLayer, CalqoProject } from '@/lib/schema';
import type { AIProvider } from '@/editor/ai/AIProvider';
import type { CompletionImage, JsonOutputSchema } from '@/editor/ai/completion';
import { repairJsonLikeResponse } from '@/editor/ai/validation';
import type { PreflightIssue } from './preflight';

/** Optional AI critique (1.2, Phase 5). The request is built in full before
 * anything is sent, so the author sees exactly what would be shared: the
 * text below and, if they allow it, a small preview image. Nothing else
 * leaves the device. Suggestions come back as a list the author approves one
 * at a time; each is validated against the artboard first. */

export interface CritiqueRequest {
  system: string;
  user: string;
  image?: CompletionImage;
}

export interface CritiqueChange {
  text?: string;
  fontSize?: number;
  color?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface CritiqueSuggestion {
  id: string;
  title: string;
  detail: string;
  layerId?: string;
  change?: CritiqueChange;
}

export const CRITIQUE_SCHEMA: JsonOutputSchema = {
  name: 'calqo_critique',
  schema: {
    type: 'object',
    properties: {
      suggestions: {
        type: 'array',
        maxItems: 8,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            detail: { type: 'string' },
            layerId: { type: 'string' },
            change: {
              type: 'object',
              properties: {
                text: { type: 'string' },
                fontSize: { type: 'number' },
                color: { type: 'string' },
                x: { type: 'number' },
                y: { type: 'number' },
                w: { type: 'number' },
                h: { type: 'number' },
              },
            },
          },
          required: ['title', 'detail'],
        },
      },
    },
    required: ['suggestions'],
  },
};

const SYSTEM = `You review static social media graphics for a designer.
Give at most 8 specific, practical suggestions about hierarchy, legibility,
spacing, alignment, contrast and copy length. Refer to layers by their id.
When a suggestion is a concrete edit, add "change" with only these fields:
text (new copy in the given locale), fontSize (px), color (#RRGGBB), x, y, w,
h (px in artboard coordinates). Leave "change" out for general advice.
Reply with JSON: {"suggestions":[{"title","detail","layerId","change"}]}.`;

function flatten(layers: CalqoLayer[], ox = 0, oy = 0): { layer: CalqoLayer; x: number; y: number }[] {
  return layers.flatMap((layer) => {
    const x = ox + layer.x;
    const y = oy + layer.y;
    const self = { layer, x, y };
    return layer.type === 'group' ? [self, ...flatten(layer.children, x, y)] : [self];
  });
}

const round = (n: number) => Math.round(n);

function describeLayer(entry: { layer: CalqoLayer; x: number; y: number }, locale: string): string {
  const { layer, x, y } = entry;
  const parts = [
    `id=${layer.id}`,
    `type=${layer.type}`,
    `name=${JSON.stringify(layer.name.slice(0, 60))}`,
    `box=${round(x)},${round(y)},${round(layer.w)}x${round(layer.h)}`,
  ];
  if (!layer.visible) parts.push('hidden');
  if (layer.type === 'text') {
    parts.push(`text=${JSON.stringify((layer.text[locale] ?? '').slice(0, 300))}`);
    parts.push(`font=${layer.style.fontFamily} ${layer.style.fontWeight} ${round(layer.style.fontSize)}px`);
    parts.push(`color=${layer.style.color}`, `align=${layer.style.align}`);
  } else if (layer.type === 'list') {
    parts.push(`items=${JSON.stringify(layer.items.map((i) => (i.text[locale] ?? '').slice(0, 120)))}`);
  } else if (layer.type === 'shape') {
    parts.push(`shape=${layer.shape}`);
    if (layer.fill.type === 'solid') parts.push(`fill=${layer.fill.color}`);
  }
  return `- ${parts.join(' ')}`;
}

/** Build the request exactly as it would be sent. Asset bytes, other
 * artboards, file names and settings are never included. */
export function buildCritiqueRequest(
  project: CalqoProject,
  artboard: CalqoArtboard,
  locale: string,
  issues: PreflightIssue[],
  image?: CompletionImage,
): CritiqueRequest {
  const background =
    artboard.background.type === 'solid' ? artboard.background.color : artboard.background.type;
  const findings = issues
    .filter((issue) => issue.artboardId === artboard.id)
    .slice(0, 30)
    .map((issue) => `- ${issue.kind}${issue.layerId ? ` (layer ${issue.layerId})` : ''}${issue.locale ? ` [${issue.locale}]` : ''}`);
  const user = [
    `Artboard: ${artboard.width}x${artboard.height} px (${artboard.preset}), background ${background}.`,
    `Locale: ${locale}. Project languages: ${project.contentLocales.join(', ')}.`,
    'Layers, bottom to top:',
    ...flatten(artboard.layers).map((entry) => describeLayer(entry, locale)),
    findings.length ? 'Local checks already found:' : 'Local checks found nothing.',
    ...findings,
  ].join('\n');
  return { system: SYSTEM, user, ...(image ? { image } : {}) };
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Keep only well-formed suggestions that point at layers on this artboard. */
export function parseCritique(raw: string, artboard: CalqoArtboard): CritiqueSuggestion[] {
  const parsed = repairJsonLikeResponse(raw).value as { suggestions?: unknown } | undefined;
  const list = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];
  const ids = new Set(flatten(artboard.layers).map((entry) => entry.layer.id));
  const limit = Math.max(artboard.width, artboard.height) * 2;
  const num = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;
  const out: CritiqueSuggestion[] = [];
  for (const [index, item] of list.slice(0, 8).entries()) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, 120) : '';
    const detail = typeof entry.detail === 'string' ? entry.detail.trim().slice(0, 600) : '';
    if (!title) continue;
    const layerId = typeof entry.layerId === 'string' && ids.has(entry.layerId) ? entry.layerId : undefined;
    let change: CritiqueChange | undefined;
    if (layerId && entry.change && typeof entry.change === 'object') {
      const c = entry.change as Record<string, unknown>;
      change = {
        ...(typeof c.text === 'string' && c.text.trim() ? { text: c.text.slice(0, 1000) } : {}),
        ...(num(c.fontSize, 4, 1000) !== undefined ? { fontSize: num(c.fontSize, 4, 1000) } : {}),
        ...(typeof c.color === 'string' && HEX.test(c.color) ? { color: c.color.toUpperCase() } : {}),
        ...(num(c.x, -limit, limit) !== undefined ? { x: num(c.x, -limit, limit) } : {}),
        ...(num(c.y, -limit, limit) !== undefined ? { y: num(c.y, -limit, limit) } : {}),
        ...(num(c.w, 1, limit) !== undefined ? { w: num(c.w, 1, limit) } : {}),
        ...(num(c.h, 1, limit) !== undefined ? { h: num(c.h, 1, limit) } : {}),
      };
      if (!Object.keys(change).length) change = undefined;
    }
    out.push({ id: `s${index}`, title, detail, ...(layerId ? { layerId } : {}), ...(change ? { change } : {}) });
  }
  return out;
}

export async function requestCritique(
  provider: AIProvider,
  request: CritiqueRequest,
  artboard: CalqoArtboard,
  signal?: AbortSignal,
): Promise<CritiqueSuggestion[]> {
  if (!provider.complete) throw new Error('This provider cannot review designs.');
  const result = await provider.complete({
    system: request.system,
    user: request.user,
    images: request.image ? [request.image] : undefined,
    format: 'json',
    schema: CRITIQUE_SCHEMA,
    signal,
  });
  return parseCritique(result.text, artboard);
}
