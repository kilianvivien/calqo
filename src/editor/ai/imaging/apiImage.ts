import { DOCUMENT_LIMITS, assertRasterBudget } from '@/lib/schema/budgets';
import {
  aiSettingsStore,
  PROVIDER_PRESETS,
  type AiProviderId,
} from '../aiSettings';
import { createDeadline } from '../completion';

/** Shared by every OpenAI image engine (B5 and B10). */
export const OPENAI_IMAGE_MODEL = 'gpt-image-2.6-sunburst';
export const OPENAI_IMAGE_LABEL = 'OpenAI · GPT Image 2.6 Sunburst';
export const GEMINI_IMAGE_MODEL = 'gemini-nano-banana-3';
export const GEMINI_IMAGE_LABEL = 'Gemini · Nano Banana 3';

/** A provider image with its decoded size. */
export interface ApiImage {
  blob: Blob;
  width: number;
  height: number;
}

export function imagingKey(provider: AiProviderId): string {
  return aiSettingsStore.getState().settings.providers[provider].apiKey.trim();
}

/** Trust the bytes, never the declared type. */
function sniff(bytes: Uint8Array): string | null {
  const at = (offset: number, values: number[]) =>
    values.every((value, i) => bytes[offset + i] === value);
  if (at(0, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50]))
    return 'image/webp';
  return null;
}

/** Decode inline base64 only. A reply that points at a URL is refused, so a
 * provider can never make Calqo fetch another address. */
export async function decodeApiImage(encoded: unknown): Promise<ApiImage> {
  if (
    typeof encoded !== 'string' ||
    encoded.length > Math.ceil((DOCUMENT_LIMITS.assetBytes * 4) / 3) + 4
  )
    throw Error('Invalid image');
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const type = sniff(bytes);
  if (!type) throw Error('Invalid image');
  const blob = new Blob([bytes], { type });
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  bitmap.close();
  assertRasterBudget(width, height, 1);
  return { blob, width, height };
}

/** One request with the shared timeout. Errors never carry the response body,
 * because a provider can echo the prompt or the key in it. */
export async function requestImage(
  url: string,
  init: RequestInit,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  const deadline = createDeadline(signal, 180_000, 180_000);
  try {
    const response = await fetch(url, {
      ...init,
      method: 'POST',
      signal: deadline.signal,
      redirect: 'error',
    });
    if (!response.ok) throw Error(`Image request failed (${response.status})`);
    return await response.json();
  } finally {
    deadline.dispose();
  }
}

export function openAiPayload(reply: unknown): unknown {
  return (reply as { data?: { b64_json?: unknown }[] }).data?.[0]?.b64_json;
}

/** The last image part is the answer. Earlier ones can be drafts. */
export function geminiPayload(reply: unknown): unknown {
  const parts = (
    reply as {
      candidates?: {
        content?: {
          parts?: { thought?: boolean; inlineData?: { data?: unknown } }[];
        };
      }[];
    }
  ).candidates?.[0]?.content?.parts;
  return parts?.filter((part) => !part.thought && part.inlineData).at(-1)
    ?.inlineData?.data;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function requestGeminiImage(
  parts: unknown[],
  imageConfig: {
    imageSize?: string;
    aspectRatio?: string;
    imageOutputOptions?: { mimeType: string };
  },
  signal?: AbortSignal,
): Promise<ApiImage> {
  const key = imagingKey('gemini');
  if (!key) throw Error('Missing key');
  const reply = await requestImage(
    `${PROVIDER_PRESETS.gemini.baseUrl}/models/${GEMINI_IMAGE_MODEL}:generateContent`,
    {
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig,
        },
      }),
    },
    signal,
  );
  return decodeApiImage(geminiPayload(reply));
}
