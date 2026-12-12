import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  modelPackManifestSchema,
  type ModelPackManifest,
} from '@/lib/models/modelPackManifest';
import { Sha256 } from '@/lib/models/sha256';
import {
  createInstallerModelPackAdapter,
  type InstalledMarker,
  type PackFileSystem,
} from '@/lib/adapters/models/packInstaller';
import { ModelPackError } from '@/lib/adapters/models/ModelPackAdapter';
import {
  BUNDLED_MANIFEST_SOURCES,
  bundledManifests,
  parseManifests,
} from '@/editor/ai/imaging/bundledManifests';
import {
  registerImagingEngine,
  resolveImagingEngine,
  type EngineAvailability,
  type ImagingEngine,
} from '@/editor/ai/imaging/engineRegistry';

const REV = '0123456789abcdef0123456789abcdef01234567';
const encoder = new TextEncoder();

/** TEST FIXTURE ONLY: not a real model. */
function fixtureManifest(files: Record<string, string>): ModelPackManifest {
  return {
    formatVersion: 1,
    id: 'fixture-pack',
    name: 'Fixture pack',
    capability: 'cutout',
    upstream: {
      model: 'test/fixture',
      repository: 'https://example.org/test/fixture',
      revision: REV,
    },
    license: { spdx: 'MIT', url: 'https://example.org/LICENSE' },
    runtime: { name: 'none', version: '0' },
    minimumFreeBytes: 0,
    artifacts: Object.entries(files).map(([path, body]) => ({
      path,
      url: `https://example.org/test/fixture/resolve/${REV}/${path}`,
      size: encoder.encode(body).length,
      sha256: createHash('sha256').update(body).digest('hex'),
    })),
  };
}

describe('model pack manifest', () => {
  const valid = fixtureManifest({ 'onnx/model.onnx': 'weights' });

  it('accepts a pinned, permissive, hashed manifest', () => {
    expect(modelPackManifestSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    [
      'restrictive licence',
      { license: { spdx: 'CC-BY-NC-4.0', url: 'https://x.org' } },
    ],
    ['branch revision', { upstream: { ...valid.upstream, revision: 'main' } }],
  ])('refuses a %s', (_label, patch) => {
    expect(
      modelPackManifestSchema.safeParse({ ...valid, ...patch }).success,
    ).toBe(false);
  });

  it.each([
    ['unpinned URL', { url: 'https://example.org/resolve/main/model.onnx' }],
    ['plain http', { url: valid.artifacts[0].url.replace('https:', 'http:') }],
    ['path traversal', { path: '../evil.onnx' }],
    ['absolute path', { path: '/etc/model.onnx' }],
    ['native library', { path: 'lib/runtime.dylib' }],
    ['WebAssembly code', { path: 'runtime.wasm' }],
    ['uppercase hash', { sha256: 'A'.repeat(64) }],
  ])('refuses an artifact with %s', (_label, patch) => {
    const manifest = {
      ...valid,
      artifacts: [{ ...valid.artifacts[0], ...patch }],
    };
    expect(modelPackManifestSchema.safeParse(manifest).success).toBe(false);
  });

  it('only loads valid bundled manifests (none ship before the B0 spikes)', () => {
    expect(bundledManifests).toHaveLength(BUNDLED_MANIFEST_SOURCES.length);
    const { manifests, errors } = parseManifests({
      'good.json': valid,
      'bad.json': { id: 'x' },
    });
    expect(manifests.map((m) => m.id)).toEqual(['fixture-pack']);
    expect(errors).toHaveLength(1);
  });
});

describe('incremental sha256', () => {
  it('matches node crypto across chunk boundaries', () => {
    for (const length of [0, 1, 55, 56, 63, 64, 65, 1000, 70_001]) {
      const data = new Uint8Array(length).map(
        (_, i) => (i * 31 + length) & 0xff,
      );
      const hash = new Sha256();
      for (let offset = 0; offset < length; offset += 7 + (offset % 61)) {
        hash.update(data.subarray(offset, offset + 7 + (offset % 61)));
      }
      expect(hash.hex(), String(length)).toBe(
        createHash('sha256').update(data).digest('hex'),
      );
    }
  });
});

/** In-memory pack storage with the same marker semantics as OPFS. */
function memoryFs(free: number | null = null) {
  const files = new Map<string, Uint8Array>();
  const markers = new Map<string, InstalledMarker>();
  let discarded = 0;
  const fs: PackFileSystem = {
    supported: () => true,
    async beginStaging(packId, revision) {
      const prefix = `${packId}/${revision}/`;
      return {
        async openWriter(path) {
          const chunks: Uint8Array[] = [];
          return {
            write: async (chunk) => void chunks.push(chunk.slice()),
            close: async () => {
              files.set(
                prefix + path,
                new Uint8Array(chunks.flatMap((c) => [...c])),
              );
            },
          };
        },
        commit: async (marker) => void markers.set(packId, marker),
        discard: async () => {
          discarded += 1;
          for (const key of [...files.keys()])
            if (key.startsWith(prefix)) files.delete(key);
        },
      };
    },
    readMarker: async (packId) => markers.get(packId) ?? null,
    removePack: async (packId) => {
      markers.delete(packId);
      for (const key of [...files.keys()])
        if (key.startsWith(`${packId}/`)) files.delete(key);
    },
    freeBytes: async () => free,
  };
  return { fs, files, markers, discarded: () => discarded };
}

function fetchServing(bodies: Record<string, string>, chunkSize = 3) {
  const requested: string[] = [];
  const fetchFn = async (url: string) => {
    requested.push(url);
    const path = url.split(`${REV}/`)[1];
    const body = bodies[path];
    if (body === undefined) return new Response(null, { status: 404 });
    const bytes = encoder.encode(body);
    let offset = 0;
    return new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.length) return controller.close();
          controller.enqueue(bytes.slice(offset, offset + chunkSize));
          offset += chunkSize;
        },
      }),
    );
  };
  return { fetchFn, requested };
}

