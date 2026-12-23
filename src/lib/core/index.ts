import wasmUrl from './calqo_core.wasm?url';

/**
 * Loader for the shared Rust core (`src-tauri/core`), compiled to WebAssembly.
 * Nothing else may import the module. It is fetched the first time a job needs
 * it, normally inside the compute worker, and `loadCore` resolves to null where
 * the browser cannot run it, so callers keep their TypeScript version.
 *
 * Which jobs use it is decided by measurement; see `docs/performance/core.md`.
 */

const ABI = 1;
/** A larger module is dropped after the job: its memory never shrinks. */
const KEEP_BYTES = 64 * 1024 ** 2;

interface Exports {
  memory: WebAssembly.Memory;
  abi(): number;
  alloc(length: number): number;
  dealloc(pointer: number, length: number): void;
  crc32_update(crc: number, data: number, length: number): number;
  color_key(...args: number[]): number;
  heal(...args: number[]): number;
  packbits_planes(...args: number[]): number;
  gif_frame(...args: number[]): number;
}

export class CoreError extends Error {
  constructor(readonly code: number) {
    super(
      ['Not enough memory.', 'Invalid input.', 'Truncated input.', 'Input too large.'][
        code
      ] ?? 'The core failed.',
    );
    this.name = 'CoreError';
  }
}

export interface CoreColorKeyPass {
  /** `#rrggbb`. */
  color: string;
  tolerance: number;
  softness: number;
  connected: boolean;
}

export interface CoreTile {
  left: number;
  top: number;
  width: number;
  height: number;
  halo: number;
}

type Bytes = Uint8Array | Uint8ClampedArray;

function bind(raw: Exports) {
  /** Copy inputs in, run, and free them again whatever happens. */
  function call<T>(
    inputs: (Bytes | number)[],
    run: (...pointers: number[]) => T,
  ): T {
    const held: [number, number][] = [];
    try {
      for (const input of inputs) {
        const length = typeof input === 'number' ? input : input.length;
        const pointer = raw.alloc(length) >>> 0;
        if (!pointer) throw new CoreError(0);
        held.push([pointer, length]);
        const target = new Uint8Array(raw.memory.buffer, pointer, length);
        if (typeof input === 'number') target.fill(0);
        else target.set(input);
      }
      return run(...held.map(([pointer]) => pointer));
    } finally {
      for (const [pointer, length] of held) raw.dealloc(pointer, length);
    }
  }
  const check = (code: number) => {
    if (code) throw new CoreError(code);
  };
  const copy = (pointer: number, length: number) =>
    new Uint8Array(raw.memory.buffer, pointer, length).slice();

  return {
    crc32(data: Bytes, crc = 0): number {
      if (!data.length) return crc;
      return call([data], (at) => raw.crc32_update(crc, at, data.length)) >>> 0;
    },
    /** Lowers alpha in place. */
    colorKey(
      pixels: Bytes,
      width: number,
      height: number,
      passes: CoreColorKeyPass[],
    ): void {
      call([pixels], (at) => {
        for (const pass of passes)
          check(
            raw.color_key(
              at,
              pixels.length,
              width,
              height,
              parseInt(pass.color.replace('#', ''), 16),
              pass.tolerance,
              pass.softness,
              Number(pass.connected),
            ),
          );
        pixels.set(new Uint8Array(raw.memory.buffer, at, pixels.length));
      });
    },
    /** Heals tiles of one photo, which is copied across only once. `mask`
     * has one byte per pixel of the tile grown by its halo; `out` holds the
     * tile's own pixels and receives the result. */
    heal(
      photo: Bytes,
      width: number,
      height: number,
      tiles: Iterable<{ tile: CoreTile; mask: Bytes; out: Bytes }>,
    ): void {
      call([photo], (at) => {
        for (const { tile, mask, out } of tiles)
          call([mask, out], (maskAt, outAt) => {
            check(
              raw.heal(
                at,
                photo.length,
                width,
                height,
                tile.left,
                tile.top,
                tile.width,
                tile.height,
                tile.halo,
                maskAt,
                mask.length,
                outAt,
                out.length,
              ),
            );
            out.set(new Uint8Array(raw.memory.buffer, outAt, out.length));
          });
      });
    },
    /** Photoshop RLE planes, row lengths first, to RGBA. */
    packbitsPlanes(
      input: Bytes,
      width: number,
      height: number,
      channels: number,
    ): Uint8Array {
      const length = width * height * 4;
      return call([input, length], (from, to) => {
        check(
          raw.packbits_planes(
            from,
            input.length,
            width,
            height,
            channels,
            to,
            length,
          ),
        );
        return copy(to, length);
      });
    },
    /** One GIF frame, without the file signature and trailer. */
    gifFrame(
      rgba: Bytes,
      width: number,
      height: number,
      delayMs: number,
      repeat: number,
      first: boolean,
    ): Uint8Array {
      return call([rgba, 8], (at, result) => {
        check(
          raw.gif_frame(
            at,
            rgba.length,
            width,
            height,
            Math.round(delayMs / 10),
            repeat,
            Number(first),
            result,
          ),
        );
        const [pointer, length] = new Uint32Array(raw.memory.buffer, result, 2);
        const bytes = copy(pointer, length);
        raw.dealloc(pointer, length);
        return bytes;
      });
    },
  };
}

export type Core = ReturnType<typeof bind>;

let compiled: Promise<WebAssembly.Module> | null = null;
let ready: { core: Core; raw: Exports } | null = null;

async function start(module: WebAssembly.Module) {
  const { exports } = await WebAssembly.instantiate(module, {});
  const raw = exports as unknown as Exports;
  if (raw.abi() !== ABI) throw new Error('Unexpected core version');
  return { raw, core: bind(raw) };
}

/** Null when WebAssembly is unavailable or the module cannot start. */
export async function loadCore(
  /** The module's bytes, for tests without a server. */
  bytes?: BufferSource,
): Promise<Core | null> {
  if (ready && ready.raw.memory.buffer.byteLength > KEEP_BYTES) ready = null;
  if (ready) return ready.core;
  try {
    compiled ??= bytes
      ? WebAssembly.compile(bytes)
      : fetch(new URL(wasmUrl, self.location.href))
          .then((response) => response.arrayBuffer())
          .then((buffer) => WebAssembly.compile(buffer));
    ready = await start(await compiled);
    return ready.core;
  } catch (error) {
    // Offline before the first use, or no SIMD: try again next time.
    compiled = null;
    console.warn('[Calqo] shared core unavailable', error);
    return null;
  }
}
