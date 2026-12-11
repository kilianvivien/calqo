# Spike: inference runtime

**Status:** Open · **Feeds:** B4, B5, B10 · **Roadmap:** §4.2, §4.3, §4.5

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

_To measure._

## Decision

_Pending. Record the validated version in each pack manifest's `runtime` field._
