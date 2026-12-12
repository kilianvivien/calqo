# Spike: GPU adjustment shader vs Konva filters

**Status:** Open · **Feeds:** Batch 1 · **Roadmap:** §4.1, B1 "done when"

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

_To measure._

## Decision

_Pending._
