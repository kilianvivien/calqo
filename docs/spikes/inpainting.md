# Spike: inpainting approach for heal and erase

**Status:** Selected 2026-12-11, profiling open · **Feeds:** B5, open decision §9-2

## Question

Spot heal and clone must work with no model (§4.3 "manual tools never need a
model"). Object erase may use a model. Which algorithm fits each?

## Candidates

1. Classical patch-based synthesis (PatchMatch-style) in WASM or a WebGPU
   compute pass: no model, good for small blemishes and texture.
2. Fast marching / Telea-style diffusion: very cheap, but blurry on texture.
3. Small inpaint model from [model-candidates.md](model-candidates.md) for
   object erase. API variant as the alternative.

## How to measure

Use a fixed set of 12 cases: dust spot, skin blemish, power line, logo on a
shirt, person in the background, and so on. Record:

- time at 2048 px on WebGPU and on WASM;
- quality ranked blind against a reference;
- tiled processing behaviour at the `budgets.ts` working-resolution cap.

## Results

Chrome passed the real MI-GAN pipeline on synthetic spots, including a
run with WebGPU disabled. A 2048 × 1024 fixture checks clone opacity and heal
across three tile boundaries. The photo set and timings remain open.

## Decision

Use directional interpolation between unpainted samples for small marks.
Clone reads the immutable pre-stroke pixels. Erase uses the optional MIT
MI-GAN pack or OpenAI image edits. Fill requires the API. Only the painted
area is composited, and replay uses a saved PNG patch.
