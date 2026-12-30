# Spike: GPU adjustment shader vs Konva filters

**Status:** Prototype written, speed on a Mac open · **Feeds:** Batch 1 · **Roadmap:** §4.1, B1 "done when"

## Question

Can live image adjustments (exposure, temperature/tint, curves, HSL bands,
vignette, grain, sharpen, clarity) stay interactive on a 4K image with Konva's
CPU filters, or do they need a WebGPU/WebGL shader path?

## Candidates

1. Konva filters (current path for brightness/contrast/saturation/blur), with
   the layer cached.
2. WebGL2 fragment shader rendering into the image node's canvas.
3. WebGPU compute/fragment pass, using the compute adapter's capability probe
   (`src/lib/adapters/compute/`), with (2) as the fallback.

## How to measure

- Image: 3840×2160 photo. Stack: exposure + temperature + curves + HSL (one
  band) + vignette.
- Metric: slider drag frame time (p50/p95) over 120 frames, and time to first
  frame after a change. Also measure peak memory.
- Targets: Chrome stable and Safari stable on the minimum Apple Silicon Mac,
  plus the desktop app's WKWebView on the oldest supported macOS with WebGPU.
- Pass bar: p95 ≤ 33 ms (30 fps) while dragging.
- Also check that a PNG export of the same stack matches the canvas within
  tolerance (B1 "done when").

## Results

All three candidates now draw the same picture. Over a 4K photo with the stack above plus
sharpen, clarity and grain, WebGL and WebGPU each differ from the CPU by 0.2 out of 255
on average, and no pixel is off by more than 16 (headless Chromium 159 on Linux,
2026-12-27).

| Candidate | What each change sends |
| --- | --- |
| CPU | Nothing, but it computes every pixel |
| WebGL 2, in use today (`photoFilter.ts`) | The whole photo there and back, because Konva filters work in CPU memory |
| WebGPU (`photoAdjuster.ts`) | Only the color table. The photo is uploaded once |

**Speed is not measured yet.** That machine has no GPU. `pnpm bench --renderer`, or
**Compare renderers** in the packaged app, records the drag on a real one.

## Decision

Pending the Mac numbers. Keep WebGL until then. Adopt WebGPU for live adjustments only if
it passes the bar above and beats WebGL. See the [renderer decision](gpu-renderer.md).
