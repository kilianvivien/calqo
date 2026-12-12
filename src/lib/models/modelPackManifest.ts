import { z } from 'zod';

/** Pinned manifest for an optional, downloadable open-source model pack
 * (roadmap-1.0 §4.3). Manifests are committed under
 * `src-tauri/resources/models/<pack>-manifest.json` and read by both builds.
 *
 * The schema encodes the policy, so a manifest that breaks it cannot load:
 * - permissive licences only (Apache-2.0 / MIT / BSD), decided 2026-12-11;
 * - every artifact is pinned to the upstream revision commit, over https;
 * - every artifact has an exact size and sha256;
 * - artifact paths are plain relative paths (no traversal, no absolute paths).
 * Weights are data only: executables and native libraries are refused (§4.5). */

export const IMAGING_CAPABILITIES = [
  'cutout',
  'inpaint',
  'upscale',
  'generativeFill',
  'imageGeneration',
] as const;
export type ImagingCapability = (typeof IMAGING_CAPABILITIES)[number];

export function isApiOnly(capability: ImagingCapability) {
  return capability === 'generativeFill' || capability === 'imageGeneration';
}

/** SPDX ids accepted for weights and every other downloaded file. */
export const PERMISSIVE_LICENSES = [
  'Apache-2.0',
  'MIT',
  'BSD-2-Clause',
  'BSD-3-Clause',
] as const;

const SHA256 = /^[0-9a-f]{64}$/;
const REVISION = /^[0-9a-f]{40}$/;
const PACK_ID = /^[a-z0-9][a-z0-9-]{1,63}$/;
/** Extensions that would make a pack carry code. Refused outright. */
const EXECUTABLE_EXTENSIONS =
  /\.(dylib|so|dll|exe|bin\.sh|sh|command|app|js|mjs|wasm|py|node)$/i;

const httpsUrl = z.url().refine((value) => value.startsWith('https://'), {
  message: 'Must be an https URL.',
});

export function isSafeArtifactPath(path: string): boolean {
  if (!path || path.length > 200) return false;
  if (path.startsWith('/') || path.includes('\\')) return false;
  return path
    .split('/')
    .every(
      (segment) =>
        /^[A-Za-z0-9._-]+$/.test(segment) &&
        segment !== '.' &&
        segment !== '..',
    );
}

export const modelPackArtifactSchema = z.object({
  path: z
    .string()
    .refine(isSafeArtifactPath, 'Unsafe artifact path.')
    .refine(
      (path) => !EXECUTABLE_EXTENSIONS.test(path),
      'Model packs may only contain data files.',
    ),
  url: httpsUrl,
  size: z.number().int().positive(),
  sha256: z
    .string()
    .regex(SHA256, 'sha256 must be 64 lowercase hex characters.'),
});

export const modelPackManifestSchema = z
  .object({
    formatVersion: z.literal(1),
    id: z.string().regex(PACK_ID),
    name: z.string().min(1).max(80),
    capability: z
      .enum(IMAGING_CAPABILITIES)
      .refine((value) => !isApiOnly(value), 'This capability is API-only.'),
    upstream: z.object({
      model: z.string().min(1),
      repository: httpsUrl,
      revision: z
        .string()
        .regex(REVISION, 'revision must be a full 40-character commit.'),
    }),
    license: z.object({
      spdx: z.enum(PERMISSIVE_LICENSES),
      url: httpsUrl,
    }),
    /** Inference runtime and version the pack was validated with. */
    runtime: z.object({ name: z.string().min(1), version: z.string().min(1) }),
    minimumFreeBytes: z.number().int().nonnegative(),
    artifacts: z.array(modelPackArtifactSchema).min(1).max(64),
  })
  .superRefine((manifest, ctx) => {
    const seen = new Set<string>();
    manifest.artifacts.forEach((artifact, index) => {
      if (seen.has(artifact.path)) {
        ctx.addIssue({
          code: 'custom',
          path: ['artifacts', index, 'path'],
          message: 'Duplicate artifact path.',
        });
      }
      seen.add(artifact.path);
      if (!artifact.url.includes(manifest.upstream.revision)) {
        ctx.addIssue({
          code: 'custom',
          path: ['artifacts', index, 'url'],
          message: 'Artifact URL must be pinned to the upstream revision.',
        });
      }
    });
  });

export type ModelPackManifest = z.infer<typeof modelPackManifestSchema>;
export type ModelPackArtifact = z.infer<typeof modelPackArtifactSchema>;

export function packDownloadBytes(manifest: ModelPackManifest): number {
  return manifest.artifacts.reduce((sum, artifact) => sum + artifact.size, 0);
}

export type ModelPackStatusKind =
  'not_installed' | 'downloading' | 'installed' | 'error' | 'unsupported';

export interface ModelPackProgress {
  receivedBytes: number;
  totalBytes: number;
  /** Artifact currently downloading or verifying. */
  artifact?: string;
  phase: 'downloading' | 'verifying' | 'finalizing';
}
