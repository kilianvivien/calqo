# Shared Rust core: decisions

`src-tauri/core` holds portable rules with no Tauri, disk or network access.
`src-tauri/core-wasm` wraps it in plain C functions, and `pnpm core:build` writes
the 49 KB `src/lib/core/calqo_core.wasm`. The result is committed, so web
contributors do not need Rust. A unit test fails when it is older than its source.

A candidate replaces TypeScript only if the **whole task**, including moving the
data, is at least twice as fast in Chrome and in the packaged Mac app, with
matching results.

## Decision: nothing is adopted yet

Every candidate gives byte-identical results on the shared fixtures. None makes a
whole task twice as fast. Release builds therefore do not contain or download the
module. It stays as the tested starting point for work that needs it.

Medians from `pnpm bench --core` on 2026-12-23, in headless Chrome 159 in a
shared Linux container. **The packaged Mac app has not been measured.** Press
**Compare core** in the benchmark build there to check these decisions.

| Candidate | TypeScript | Core | Loop | Whole task | Decision |
| --- | --- | --- | --- | --- | --- |
| Photoshop rows, 12 MP, 4 channels | 87 ms | 107 ms | 0.8× | — | TypeScript. Copying the image in and out costs more than the loop saves. Phase 7 can use `packbits.ts` |
| Colour removal, 12 MP | 663 ms | 364 ms | 1.8× | 1.3× | TypeScript, after making it faster (see below) |
| Heal, 12 MP, long stroke | 104 ms | 51 ms | 2× | 1.1× | TypeScript. Decoding and writing the PNG take most of the time |
| GIF frame, 800 × 600 | 36 ms | 17 ms | 2.1× | 1.2× | `gifenc`. Drawing the frames takes most of an export |
| ZIP checksum, 48 MB | 125 ms | 36 ms | 3.4× | — | TypeScript, in the worker. It is a small share next to rendering the files |
| PNG writing, 12 MP | 353 ms | — | — | — | The browser's encoder is already native code |
| Combining outlines, 2 × 100 points | 13 ms | — | — | — | Paper.js |
| Combining outlines, 2 × 1,000 points | 1,731 ms | — | — | — | Paper.js, now in the worker. A Rust version needs exact curve intersection, so it is a project of its own |

Clone, masks and whole-image operations were not ported. They run the same kind of
loop as heal, between the same decoding and PNG steps.

## What the measurements changed

- **Colour removal** went from 2,524 to 663 ms in TypeScript by remembering
  recent colours, with identical output. It now runs in the worker.
- **Combining outlines** blocked the editor for as long as it took. Above 200
  points it now runs in the worker.

## Fixtures and hostile input

`src-tauri/core/tests/fixtures` is one set of inputs and expected bytes. The
TypeScript version, the WebAssembly module (`core.test.ts`) and the native library
(`cargo test` in `src-tauri/core`) all have to match it. The Photoshop decoder is
also given 20,000 damaged files natively and 1,500 through WebAssembly, where it
must agree with TypeScript on which to refuse.

The core is not linked into the Mac app, because no native job uses it.
