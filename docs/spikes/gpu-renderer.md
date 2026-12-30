# Spike: WebGPU renderer vs Konva

**Status:** Decided in part, 2026-12-27 · **Feeds:** 1.4.0 slices 2 and 5 ·
**Plan:** [GPU renderer gate](../plan.md#1-gpu-renderer-gate--core)

## Decision

1. **Konva stays the renderer** for editing, previews and exports. WebGPU does not
   replace it in 1.4.0.
2. **WebGPU may draw two things only**: tilted layers and live photo adjustments.
   This half waits for the numbers from a Mac below.
3. **Without WebGPU**, a tilted card falls back to a mesh on the ordinary canvas. It
   is good enough up to about 45°, and poor near edge-on.

The plan adopts WebGPU everywhere only if it meets every condition. Memory already
rules it out, on any hardware:

| Condition | Result |
| --- | --- |
| At most 1.25× the memory | **No.** 2.6× to 5.6× the drawing memory |
| Matches the reference pictures | Still boards yes. Fades of some layers no |
| Recovers from a lost GPU | Yes. No frame is lost |
| Meets the 1.4.0 speed budgets | Not measured. Needs a Mac |

## What was built

- **One interface** — `OffscreenScene` covers layer moves, text reveals, drawing, clicks
  and frame capture. MP4, GIF and multi-board exports ask `createSceneRenderer` for one.
  The editing canvas still uses Konva directly.
- **The prototype** — `src/editor/rendering/gpu/`. Konva draws each layer once into a
  picture, so text, paths, masks and effects are the same. The GPU moves, fades, blurs,
  blends and tilts these pictures.
- **A hidden switch** — `?renderer=webgpu` in `pnpm dev` and benchmark builds. Release
  builds always use Konva and do not contain the prototype.
- **A safety net** — Konva takes over when WebGPU is missing, when a board has a blend
  mode inside a group, and when the GPU reports an error or disappears during a frame.
  That frame is drawn again before the encoder sees it.

## Results

`pnpm bench --renderer` in headless Chromium 159 on Linux, 2026-12-27. **WebGPU ran on
the CPU there, so these results compare pictures and memory, never speed.**

### Same picture

Mean difference out of 255 between Konva and WebGPU. *Off* is the share of pixels that
differ by more than 16.

| Case | Mean | Off |
| --- | --- | --- |
| All 16 blend modes | 0.14 | 0% |
| Effects, rotation, text and a group, at rest | 0.03 | 0% |
| `poster`, 150 layers | 0.15 | 0% |
| `vectors`, 1,000 layers | 0.04 | 0.005% |
| `animation`, six moments with word reveals | 0.08 at most | 0.23% at most |
| Move, turn, grow, shrink, wipe or blur every layer | 0.35 at most | 0.67% at most |
| Fade a shape that has a shadow | 1.23 | 5.4% |
| Fade a group with overlapping layers | 0.12 | 0.42% |

The last two differ on purpose. Konva fades every part by itself, so a shadow shows
through its fading shape. The GPU fades the finished picture. That looks better, but a
clip would change when it switches renderer.

### Memory

| Board | Konva canvases | Added by WebGPU | Total |
| --- | --- | --- | --- |
| `poster` | 11 MB | 43 MB | 4.8× |
| `vectors` | 28 MB | 44 MB | 2.6× |
| `animation` | 16 MB | 73 MB | 5.6× |

Every layer keeps its own picture, and layers overlap. The totals count canvases and GPU
pictures, not decoded photos, which are the same for both. Merging layers that do not
move would lower them. With only tilted layers on the GPU, the cost is small.

### A tilted price card

Mean difference from an exact reference, inside the card. The pictures on both sides are
drawn at twice their size.

| Angle | WebGPU | Mesh, 8 × 8 | Mesh, 16 × 16 | Mesh, 32 × 32 |
| --- | --- | --- | --- | --- |
| 20° | 0.60 | 0.94 | 0.69 | 0.80 |
| 45° | 0.62 | 1.43 | 0.86 | 0.89 |
| 80° | 0.60 | 3.16 | 3.63 | 5.03 |
| 135° | 0.62 | 1.43 | 0.86 | 0.88 |

A click finds the card where it is drawn, and misses it beside its tilted edge.

### The WebGL plane of slice 5

Slice 5 draws tilted layers on a WebGL plane inside the Konva canvas. It is sharp
at every angle, and photo adjustments already need WebGL. So WebGPU is not needed for
tilted layers. The mesh stays for a machine without WebGL.

Mean difference from an exact reference, for an 800 px picture with a price and eight
lines of small print. These pictures are drawn at their own size, so the numbers do not
compare with the table above.

| Angle | WebGL plane | Mesh, 24 × 24 |
| --- | --- | --- |
| 20° | 0.67 | 0.88 |
| 45° | 0.91 | 1.37 |
| 80° | 0.46 | 6.54 |
| 135° | 0.91 | 1.37 |

With a **software** WebGL driver on Linux, a 1080 px frame with six turning layers takes
33 ms, and one with a camera over six layers 29 ms. The same board without tilt takes
1 ms. A real GPU has not been measured.

### A canvas copy can be empty

In this setup, copying a WebGPU canvas to an ordinary one gave an empty picture and no
error. An export would have had blank frames. The prototype now tests one copy when it
connects, and reads the pixels back itself when the test fails. This is slower but right.

## To measure on a Mac

Run **Compare renderers** in the benchmark panel. See
[how to run it](../performance/README.md#compare-renderers). It takes about a minute and
saves a JSON file.

- [ ] Packaged app on macOS 26 or later, Chrome and Safari: `passed` is true.
- [ ] `photo.webgpu.drag.p95` is at most 33 ms, and better than `photo.webgl`.
- [ ] `environment.framesPerSecond` on a ProMotion display. 120 means that the web view
      can use it. If it says 60, the 8.3 ms pan budget becomes 16.7 ms.
- [ ] `environment.canvasCopies` and `environment.worker` are true.
- [ ] Start an MP4 with the prototype, close the lid for a minute, and open it again. The
      export ends and has no blank frames.
- [ ] Move the window between two displays while a preview plays.
