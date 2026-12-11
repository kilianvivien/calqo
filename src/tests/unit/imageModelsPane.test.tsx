import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ModelPackManifest } from '@/lib/models/modelPackManifest';
import type { ModelPackInstallOptions } from '@/lib/adapters/models/ModelPackAdapter';

/** TEST FIXTURE ONLY: not a real model. */
const fixture: ModelPackManifest = vi.hoisted(() => {
  const REV = '0123456789abcdef0123456789abcdef01234567';
  return {
    formatVersion: 1 as const,
    id: 'fixture-cutout',
    name: 'Fixture cutout',
    capability: 'cutout' as const,
    upstream: {
      model: 'test/fixture',
      repository: 'https://example.org/t',
      revision: REV,
    },
    license: {
      spdx: 'Apache-2.0' as const,
      url: 'https://example.org/LICENSE',
    },
    runtime: { name: 'none', version: '0' },
    minimumFreeBytes: 0,
    artifacts: [
      {
        path: 'model.onnx',
        url: `https://example.org/t/resolve/${REV}/model.onnx`,
        size: 5 * 1024 * 1024,
        sha256: 'a'.repeat(64),
      },
    ],
  };
});

const packs = vi.hoisted(() => ({
  status: vi.fn(),
  install: vi.fn(),
  remove: vi.fn(),
  freeBytes: vi.fn(),
}));
const settings = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@/lib/adapters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/adapters')>()),
  modelPacks: packs,
  appSettings: settings,
}));
vi.mock('@/editor/ai/imaging/bundledManifests', () => ({
  bundledManifests: [fixture],
  manifestsFor: (capability: string) =>
    capability === 'cutout' ? [fixture] : [],
  findManifest: (id: string) => (id === fixture.id ? fixture : undefined),
}));

import { ImageModelsPane } from '@/app/shell/ImageModelsPane';
import { useImagingStore } from '@/editor/ai/imaging/imagingStore';
import { DEFAULT_FEATURE_FLAGS, useFlagsStore } from '@/lib/flags';

function enableImaging(enabled = true) {
  useFlagsStore.setState({
    flags: { ...DEFAULT_FEATURE_FLAGS, smartCutout: enabled },
    loaded: true,
  });
}

describe('Settings ▸ Image models', () => {
  beforeEach(() => {
    packs.status.mockReset().mockResolvedValue('not_installed');
    packs.install.mockReset().mockResolvedValue(undefined);
    packs.remove.mockReset().mockResolvedValue(undefined);
    settings.get.mockReset().mockResolvedValue(null);
    settings.set.mockReset().mockResolvedValue(undefined);
    useImagingStore.setState({ packs: {}, apiEngines: {}, loaded: false });
    enableImaging();
  });

  it('stays hidden while no imaging tool is enabled in Labs', () => {
    enableImaging(false);
    const { container } = render(<ImageModelsPane />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows size and licence, and installs only after the licence is accepted', async () => {
    render(<ImageModelsPane />);
    fireEvent.click(await screen.findByRole('button', { name: /Install/ }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('5.0 MB');
    expect(dialog).toHaveTextContent('Apache-2.0');
    expect(dialog).toHaveTextContent('test/fixture');

    // Cancelling the dialog downloads nothing.
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(packs.install).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Install/ }));
    fireEvent.click(
      await screen.findByRole('button', {
        name: /Accept licence and download/,
      }),
    );
    await waitFor(() => expect(packs.install).toHaveBeenCalledTimes(1));
    const [manifest, options] = packs.install.mock.calls[0] as [
      ModelPackManifest,
      ModelPackInstallOptions,
    ];
    expect(manifest.id).toBe('fixture-cutout');
    expect(options.licenseAccepted).toBe(true);
    await waitFor(() =>
      expect(useImagingStore.getState().packs['fixture-cutout']?.status).toBe(
        'installed',
      ),
    );
    expect(
      await screen.findByRole('button', { name: /Remove/ }),
    ).toBeInTheDocument();
  });

  it('reports progress and returns to not installed on cancel', async () => {
    let options: ModelPackInstallOptions | undefined;
    packs.install.mockImplementation(
      (_m: ModelPackManifest, opts: ModelPackInstallOptions) =>
        new Promise((_resolve, reject) => {
          options = opts;
          opts.onProgress?.({
            receivedBytes: 1,
            totalBytes: 4,
            phase: 'downloading',
          });
          opts.signal?.addEventListener('abort', () =>
            reject(new DOMException('cancelled', 'AbortError')),
          );
        }),
    );
    render(<ImageModelsPane />);
    await act(() => useImagingStore.getState().load());
    act(() => void useImagingStore.getState().install(fixture, true));

    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(useImagingStore.getState().packs['fixture-cutout']?.status).toBe(
        'not_installed',
      ),
    );
    expect(options?.signal?.aborted).toBe(true);
  });

  it('shows install errors and removes an installed pack', async () => {
    packs.install.mockRejectedValueOnce(
      new Error('fixture.onnx failed its integrity check.'),
    );
    render(<ImageModelsPane />);
    await act(() => useImagingStore.getState().install(fixture, true));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'integrity check',
    );
    expect(useImagingStore.getState().packs['fixture-cutout']?.status).toBe(
      'error',
    );

    packs.status.mockResolvedValue('installed');
    await act(() => useImagingStore.getState().refresh());
    fireEvent.click(await screen.findByRole('button', { name: /Remove/ }));
    await waitFor(() =>
      expect(packs.remove).toHaveBeenCalledWith('fixture-cutout'),
    );
    await waitFor(() =>
      expect(useImagingStore.getState().packs['fixture-cutout']?.status).toBe(
        'not_installed',
      ),
    );
  });

  it('persists only the API engine id, never a key', () => {
    useImagingStore.getState().setApiEngine('cutout', 'gemini-cutout');
    expect(settings.set).toHaveBeenCalledWith('imaging.engines', {
      cutout: 'gemini-cutout',
    });
  });
});