describe('pack installer', () => {
  const body = {
    'onnx/model.onnx': 'pretend these are weights',
    'config.json': '{"a":1}',
  };
  let manifest: ModelPackManifest;
  beforeEach(() => {
    manifest = fixtureManifest(body);
  });

  it('downloads, verifies, reports progress and flips to installed last', async () => {
    const { fs, files, markers } = memoryFs();
    const adapter = createInstallerModelPackAdapter(
      fs,
      fetchServing(body).fetchFn,
    );
    expect(await adapter.status(manifest)).toBe('not_installed');
    const phases: string[] = [];
    await adapter.install(manifest, {
      licenseAccepted: true,
      onProgress: (p) => phases.push(p.phase),
    });
    expect(await adapter.status(manifest)).toBe('installed');
    expect(markers.get('fixture-pack')?.revision).toBe(REV);
    expect(
      new TextDecoder().decode(
        files.get(`fixture-pack/${REV}/onnx/model.onnx`),
      ),
    ).toBe(body['onnx/model.onnx']);
    expect(phases).toContain('verifying');
    expect(phases.at(-1)).toBe('finalizing');

    await adapter.remove('fixture-pack');
    expect(await adapter.status(manifest)).toBe('not_installed');
  });

  it('refuses to start without licence acceptance', async () => {
    const { fs, markers } = memoryFs();
    const { fetchFn, requested } = fetchServing(body);
    await expect(
      createInstallerModelPackAdapter(fs, fetchFn).install(manifest, {
        licenseAccepted: false,
      }),
    ).rejects.toMatchObject({ code: 'license_not_accepted' });
    expect(requested).toHaveLength(0);
    expect(markers.size).toBe(0);
  });

  it('refuses when free space is below the pack size', async () => {
    const { fs } = memoryFs(5);
    await expect(
      createInstallerModelPackAdapter(fs, fetchServing(body).fetchFn).install(
        manifest,
        {
          licenseAccepted: true,
        },
      ),
    ).rejects.toMatchObject({ code: 'insufficient_space' });
  });

  it('discards everything on a hash mismatch', async () => {
    const tampered = { ...body, 'config.json': '{"a":2}' }; // same length, other bytes
    const { fs, files, markers, discarded } = memoryFs();
    await expect(
      createInstallerModelPackAdapter(
        fs,
        fetchServing(tampered).fetchFn,
      ).install(manifest, {
        licenseAccepted: true,
      }),
    ).rejects.toBeInstanceOf(ModelPackError);
    expect(markers.size).toBe(0);
    expect(files.size).toBe(0);
    expect(discarded()).toBe(1);
  });

  it('stops reading an artifact larger than declared', async () => {
    const { fs, markers } = memoryFs();
    const bigger = {
      ...body,
      'onnx/model.onnx': `${body['onnx/model.onnx']}!!!!`,
    };
    await expect(
      createInstallerModelPackAdapter(fs, fetchServing(bigger).fetchFn).install(
        manifest,
        {
          licenseAccepted: true,
        },
      ),
    ).rejects.toMatchObject({ code: 'integrity' });
    expect(markers.size).toBe(0);
  });

  it('reports HTTP failures and cancellation without installing', async () => {
    const { fs, markers } = memoryFs();
    await expect(
      createInstallerModelPackAdapter(fs, fetchServing({}).fetchFn).install(
        manifest,
        {
          licenseAccepted: true,
        },
      ),
    ).rejects.toMatchObject({ code: 'download_failed' });

    const controller = new AbortController();
    const install = createInstallerModelPackAdapter(
      fs,
      fetchServing(body, 1).fetchFn,
    ).install(manifest, {
      licenseAccepted: true,
      signal: controller.signal,
      onProgress: (p) => {
        if (p.receivedBytes >= 4) controller.abort();
      },
    });
    await expect(install).rejects.toMatchObject({ name: 'AbortError' });
    expect(markers.size).toBe(0);
  });

  it('treats an older installed revision as not installed', async () => {
    const { fs, markers } = memoryFs();
    markers.set('fixture-pack', {
      packId: 'fixture-pack',
      revision: 'f'.repeat(40),
      installedAt: '',
      artifacts: [],
    });
    expect(await createInstallerModelPackAdapter(fs).status(manifest)).toBe(
      'not_installed',
    );
  });
});

