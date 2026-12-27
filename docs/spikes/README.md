# Batch 0 spikes

Decision notes for the open technology choices in
[`roadmap-1.0.md`](../Old/roadmap-1.0.md) Batch 0. Each note states the question,
the candidates, how to measure them, and the decision once taken.

**Status legend:** _Open_ (not measured yet) · _Measured_ (numbers recorded,
no decision) · _Decided_ (decision recorded with date).

Rules for filling these in:

- Record numbers only from a run you did, with hardware, browser/OS version and
  the commit measured.
- Record a model's licence only from its repository **at the pinned revision**
  (weights, tokenizer and config files all count). Anything not checked that
  way stays marked _unverified_.
- A model under a restrictive licence (non-commercial, RAIL-style use limits,
  research-only) is out, whatever its quality (§4.3).

| Spike | Feeds | Status |
| --- | --- | --- |
| [GPU adjustments vs Konva filters](gpu-adjustments.md) | B1 | Prototype matches, Mac speed open |
| [WebGPU renderer vs Konva](gpu-renderer.md) | 1.4.0 slices 2 and 5 | Konva stays, Mac speed open |
| [Model candidates per capability](model-candidates.md) | B4, B5, B10, §9-1, §9-6 | Cutout and erase selected, upscale API-only |
| [API variants per capability](api-variants.md) | B4, B5, B10 | B4, B5 and B10 selected, live calls open |
| [Inpainting approach for heal/erase](inpainting.md) | B5, §9-2 | Implemented, quality checks open |
| [PDF library](pdf-library.md) | B9 | pdf-lib selected, LinkedIn check open |
| [Boolean path ops library](boolean-path-ops.md) | B6 | Decided, profiling open |
| [Inference runtime](inference-runtime.md) | B4, B5, B10 | B4 decided, profiling open |
| [Text warp rendering](text-warp.md) | B7 | Decided, Safari checks open |
| [More design formats](design-formats.md) | 1.3.0 phase 10 | Decided, checks in the real apps open |
