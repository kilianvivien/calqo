import { describe, expect, it, vi } from 'vitest';
import type { FileSink } from '@/lib/adapters';
import { exportArchive } from '@/editor/export/exportArchive';
import { zipBytes } from '@/editor/export/zip';

const file = (name: string, size = 100) => ({
  name,
  data: new Uint8Array(size).fill(name.charCodeAt(0)),
});
const job =
  ({ name, data }: ReturnType<typeof file>) =>
  async () => ({ name, blob: new Blob([data]) });
const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

function memorySink() {
  const parts: BlobPart[] = [];
  const sink: FileSink & { state: string; blob: () => Blob } = {
    state: 'open',
    blob: () => new Blob(parts),
    write: async (data) => void parts.push(data),
    close: async () => {
      sink.state = 'closed';
      return { path: '/tmp/out.zip', cancelled: false };
    },
    abort: async () => void (sink.state = 'aborted'),
  };
  return sink;
}
const { signal } = new AbortController();

describe('exportArchive', () => {
  it('writes the same archive as the in-memory encoder', async () => {
    const files = [file('a.png'), file('fr/é.png', 2_000_000), file('c.svg', 0)];
    const saved: [Blob, string][] = [];
    const progress = vi.fn();
    const result = await exportArchive({
      files: files.map(job),
      name: 'kit.zip',
      signal,
      onProgress: progress,
      savePart: async (blob, name) => void saved.push([blob, name]),
    });
    expect(result).toEqual({ parts: 1, path: null });
    expect(saved[0][1]).toBe('kit.zip');
    expect(await bytes(saved[0][0])).toEqual(zipBytes(files));
    expect(progress.mock.calls).toEqual([[1], [2], [3]]);
  });

  it('streams a large batch to the chosen file', async () => {
    const sink = memorySink();
    const files = [file('a.png'), file('b.png')];
    const savePart = vi.fn();
    const result = await exportArchive({
      files: files.map(job),
      name: 'kit.zip',
      signal,
      expectedBytes: 10_000,
      partBytes: 50,
      openSink: async () => sink,
      savePart,
    });
    expect(result).toEqual({ parts: 1, path: '/tmp/out.zip' });
    expect(sink.state).toBe('closed');
    expect(savePart).not.toHaveBeenCalled();
    expect(await bytes(sink.blob())).toEqual(zipBytes(files));
  });

  it('saves numbered parts, each before the next file is rendered', async () => {
    const steps: string[] = [];
    const files = ['a', 'b', 'c', 'd', 'e'].map((name) => file(name));
    const result = await exportArchive({
      files: files.map((entry) => async () => {
        steps.push(entry.name);
        return job(entry)();
      }),
      name: 'kit.zip',
      signal,
      partBytes: 300,
      savePart: async (_, name) => void steps.push(name),
    });
    expect(result.parts).toBe(3);
    expect(steps).toEqual(
      ['a', 'b', 'c', 'kit-1.zip', 'd', 'e', 'kit-2.zip', 'kit-3.zip'],
    );
  });

  it('stops between files and discards the partial file', async () => {
    const controller = new AbortController();
    const sink = memorySink();
    const third = vi.fn(job(file('c')));
    await expect(
      exportArchive({
        files: [
          job(file('a')),
          async () => {
            controller.abort();
            return job(file('b'))();
          },
          third,
        ],
        name: 'kit.zip',
        signal: controller.signal,
        expectedBytes: 1000,
        partBytes: 10,
        openSink: async () => sink,
        savePart: vi.fn(),
      }),
    ).rejects.toThrow();
    expect(third).not.toHaveBeenCalled();
    expect(sink.state).toBe('aborted');
  });

  it('refuses two files with one name', async () => {
    await expect(
      exportArchive({
        files: [job(file('a')), job(file('a'))],
        name: 'kit.zip',
        signal,
        savePart: vi.fn(),
      }),
    ).rejects.toThrow('Duplicate');
  });
});
