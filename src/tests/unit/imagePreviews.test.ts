import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const run = vi.fn();
const blobs = new Map<string, Blob>();
vi.mock('@/lib/adapters', () => ({
  assetStorage: { getAssetBlob: async (id: string) => blobs.get(id) ?? null },
  imageDecoder: { run: (...args: unknown[]) => run(...args) },
}));

import {
  acquirePreview,
  previewCacheUsage,
  previewScale,
  releaseUnusedPreviews,
  type Preview,
} from '@/editor/canvas/imagePreviews';
import { createDecodeQueue } from '@/editor/canvas/decodeQueue';
import { readImageSize } from '@/lib/utils/imageHeader';

function png(width: number, height: number) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}
const load = (id: string, size = { width: 1000, height: 750 }) => {
  let release = () => {};
  const ready = new Promise<Preview | null>((resolve) => {
    release = acquirePreview(id, undefined, size, resolve);
  });
  return { ready, release: () => release() };
};

describe('image previews', () => {
  const closed: number[] = [];
  beforeEach(() => {
    closed.length = 0;
    blobs.clear();
    for (const id of ['a', 'b'])
      blobs.set(id, new Blob([png(6000, 4000)], { type: 'image/png' }));
    run.mockReset();
    run.mockImplementation(async (_kind, { scale }: { scale: number }) => ({
      image: {
        width: 6000 * scale,
        height: 4000 * scale,
        close: () => closed.push(scale),
      },
      width: 6000,
      height: 4000,
    }));
  });
  afterEach(() => releaseUnusedPreviews());

  it('keeps a camera photo at the size it is shown and shares it', async () => {
    const one = load('a'),
      two = load('a');
    const [first, second] = await Promise.all([one.ready, two.ready]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(first).toMatchObject({ width: 6000, image: { width: 1500 } });
    expect(previewCacheUsage()).toEqual({
      total: 1500 * 1000 * 4,
      used: 1500 * 1000 * 4,
      count: 1,
    });
    one.release();
    releaseUnusedPreviews();
    expect(closed).toEqual([]);
    two.release();
    releaseUnusedPreviews();
    expect(closed).toEqual([0.25]);
    expect(previewCacheUsage().total).toBe(0);
  });

  it('closes a picture nobody waits for any more', async () => {
    let finish = () => {};
    const image = { width: 1500, height: 1000, close: vi.fn() };
    run.mockImplementation(
      () => new Promise((done) => (finish = () => done({ image, width: 6000, height: 4000 }))),
    );
    const { release, ready } = load('b');
    void ready.then(() => expect.unreachable('a stale picture was shown'));
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    release();
    finish();
    await vi.waitFor(() => expect(image.close).toHaveBeenCalled());
    expect(previewCacheUsage().count).toBe(0);
  });

  it('reports a missing asset', async () => {
    expect(await load('none').ready).toBeNull();
  });

  it('asks for enough pixels, including inside a crop', () => {
    const photo = { width: 8000, height: 4000 };
    expect(previewScale(photo, { width: 1000, height: 500 })).toBe(0.125);
    expect(previewScale(photo, { width: 1100, height: 100 })).toBe(0.25);
    expect(previewScale(photo, { width: 9000, height: 10 })).toBe(1);
    expect(
      previewScale(photo, { width: 1000, height: 500, crop: { w: 1000, h: 500 } }),
    ).toBe(1);
  });

  it('limits decoding by pixels, and drops cancelled work', async () => {
    const enqueue = createDecodeQueue(() => 10);
    const started: string[] = [];
    const finish: Record<string, () => void> = {};
    const job = (name: string, cost: number, signal = new AbortController().signal) =>
      enqueue(
        cost,
        () => {
          started.push(name);
          return new Promise<void>((done) => (finish[name] = done));
        },
        signal,
      );
    const cancel = new AbortController();
    void job('huge', 50);
    void job('a', 6);
    const dropped = job('gone', 1, cancel.signal);
    void job('b', 4);
    void job('c', 1);
    expect(started).toEqual(['huge']);
    cancel.abort();
    await expect(dropped).rejects.toThrow('Cancelled');
    finish.huge();
    await vi.waitFor(() => expect(started).toEqual(['huge', 'a', 'b']));
    finish.a();
    await vi.waitFor(() => expect(started).toEqual(['huge', 'a', 'b', 'c']));
  });
});

describe('readImageSize', () => {
  it('reads PNG and JPEG and refuses the rest', () => {
    expect(readImageSize(png(12, 34))).toEqual({ width: 12, height: 34 });
    const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc2, 0, 11, 8, 0, 20, 1, 0];
    expect(readImageSize(Uint8Array.from(jpeg))).toEqual({ width: 256, height: 20 });
    expect(readImageSize(Uint8Array.from(jpeg.slice(0, 12)))).toBeNull();
    expect(readImageSize(new Uint8Array(3))).toBeNull();
    expect(readImageSize(new TextEncoder().encode('<svg xmlns="...">'))).toBeNull();
  });
});
