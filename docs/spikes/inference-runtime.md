# Spike: inference runtime

**Status:** Cutout decided 2026-12-11, device measurements open · **Feeds:** B4, B5, B10 · **Roadmap:** §4.2, §4.3, §4.5

## Question

Which runtime runs the model packs in the webview, on WebGPU with a WASM
fallback, bundled with the app (never loaded from a CDN)?

## Constraints

- Bundled with the app and listed in third-party notices. Only weights are
  downloaded (§4.3).
- No sidecars, no downloaded executables or WASM (§4.5). Model pack manifests
  already refuse `.wasm`/`.js` artifacts.
- Runs inside the compute worker (`src/editor/compute/compute.worker.ts`).
- Lazy-loaded: the main chunk is close to the PWA precache limit.

## Candidates (to verify)

1. ONNX Runtime Web (WebGPU + WASM SIMD execution providers).
2. Transformers.js (wraps ONNX Runtime Web; adds pre/post-processing).
3. A native path through a Tauri command (Core ML), only if measured faster.
   Optional, never required.

## How to measure

Using the winning cutout candidate, record:

- bundle size of the runtime chunk and its WASM files;
- cold start;
- inference time on WebGPU and on WASM;
- Safari/WKWebView behaviour, including whether it works on the oldest
  supported macOS;
- CSP needs (`wasm-unsafe-eval`?) in `tauri.conf.json` and the web build.

## Results

Tested the B4 working tree based on `67762e7` on Apple M4 Pro, macOS
27.2.1, Chrome 156.0.8078.81. The production build emitted one
28.75 MB Asyncify WASM file (about 7.3 MB gzip) and a roughly
122 kB JS inference chunk. The service worker precaches the runtime.
The model is absent from the app build. Chrome passed the installer, reload,
segmentation and forced WASM tests. These checks do not measure throughput
or prove GPU execution. Safari, WKWebView and separate provider timings
remain open.

## Decision

Use ONNX Runtime Web 1.31.1 in the compute worker with WebGPU preferred
and single-threaded WASM SIMD fallback. The WebGPU entry uses Asyncify in
this release. Tauri allows WASM compilation with `wasm-unsafe-eval`. Native
acceleration needs separate measurements.
