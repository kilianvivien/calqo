# Spike: inpainting approach for heal and erase

**Status:** Open · **Feeds:** B5, open decision §9-2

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

_To measure._

## Decision

_Pending. Default until decided (§9-2): local pack + API variant for erase,
API-only fallback if no pack meets the bar._
