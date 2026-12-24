import {
  isApiOnly,
  type ImagingCapability,
} from '@/lib/models/modelPackManifest';
import type { AiProviderId } from '@/editor/ai/aiSettings';

/** Per-capability engine registry for AI imaging (roadmap-1.0 §4.3).
 *
 * Each capability (cutout, inpaint, upscale, generativeFill, imageGeneration)
 * can have local engines, which wrap an installed open-source model pack, and
 * API engines, which use a configured provider with the user's own key.
 * Callers read capabilities, never engine ids. Both kinds produce the same
 * non-destructive raster op (§4.1) recording the engine and revision/provider. */

export interface ImagingEngineCapabilities {
  local: boolean;
  /** Model pack a local engine needs. */
  packId?: string;
  /** System framework a local engine is part of; it needs no model pack. */
  system?: 'apple-vision';
  /** Provider an API engine calls. */
  provider?: AiProviderId;
  /** Largest input the engine accepts, in pixels (w × h). */
  maxInputPixels: number;
  mask: boolean;
  prompt: boolean;
  output: 'image' | 'mask';
}

export type EngineAvailability =
  | { ready: true }
  | { ready: false; reason: 'packNotInstalled' | 'noKey' | 'unsupported' };

export interface ImagingRunOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface ImagingEngine<TInput = unknown, TOutput = unknown> {
  id: string;
  capability: ImagingCapability;
  /** i18n key or provider label shown to the user. */
  label: string;
  capabilities: ImagingEngineCapabilities;
  availability(): Promise<EngineAvailability>;
  run(input: TInput, options?: ImagingRunOptions): Promise<TOutput>;
}

const engines = new Map<string, ImagingEngine>();

export function registerImagingEngine(engine: ImagingEngine): () => void {
  if (engine.capabilities.local && isApiOnly(engine.capability)) {
    throw Error('This capability is API-only.');
  }
  if (
    engine.capabilities.local &&
    !engine.capabilities.packId &&
    !engine.capabilities.system
  ) {
    throw new Error(
      `Local imaging engine "${engine.id}" must name its model pack.`,
    );
  }
  if (!engine.capabilities.local && !engine.capabilities.provider) {
    throw new Error(
      `API imaging engine "${engine.id}" must name its provider.`,
    );
  }
  engines.set(engine.id, engine);
  return () => {
    if (engines.get(engine.id) === engine) engines.delete(engine.id);
  };
}

export function listImagingEngines(
  capability: ImagingCapability,
): ImagingEngine[] {
  return [...engines.values()].filter(
    (engine) => engine.capability === capability,
  );
}

export interface EngineChoice {
  engine: ImagingEngine;
  availability: EngineAvailability;
}

export type EngineResolution =
  | { kind: 'ready'; engine: ImagingEngine }
  /** Nothing is ready: offer "Install model (size, licence)" and "Use <provider> API". */
  | { kind: 'choose'; local: EngineChoice[]; api: EngineChoice[] }
  /** No engine exists for this capability in this build. */
  | { kind: 'none' };

/** Pick the engine a tool should use: an installed local engine first, then the
 * user's preferred API engine if it is ready. Otherwise return the choices,
 * and never fall back to an API engine the user did not pick: an API call
 * sends their image to a provider, so it must be a deliberate choice. */
export async function resolveImagingEngine(
  capability: ImagingCapability,
  preferredApiEngineId?: string | null,
): Promise<EngineResolution> {
  const candidates = listImagingEngines(capability);
  if (candidates.length === 0) return { kind: 'none' };
  const choices: EngineChoice[] = await Promise.all(
    candidates.map(async (engine) => ({
      engine,
      availability: await engine
        .availability()
        .catch((): EngineAvailability => ({
          ready: false,
          reason: 'unsupported',
        })),
    })),
  );
  const local = choices.filter((choice) => choice.engine.capabilities.local);
  const api = choices.filter((choice) => !choice.engine.capabilities.local);
  const readyLocal = local.find((choice) => choice.availability.ready);
  if (readyLocal) return { kind: 'ready', engine: readyLocal.engine };
  const preferred = api.find(
    (choice) => choice.engine.id === preferredApiEngineId,
  );
  if (preferred?.availability.ready)
    return { kind: 'ready', engine: preferred.engine };
  return { kind: 'choose', local, api };
}