describe('imaging engine registry', () => {
  function engine(
    id: string,
    local: boolean,
    availability: EngineAvailability,
  ): ImagingEngine {
    return {
      id,
      capability: 'upscale',
      label: id,
      capabilities: {
        local,
        ...(local ? { packId: 'pack' } : { provider: 'gemini' as const }),
        maxInputPixels: 1,
        mask: false,
        prompt: false,
        output: 'image',
      },
      availability: async () => availability,
      run: async () => null,
    };
  }

  it('reports none when no engine exists for a capability', async () => {
    expect((await resolveImagingEngine('imageGeneration')).kind).toBe('none');
  });

  it('prefers an installed local engine, then only the API engine the user picked', async () => {
    const offLocal = registerImagingEngine(
      engine('local', true, { ready: false, reason: 'packNotInstalled' }),
    );
    const offApi = registerImagingEngine(engine('api', false, { ready: true }));
    try {
      // Ready API engine, but not chosen: never used silently.
      const unchosen = await resolveImagingEngine('upscale');
      expect(unchosen.kind).toBe('choose');
      if (unchosen.kind === 'choose') {
        expect(unchosen.local.map((c) => c.engine.id)).toEqual(['local']);
        expect(unchosen.api.map((c) => c.engine.id)).toEqual(['api']);
      }
      const chosen = await resolveImagingEngine('upscale', 'api');
      expect(chosen.kind === 'ready' && chosen.engine.id).toBe('api');

      offLocal();
      const offReady = registerImagingEngine(
        engine('local2', true, { ready: true }),
      );
      const local = await resolveImagingEngine('upscale', 'api');
      expect(local.kind === 'ready' && local.engine.id).toBe('local2');
      offReady();
    } finally {
      offLocal();
      offApi();
    }
  });

  it('requires local engines to name a pack and API engines a provider', () => {
    const bad = engine('bad', true, { ready: true });
    delete bad.capabilities.packId;
    expect(() => registerImagingEngine(bad)).toThrow(/model pack/);
  });
});
