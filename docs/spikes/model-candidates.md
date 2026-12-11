# Spike: open-source model candidates per capability

**Status:** Open · **Feeds:** B4, B5, B10, open decisions §9-1 and §9-6

## Question

For each capability (`cutout`, `inpaint`, `upscale`, and whether a local
`generativeFill`/`imageGeneration` pack is realistic), which open-weight model
meets the licence policy and runs acceptably in WebGPU/WASM?

## Hard requirements

- Licence Apache-2.0, MIT, BSD-2-Clause or BSD-3-Clause for **every**
  downloaded file, checked at the pinned revision. Anything else is out (§4.3).
- Runs through the chosen inference runtime ([inference-runtime.md](inference-runtime.md))
  on WebGPU, and on WASM as the fallback.
- Pinnable: a public repository with a commit revision and stable file URLs.

## Candidates to evaluate

Names below are starting points **from memory, not verified**. Confirm each
licence at the revision you pin before it goes in the table.

| Capability | Candidate | Licence (unverified) | Notes |
| --- | --- | --- | --- |
| cutout | BiRefNet (and lite variants) | MIT? | High quality; check size of lite export |
| cutout | U²-Net / U²-Netp | Apache-2.0? | Small, older, lower edge quality |
| cutout | RMBG-1.4 / 2.0 | **Non-commercial: likely out** | Listed so nobody re-proposes it without checking |
| inpaint | LaMa (big-lama) | Apache-2.0? | Standard object-erase baseline; ONNX exports exist |
| inpaint | MI-GAN | MIT? | Much smaller than LaMa; mobile-oriented |
| upscale | Real-ESRGAN (x2/x4) | BSD-3-Clause? | Check the licence of each weights file separately |
| upscale | Swin2SR | Apache-2.0? | Heavier; check WebGPU op coverage |
| generative | Diffusion models | Varies, many RAIL: often out | Multi-GB; see §9-6 |

## How to measure

For each candidate, record: licence + URL at revision, revision hash, artifact
sizes, cold-load time, inference time at 1024 px and 2048 px (WebGPU and WASM),
peak memory, and a quality note on 10 fixed test images (hair, glass,
low contrast, busy background).

## Results

_To measure._

## Decision

_Pending. When decided, add `src-tauri/resources/models/<pack>-manifest.json`
with the real revision, sizes and sha256 values, and the third-party notice._
