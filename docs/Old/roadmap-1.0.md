# Calqo 1.0.0 Roadmap — Open Canva Alternative With Real Image & Graphics Tools

**Planning date:** 2026-12-11
**Starting point:** `0.9.4` (released 2026-12-10), schema v2
**Target:** `1.0.0`, shipped as **one release** built on `main` behind feature
flags and segmented into implementation batches (§5)
**Status:** [Released 2026-12-12](https://github.com/kilianvivien/calqo/releases/tag/v1.0.0). Batches 1–10 are implemented.
All of their tools are available by default, and a hands-on welcome tour
introduces them. The full §8 acceptance run was not completed before release;
Batch 11 lists the checks still open.

**[1.1.1 released](https://github.com/kilianvivien/calqo/releases/tag/v1.1.1)** —
Calqo ships a Mistral Vibe preview on Mac (1.1.0), and 1.1.1 adds agent SVG
insertion, generated-image import in the chat and clearer agent errors. See the
[agent chat plan](calqo-in-app-agent-chat-plan.md#13-implementation-and-verification-2026-12-19)
for the remaining checks.

> **Change of direction.** [`plan.md`](plan.md) says "beta means dependable,
> not bigger" and keeps 1.0 from broadening the product. This roadmap
> deliberately changes that: 1.0 becomes the release where Calqo grows from a
> social-post maker into an **open, local-first Canva alternative with
> advanced image and graphics editing**. The reliability gates in `plan.md`
> are folded in and relaxed (§7), not dropped.

---

## 1. Positioning

Calqo 1.0 should be the tool people pick when they want Canva's speed with
**real photo and vector control**, no account, no subscription, and their files
on their own disk.

| Canva strength we match | Where Calqo goes further |
| --- | --- |
| Fast social formats, Magic Resize | Resize reflows multilingual content per locale |
| Background remover, Magic Eraser | Open-source models, **downloaded only if you want them**, run on device and offline; an API variant with your own key for each tool |
| Text effects, curved text | Real Bézier paths, boolean ops, text on any path |
| Carousels, PDF download | Portable `.calqo` file, editable SVG/HTML export |
| Photo adjustments and filters | Curves, HSL, LUTs, non-destructive layer masks |

What 1.0 still does **not** try to be: a hosted template marketplace, a
real-time collaboration platform, or a full Photoshop/Illustrator replacement.

---

## 2. Decisions Taken (scoping, 2026-12-11)

| Topic | Decision |
| --- | --- |
| Photo tools | Pro adjustments, on-device smart cutout, retouch & erase, layer/brush masks — **all in 1.0** |
| Graphics tools | Bézier pen + node editing, text effects, full blend modes & effects — **in 1.0** |
| Workflow | Magic resize, carousels & PDF export — **in 1.0** |
| AI imaging | Manual tools need no model. Offer optional small, fast, permissively licensed packs for suitable tasks. Image generation and generative fill are API-only with the user's own key (§4.3). |
| Release path | **One 1.0.0.** No 0.10–0.13 feature releases. Work lands on `main` behind flags in batches; patch releases of 0.9.x stay possible for fixes |
| Platform | **Browser and desktop at parity.** WebGPU/WASM everywhere; native (Core ML / Metal) is an optional speed-up in Tauri, never a requirement |
| macOS distribution | **Ad-hoc signed, not notarized** (as today). Every feature must work under that: no downloaded executables, no sidecars, no Apple-gated entitlements (§4.5) |
| Mobile | **Light subset:** adjustments, filter presets, smart cutout, magic resize. Paths, retouch, masks and text-warp editing stay desktop/tablet only (they still *render* on phone) |
| Existing gates | **Fold in and relax:** keep the save/export/recovery trust gates, move the rest to 1.x (proposed split in §7) |

### Explicitly deferred beyond 1.0

- Data elements (charts, tables, QR codes).
- Content libraries (stock photos, icons, illustrations via open APIs).
- Bulk create (CSV/sheet-driven batch generation).
- Real-time collaboration, hosted galleries, brand-kit governance (already
  deferred in `plan.md`).
- Print-grade PDF (CMYK, bleed, crop marks) unless §9 decides otherwise.
- Animating the new properties (adjustment values, mask feathering, path
  morphing). New features render correctly in animated exports but are not
  keyframeable in 1.0.

---

## 3. Today vs 1.0 Target

| Area | Today (0.9.4) | 1.0 target |
| --- | --- | --- |
| Image adjustments | 4 filters: brightness, contrast, saturation, blur | Exposure, temperature/tint, highlights/shadows, whites/blacks, vibrance, curves (RGB + per channel), HSL per color, vignette, grain, sharpen, clarity; saveable presets; LUT (`.cube`) import |
| Background removal | Color-key passes (tolerance, softness, connected/global) | On-device subject segmentation + refine brush; color-key kept as a "manual" mode |
| Retouch | None | Spot heal and clone stamp (classic algorithms, no model); object erase (small local pack or API), generative fill (API only) |
| Masks | Image-only shape masks (rounded, circle, ellipse, triangle, star, hexagon) | Layer masks on any layer: gradient, brush-painted, shape; clip to layer below (image inside text or shape) |
| Blend modes | 4: normal, multiply, screen, overlay | Full set of 16 (darken, lighten, color-dodge, color-burn, hard/soft-light, difference, exclusion, hue, saturation, color, luminosity…) |
| Effects | One shadow + layer blur; sticker outline | Multiple shadows, inner shadow, outer/inner glow, duotone, color overlay, reusable **style presets** |
| Vector | Shapes, polygon, line/arrow, freehand pen/brush (point lists) | Bézier pen, anchor/handle editing, boolean ops, convert shape/text to path, path simplification |
| Text | Fill color, stroke, shadow; editable SVG lettering, including text on paths (the path only comes from an imported SVG) | Curved/circular text, text on any user path, gradient/image fill, multiple strokes, warp presets, highlight/background boxes |
| Resize | Duplicate-to-preset + post-resize review banner | Magic resize: one design into N formats with anchor-aware reflow, per-locale fit check, linked copies |
| Multi-page | Artboards with reorder, duplicate, overview | Carousel mode: ordered pages, continuous background across pages, page numbers |
| Export | PNG, JPEG, WebP, SVG, HTML (image wrapper / editable), GIF, video, `.calqo` | **+ PDF** (multi-page, vector where possible, embedded fonts); carousel ZIP of slices |

---

## 4. Architecture Foundations (new pieces)

These are the cross-cutting systems the feature batches rely on. They are built
first, in Batch 0.

### 4.1 Non-destructive raster pipeline

Precedent: `imageBackgroundRemovalSchema` already stores a **source asset**, a
**result derivative**, and the **recorded passes**. 1.0 generalizes that:

```
image layer
 ├─ source:  { assetId }              original, never modified
 ├─ edits:   [ op, op, … ]            recorded, replayable, undoable
 │            (cutout, heal, clone, erase, generative-fill…)
 ├─ result:  { assetId }              baked derivative (cache, re-creatable)
 └─ adjustments / filters             live, applied at render time
```

- Pixel operations (heal, clone, erase, cutout) are **ops with their own
  stroke/mask data**, stored as small assets. They are replayed into a
  derivative asset. The source asset is never overwritten.
- Live adjustments stay render-time (GPU shader or Konva filter) so sliders are
  instant. Exports bake them.
- "Reset to original" and "Edit history" become possible for any image.
- Asset remapping (`remapProjectAssetIds`) has to cover every nested
  `assetId`. Keep the nested `{ assetId }` shape so remapping stays generic.

### 4.2 Compute adapter

`src/lib/adapters/compute/`, following the adapter rule:

- `web`: WebGPU first, WASM (SIMD) fallback, all in a Web Worker /
  OffscreenCanvas.
- `tauri`: optional native path (Core ML / Metal through a Tauri command) when
  it is measurably faster; otherwise it reuses the web path.
- UI shows capability honestly ("Running on GPU", "Running on CPU, slower") —
  no hidden platform magic.

### 4.3 Open-source model packs and API variants

This follows the pattern NotaBene uses for its speech models (Kokoro/Voxtral
manifests and the ASR engine registry).

**Local model policy, decided 2026-12-11**

Reserve local packs for focused tasks with a small download, fast inference
on supported hardware and acceptable quality. Record download size, cold
start, inference time, memory use and representative output before promotion
from Labs. Upscale must pass the same checks. Keep heavier tasks API-only.
Image generation, generative fill and canvas expansion use an API in 1.0.
Never offer a model download for those capabilities.

**Licensing for local packs**

- Calqo downloads only open-weight models under a **permissive licence**
  (Apache-2.0, MIT, BSD), decided 2026-12-11. That covers the weights and
  anything else the pack downloads (tokenizers, configs).
- Models under restrictive licences (non-commercial, RAIL-style use
  restrictions, research-only) are **never offered**, not even as an optional
  pack. People who want them can reach them through an API engine or a
  self-hosted OpenAI-compatible endpoint.
- Closed models are reachable only through API engines, with the user's own
  key.

**Optional in-app download, never bundled.**

- Each pack is described by a **pinned manifest** committed in the repo, under
  `src-tauri/resources/models/<pack>-manifest.json`, which the web build also
  reads. The manifest records:
  - the upstream model and repository;
  - the **revision commit** and the artifact URLs pinned to that revision;
  - `size` and `sha256` for each artifact;
  - `license` and `licenseUrl`;
  - `minimumFreeBytes`;
  - the runtime version it was validated with.
- The pack is installed from the tool's panel or from Settings ▸ AI ▸ Image
  models:
  - The user sees the size, the licence and the source, and accepts the
    licence before anything downloads.
  - Install shows progress and can be cancelled. It writes partial files first,
    verifies every hash, then atomically marks the pack installed.
  - Status kinds: `not_installed`, `downloading`, `installed`, `error`,
    `unsupported`. The user can remove a pack to reclaim space.
- Storage:
  - Desktop: a Rust installer (like NotaBene's `kokoro.rs`) downloads into the
    app data directory.
  - Browser: a storage adapter downloads into OPFS/IndexedDB with the same
    manifest and the same hash checks.
- App backups and `.calqo` files never include model weights or keys.
- The **inference runtime** (WASM/WebGPU, and an optional native path) is
  bundled with the app and listed in third-party notices. Only weights are
  downloaded (§4.5). The runtime is never loaded from a CDN.

**Engine registry with API variants.** There is one registry per capability:
`cutout`, `inpaint` (object erase), `upscale`, `generativeFill` and
`imageGeneration`.

- Each engine declares capabilities: `local`, `provider`, max input size,
  mask support, prompt support and output format. Callers read capabilities,
  never engine ids, as NotaBene's `AsrEngine` does.
- Local engines wrap an installed model pack. API engines reuse the existing
  `providerRegistry` and keys (Gemini, OpenAI-compatible, Mistral…), plus
  OpenAI-compatible custom endpoints, which also cover self-hosted open models.
- For tools with a local option, the local engine is used when its pack is installed. Otherwise the
  tool offers two choices, "Install model (size, licence)" or "Use <provider>
  API". The user picks an API engine per capability in settings.
- Each API call is started by the user and shows what leaves the device
  (image, mask, prompt) and to which provider.
- Both kinds of engine produce the same non-destructive op (§4.1). The op
  records the engine id and the model revision or provider, so results stay
  reproducible and explainable.
- **Manual tools never need a model:** adjustments, heal, clone, masks,
  color-key removal, paths, text effects, resize and PDF.

### 4.4 Feature flags

- Batches 1–10 landed behind flags shown in a Settings ▸ Labs pane.
- **Removed 2026-12-12.** Every editing tool is now available by default, by
  owner decision, with the open checks in Batch 11 still to run. The flag
  module and the Labs pane are gone, and a stored `labs.flags` value is ignored.
- Agent drawing is a security setting rather than a flag. It stays off by
  default in its own Settings pane.

### 4.5 Distribution constraint: non-notarized macOS app

1.0 ships as an **ad-hoc-signed, non-notarized** Apple Silicon app, which is
how releases ship today (`"signingIdentity": "-"` in `tauri.conf.json`,
minimum macOS 11.0; see `releasing.md`). The Tauri updater verifies its own
minisign signature, so updates keep working. Gatekeeper may re-prompt after an
update on some systems. Every feature must stay feasible under this constraint:

- **Everything native is compiled into the app binary.** Core ML / Metal
  acceleration goes through Tauri commands built into `src-tauri`, and the
  release workflow signs it ad hoc along with the rest of the app. This follows
  existing precedent: VideoToolbox/AVFoundation are linked through `objc2`, and
  the Apple FM provider only calls the Apple-signed system binary
  `/usr/bin/fm`. Nothing needs
  an Apple-issued entitlement, a provisioning profile, App Store distribution or
  a system extension.
- **Runtime downloads are data only.** Model weights are downloaded as data
  files, checksum-verified, into the app data directory (Application Support).
  Calqo never downloads or runs executables, dylibs, Python runtimes or native
  plugins. Downloaded code would be a supply-chain risk. Without a matching
  signature it would also need its own ad-hoc signing to run on Apple Silicon,
  which an app should never do to itself.
- **No sidecar binaries** (ONNX CLI, ffmpeg, etc.). Inference runs in
  WASM/WebGPU inside the webview or in Rust crates linked into the app.
- **No bundle-relative writable paths.** Gatekeeper App Translocation can run an
  un-notarized app from a randomized read-only path. Model cache and settings
  always resolve through Tauri's app-data path APIs.
- **WebGPU in WKWebView** depends on the macOS/WebKit version, and the app
  supports macOS 11.0+. Each feature checks for WebGPU at runtime and falls back
  to WASM, so older supported macOS versions keep working, only slower (§4.2).
  The minimum version is raised only if a spike proves a feature cannot work
  otherwise.
- **First launch** needs the documented "System Settings ▸ Privacy & Security
  ▸ Open Anyway" step. It is covered in the README and the download page.
  Notarization stays a 1.x option and is not a 1.0 gate.
- Batch 0 includes a **non-notarized smoke test**: download the release DMG
  (so it carries the quarantine flag), clear Gatekeeper, download a model,
  run a WebGPU job and a linked-in native job, then update via the updater.

### 4.6 Schema v3

- One schema bump (v2 → v3) for all of 1.0, accumulated across batches on
  `main`. Every addition is **optional** so v2 projects stay valid v3 projects
  (same discipline as the animation v2 bump).
- Migration and fixtures are added in Batch 0. Each batch adds its fields plus a
  fixture. The compatibility promise is frozen in Batch 11.

---

## 5. Implementation Batches

Each batch is a coherent unit that lands on `main` behind its flag, with tests,
EN/FR strings and docs. Batches are **ordered by dependency**.

| Batch | Depends on | Size | Mobile |
| --- | --- | --- | --- |
| B0 Foundations | — | L | — |
| B1 Pro adjustments & presets | B0 | M | Edit |
| B2 Blend modes & effects | B0 | M | Render |
| B3 Layer masks & clipping | B0 | L | Render |
| B4 Smart cutout | B0 (model manager, compute) | L | Edit |
| B5 Retouch & erase | B0, B3 (mask strokes as ops) | XL | Render |
| B6 Bézier pen & paths | B0 | L | Render |
| B7 Text effects | B2 (effects stack), B6 (text on path) | M | Render (text still editable) |
| B8 Magic resize | B0 | M | Edit |
| B9 Carousels & PDF | B0 | M | Export/share |
| B10 AI imaging (generation, upscale, AI/MCP) | B5 (fill UI), B1–B9 (schema features for AI/MCP) | M | Render |
| B11 Hardening & RC | B1–B10 | L | — |

B1, B2, B3, B4, B6, B8 and B9 can run in parallel once B0 lands.

Relative size: S / M / L / XL (effort relative to one another, not dates).

---

### Batch 0 — Foundations (L)

**Goal:** the plumbing every later batch needs, with no user-visible feature
except the Labs pane (since removed, §4.4).

> **Status 2026-12-11** (branch `roadmap-1.0.0`): flags + Labs, schema v3,
> raster pipeline, compute adapter and the model-pack/engine plumbing are in,
> with tests. The build now splits React, Konva and core libraries into vendor
> chunks. B4 adds the offline inference runtime to the PWA precache and
> loads its JS on demand. See the B4 spike notes for the model decision.
> The packaged macOS smoke and reliability gates remain open.

- [x] Feature-flag module + Settings ▸ Labs pane, used while the batches were
  in progress and removed in Batch 11 (§4.4).
- [x] Schema v3 scaffold:
  - `CURRENT_SCHEMA_VERSION = 3` and `migrateV2ToV3` (a re-stamp only);
  - v2 animation fixtures kept at v2 and asserted to round-trip;
  - every bundled starter (stored at v2) imports as v3;
  - `COLLECTION_LIMITS` in `budgets.ts` for `passes`, `rasterEdits`,
    `shadows`, `maskStrokes` and `pathSegments`.

  A batch that adds a v3 field must extend `canDowngradeToV1`.
- [x] Generalized non-destructive raster pipeline (§4.1) in
  `src/editor/images/raster/`:
  - op registry plus `applyRasterEdits` / `bakeRasterEdits`;
  - `imageEditState` maps layers to the pipeline;
  - color-key is ported as the first op (one op per pass), proven
    pixel-identical to 0.9.

  Legacy color-key passes stay in `backgroundRemoval`. B4 adds optional
  `rasterEdits` for one cutout. B5 can extend the operation union.
- [x] Compute adapter (§4.2) in `src/lib/adapters/compute/`:
  - injectable WebGPU / WASM SIMD / Worker / OffscreenCanvas detection;
  - worker job host with progress, cancel and crash recovery;
  - inline fallback;
  - `raster.applyEdits` job;
  - an honest backend line in Diagnostics.

  Desktop reuses the web path. No native path ships.
- [x] Model packs + engine registry (§4.3). First pack added in B4.
  - [x] Done:
    - strict manifest format that encodes the policy
      (`src/lib/models/modelPackManifest.ts`);
    - browser installer (OPFS, streaming SHA-256, partial files, marker
      written last, cancel, remove, free-space check);
    - desktop Rust installer (`src-tauri/src/models.rs`) with the same
      validation and sequence, plus connect/read timeouts and a cancel that
      interrupts a hung request or a stalled stream. Real downloads are tested
      against a local server (success, hash mismatch, both cancel cases).
      The packaged app still needs a download smoke test.
    - per-capability engine registry with local/API resolution;
    - imaging store;
    - Settings ▸ AI ▸ Image models with a licence dialog,
      loaded on demand when opening AI settings.
  - [x] U²-Netp manifest, Tauri resources, runtime notices and B4 engines.
    B5 and B10 own their additional engines, manifests and notices.
- [ ] Spikes: notes exist in `docs/spikes/` with questions, candidates and
  measurement protocols. B4 and B5 decisions are recorded there.
  - GPU adjustment shader vs Konva filter performance on a 4K image.
  - Open-source model candidates for cutout, inpaint and upscale (§9-6),
    including licence, size,
    quality, WebGPU/WASM support, pinned Hugging Face revision.
  - API variants per capability: which configured providers offer image
    edit/generation/background removal, and their request/response shapes.
  - Inpainting approach for heal/erase (classical PatchMatch-style vs small
    model).
  - PDF library candidates (vector + font embedding vs raster pages).
  - [x] Boolean path ops library selected in B6. See [the spike](spikes/boolean-path-ops.md).
  - Inference runtime (added): ONNX Runtime Web / Transformers.js / native.
- [ ] Non-notarized macOS feasibility smoke (§4.5): quarantined DMG install,
  model download into app data, WebGPU job, linked-in native job, updater.
  Needs a release build and a real pack.
- [ ] Relaxed reliability gates that unblock the rest (§7 "Keep" list:
  `.calqo` portability fixtures, beta-critical E2E).

**Done when:** a v2 project round-trips through v3 unchanged. The color-key
removal works identically through the new pipeline. Spike notes exist for every
open technology choice.

---

### Batch 1 — Pro adjustments & presets (M) · mobile ✓

- [x] Adjustment model on image layers: exposure, temperature, tint,
  highlights, shadows, whites, blacks, vibrance, clarity, sharpen, vignette,
  grain. Existing brightness/contrast/saturation/blur migrate in place.
- [x] Curves editor (RGB + R/G/B) and HSL per color band (8 bands).
- [x] Filter presets: ~20 built-in looks + "save current as preset" (local
  library, like starters, not in the project). LUT `.cube` import stored as a
  project asset.
- [x] Before/after compare (press-and-hold + split view).
- [x] Copy/paste adjustments between images; apply to multiple selected.
- [x] Render: live GPU path on canvas; baked in raster export. SVG and editable
  HTML embed the adjusted raster (documented in `export-fidelity.md`).
- [x] Mobile: adjustments sheet with sliders + preset carousel.

**Implementation notes (2026-12-11).** The optional v3 fields extend the existing filters object, so older
projects need no value conversion. Curves have five fixed inputs. Eight HSL
bands blend across hue boundaries. The 20 looks and user presets replace a
whole look, while a slider changes one setting across unlocked images.
Phones expose sliders and looks. Curve, HSL and LUT authoring stay on larger
screens. Comparison is transient and never affects an export.

**Batch 1 verification**

- [ ] Measure full 4K slider-to-paint latency on target hardware. The isolated
  WebGL 2 filter took 29–32 ms in isolated local Chrome runs. This excludes Konva
  caching and redraw. Large layers preview at a 1280 px long edge during a
  drag and rebuild at normal resolution on release.
- [ ] Extend the Chrome canvas/PNG solid-color check to photographic fixtures,
  including transparency, crops, grain and high-DPI displays. Compare Safari
  and the macOS webview on real devices, including the CPU fallback.
- [x] Verify preset backup/restore with an embedded LUT and fresh LUT ids after
  portable project import. See `e2e/adjustments.spec.ts`.

**Done when:** adjustments are instant on a 4K image on target hardware. PNG
export matches the canvas pixel-for-pixel within tolerance. Presets survive app
backup and restore.

---

### Batch 2 — Full blend modes & layer effects (M)

- [x] Blend modes: full 16-mode set on every layer and group.
- [x] Effects stack: multiple drop shadows, inner shadow, outer glow, inner
  glow, color overlay, duotone (image), gradient overlay.
- [x] Group blending: isolate vs pass-through.
- [x] Style presets: save a layer's effects and blend mode as a reusable style
  (local library). Brand Lite profiles can reference styles.
- [x] Export: SVG/HTML map blend modes to `mix-blend-mode` where supported. Effects
  without a faithful SVG/CSS equivalent fall back to rasterized layers, with
  specific export warnings.

**Implementation notes (2026-12-11).** The desktop and tablet inspector edits up to 16 ordered
entries in `effects.stack`. Phones render them. The original shadow and blur
fields remain readable. A normal group passes through unless isolated.
Group effects and non-normal group blending require a single composited
surface. Styles copy the effects and blend mode into the layer. Brand Lite
stores local style references and backup restore remaps them.

**Batch 2 verification**

- [x] Chrome compares canvas, PNG, SVG and editable HTML at 21 sample
  points covering all modes, both group settings and selected stack effects.
  The tolerance is three values per 8-bit channel. See `e2e/effects.spec.ts`.
- [x] Exercise stack editing, style reapplication and Brand Lite references.
  Unit tests cover the seven effect types, validation and export warnings.
- [ ] Repeat visual checks on Safari and macOS Tauri, including nested
  translucent groups and animated text. Profile large stacks on target devices.

**Done when:** every mode renders the same on canvas, PNG, and (where
supported) SVG/HTML. Unsupported combinations produce a layer-specific warning.

---

### Batch 3 — Layer masks & clipping (L)

- [x] Layer mask on any layer type: shape mask (existing presets, generalized),
  linear/radial gradient mask, brush-painted mask (hardness, size, opacity,
  feather, invert).
- [x] Clip to layer below ("clipping mask"): image inside text, image inside
  shape, texture over text.
- [x] Mask edit mode: toggle mask view, disable mask, apply/delete mask, mask
  from selection (cutout result, shape, text).
- [x] Mask strokes stored as ops (§4.1), so they are replayable and compact.
- [x] Export: canvas/PNG exact. SVG uses `<mask>`/`<clipPath>` for vector masks
  and an embedded alpha raster for painted masks. Editable HTML uses CSS
  `mask-image`.
- [x] Desktop/tablet only for editing; phone renders masks.

**Default in the candidate.** Select a
photo above a headline and click **Clip to layer below**. With two layers
selected, the lower layer supplies the mask even if the pair is separated.
The link follows the source ID within its sibling list. Neither reordering
nor translating the text changes the link. Clip chains are unsupported.
**Apply mask** flattens the target in the active locale and is undoable.
Keep the mask live for multilingual output.

- [x] Chrome tested one-click clipping, English and French output after
  `.calqo` import, SVG and PNG pixel samples, CSS mask output,
  brush editing, undo and phone rendering at a mobile viewport.
- [ ] Verify on Safari, a touch tablet and macOS Tauri. Profile large painted
  masks and check animated text and nested groups on target devices.

**Done when:** "photo inside headline text" takes three clicks or fewer and
survives `.calqo` round-trip, translation (text mask re-flows per locale), and
SVG export.

---

### Batch 4 — Smart cutout: local pack + API variant (L) · mobile ✓

- [x] Local engine: open-source segmentation pack, installed on demand (§4.3),
  run through the compute adapter.
- [x] API variant: background removal / segmentation through a configured
  provider, for users who skip the download or are on slow hardware.
- [x] One-click "Remove background" and "Select subject" (creates a mask
  instead of erasing).
- [x] Refine brush (add/subtract), edge feather and decontaminate colors.
- [x] Color-key mode kept as "Manual" tab on the same panel.
- [x] Batch apply to multiple selected images.
- Deferred optional native acceleration pending evidence of a speedup.
- [x] Mobile: one-tap remove background with progress and cancel.

**Implemented 2026-12-11.** Install U²-Netp
from the inspector or Settings → AI → Image models. The runtime is bundled.
Only the pinned weights require a separate installation. The Gemini option
uses the configured model and key. It sends a resized full photo, including
cropped areas, after the user chooses the API and starts the action.

- [x] Chrome tested real model inference after reload with remote requests
  blocked and one-tap phone removal with WebGPU disabled. Tests supply the
  pinned model via `CALQO_U2NETP` and never download it automatically.
- [x] Simulated Gemini responses covered mask creation, PNG export after
  `.calqo` import, refinement, reset, cancellation and atomic batch failure.
- [ ] Verify a live Gemini call with an authorized key and test photo.
- [ ] Check Safari, a real phone and a packaged Tauri install. Compare edge
  quality and memory on the full photo set in the model spike.

**Done when:** cutout works offline after the user installs the pack, and the
API variant works with a key and no pack. It works on
Chrome, Safari (WASM fallback if WebGPU is absent) and the desktop app, and the
result is a non-destructive op that can be reset.

---

### Batch 5 — Retouch & erase (XL)

> Implemented. Select a photo and open
> Retouch image. Heal and clone use local pixels. Object erase offers
> MI-GAN (28,079,181 bytes, MIT) or OpenAI. Fill offers GPT Image 2.6
> Sunburst and Gemini Nano Banana 3 with provider-specific mask encoding.
> The preview is capped at 1600 px, inference at 1024² and compositing
> uses 512 px tiles within the existing raster budget. Each manual stroke
> is undoable. AI mask strokes can be undone individually before submission,
> with one project undo per submitted selection. The project saves the patch
> for offline replay and omits the prompt and key.
>
> Chrome checks cover the real pack with and without WebGPU available,
> manual edits, tile boundaries, simulated API responses, portable replay
> and PNG/JPEG/WebP output. Live API, real-photo quality,
> minimum-device performance, Safari, tablet and packaged macOS remain open.

- [x] Spot heal brush (click/brush, content-aware from surroundings).
- [x] Clone stamp (source point, aligned/non-aligned, opacity).
- [x] Object erase: brush over an object → `inpaint` engine (local
  open-source pack or API variant).
- [x] Generative fill uses a brush and prompt with an API-only `generativeFill` engine.
- [x] All retouch strokes are ops in the raster pipeline. Undo per stroke,
  "reset image" restores the source.
- [x] Working resolution cap + tiled processing for large images
  (`budgets.ts`).
- [x] Desktop/tablet only.

**Done when:** heal/clone work with no model at all; object erase works offline
with the inpaint pack installed and online with an API engine instead. Generative
fill is clearly optional and fails gracefully without a key. Retouched images
export identically in every raster format.

---

### Batch 6 — Bézier pen, node editing & boolean ops (L)

> Pen & paths are enabled by default. Press P, click for corners, drag
> for handles and click the first anchor to close. Enter keeps a path open.
> Edit nodes in the inspector. Shift constrains to 45° increments, Alt
> separates handles and the arrow keys nudge the selected anchor. Draft
> history is local until Done commits one project edit.
>
> Booleans use Paper.js Core on top-level shapes. Subtract cuts the upper
> shapes from the bottom shape. Empty results leave the selection intact.
> Outlines trace the rendered active locale, including fallback fonts.
> They approximate glyph contours. Repeat on the hidden source for another
> locale. Simple SVG paths are promoted after sanitization. Complex artwork
> stays an SVG asset. Phone editing retains the existing asset import.
>
> Chrome checks cover the pen, handle editing, snapping, all four operations
> on 20 fixture pairs, outlines, shape conversion, SVG re-import, portable
> projects and inline HTML. Physical tablet, Safari, packaged desktop and
> large-document profiling remain open.

- [x] New `path` shape kind: cubic Bézier segments, open/closed, fill rule.
- [x] Pen tool: click for corners, drag for curves, close path, continue
  path; Shift constraints; snapping to existing guides.
- [x] Node edit mode: select/move anchors and handles, add/delete anchor,
  convert corner ↔ smooth, break/join paths.
- [x] Boolean ops: union, subtract, intersect, exclude. Results are a new path,
  original kept hidden for undo.
- [x] Convert to path: rect/ellipse/polygon/star/freehand, and **text →
  outlines** (per locale, with a warning that the result is no longer
  translatable).
- [x] Simplify path for freehand strokes.
- [x] Imported SVG paths become editable `path` layers where they are simple
  enough.
- [x] Export: native SVG `<path>`, HTML inline SVG.
- [x] MCP and AI: `path` added to `operationSchemas`, `agentSkillFile`, AI output
  schemas.
- [x] Desktop/tablet only.

**Done when:** a logo can be drawn, edited and booleaned in Calqo, then exported
to clean SVG and re-imported without loss.

---

### Batch 7 — Text effects (M)

> Implemented. Text layers gain an optional
> `textEffects` with these parts:
>
> - a gradient, image or pattern fill;
> - up to four outer outlines;
> - a per-line highlight;
> - an arc, circle, path or warp baseline.
>
> The canvas, phone, raster, video and SVG renderers share one glyph layout
> ([spike](spikes/text-warp.md)). Arc, circle and path text is one line.
> Warps keep line breaks. Shaped text shrinks to fit its curve; an arc keeps
> to its upper or lower half. The text-fit check reports a locale that has to
> shrink below 85%, whose warped lines outgrow the box, or whose glyphs leave
> the box by more than half a line. Choosing an arc or circle in the inspector
> sizes the radius for the longest content locale and grows the box about its
> centre to hold the glyphs (about twice the height for a one-line label), so
> it can cover nearby layers.
>
> Starter results, all in EN, FR and TR:
>
> - Gradient, caption and outline presets leave every one of the 205 starter
>   text layers fitting.
> - Wave newly overflows on one layer, a multi-line program listing.
> - Fitted arcs were applied to 77 one-line labels. 13 now overlap another
>   layer, mostly a kicker sagging into the headline below, and 1 leaves the
>   artboard.
> - With circle seals on the same labels, 23 overlap and 2 leave the
>   artboard.
> - Curves suit labels and headlines, not paragraphs.
>
> The French and English arc headlines of the multilingual card were checked
> by eye. Letter shadows and glows use the B2 effects stack on the text
> layer.
>
> To put text on a path, select a text layer and a path layer, then choose
> Put text on path. It copies the path's geometry into the text layer and
> hides the path, in one undo step.
>
> One-click presets include brand looks built from each Brand Lite palette
> and heading font. Saved layer styles now keep typography and text effects.
>
> Chrome checks cover these cases:
>
> - French arc text in PNG against the native SVG `<textPath>`;
> - circle overflow per locale;
> - gradient, outline, warp and highlight rendering in raster, SVG and HTML;
> - the inspector preset;
> - placing text on a path, then undo.
>
> Safari, physical tablet, packaged desktop and a visual review of the
> starters remain open.

Text already has `stroke` and `shadow`. This batch is the delta:

- [x] Curved text (arc/circle with radius and direction) and text on any
  `path` layer (from B6).
- [x] Fill types for text: gradient and image fill (reuses the `fillSchema`
  types already used by shapes).
- [x] Multiple strokes (outline + outer outline), letter shadows from the B2
  effects stack.
- [x] Warp presets: arch, bulge, wave, flag, rise. Rendered as text-on-path or
  a distortion, chosen in the spike.
- [x] Highlight/background box per line (padding, radius, color): the
  "Instagram caption" look.
- [x] One-click text style presets (combine font + fill + effects), local
  library, Brand Lite aware.
- [x] Translation: per-locale overflow checks extended to curved and warped text.
- [x] Export: SVG `<textPath>` and gradients natively. Warp and image fill
  rasterize with warnings where needed. Warps stay vector, one glyph per
  element. Only image and pattern fills become a PNG.
- [x] Phone: renders and text stays editable. Effect editing is desktop/tablet.

**Done when:** curved, gradient and highlighted text still read correctly in
EN and FR without manual repositioning in common starters.

---

### Batch 8 — Magic resize (M) · mobile ✓

> **2026-12-12** — Magic resize is available under Layers on desktop
> and Workspace on phones. Manual anchors override AI suggestions. The optional
> provider receives geometry and layer types only. Each target uses the largest
> tested font size that fits all project locales. Links sync text content and
> image replacements, keeping layout and styling local.
>
> Chrome passed desktop and phone multi-select, custom size and single undo.
> All 42 starters passed square → story, landscape and portrait layer bounds
> and EN/FR text measurement. Missing FR variants used longer synthetic copy.
> These tests cover containment, not visual balance or collisions. Provider
> replies were simulated. Live AI, Safari and packaged desktop remain open.

- [x] Multi-target resize: pick N presets (the `ARTBOARD_PRESETS` list plus
  custom sizes) and generate all of them in one undo step.
- [x] Reflow engine: constraint hints per layer (pin edges, center, scale
  with artboard, keep aspect), inferred automatically and editable in the
  inspector.
- [x] Text auto-fit per target and per locale. Images re-crop around the focal
  point.
- [x] Optional AI assist: re-layout suggestion validated through the schema
  (same pattern as prompt-to-template).
- [x] Review grid: all generated sizes side by side with fit warnings.
- [x] Linked copies (stretch goal): edits to text/images sync across the
  resized set. Layout stays independent.
- [x] New presets: LinkedIn carousel/portrait, Threads, TikTok cover, Bluesky.
- [x] Mobile: "Resize to…" sheet with preset multi-select.

**Done when:** every bundled starter resizes from square to story, landscape
and portrait with no overflowing text in EN/FR and no off-canvas layers.

---

### Batch 9 — Carousels & PDF export (M)

> **2026-12-12** — Implemented.
> Group equal-sized artboards in Layers. Reorder them as usual and put
> `{{page}}` and `{{pages}}` in text layers. Guides mark a 5% inset and stay
> out of exports. Export offers a page picker and locale ZIPs on desktop and
> phone. The PDF path embeds Latin Inter regular/bold and draws simple solid
> rectangles and ellipses as vectors. Other fonts, groups and effects rasterize.
> Blends or clipping can flatten a page.
>
> Chrome passed ten-page EN/FR PDF and numbered PNG ZIP checks. PyMuPDF
> extracted the expected text and embedded fonts on every page. Mobile
> sharing used a simulated Web Share API. LinkedIn upload acceptance, real
> device sharing, Safari and packaged desktop remain open.
> See [PDF measurements](spikes/pdf-library.md).

- [x] Carousel mode: an artboard group with ordered pages (reuses artboard
  reorder in `ArtboardOverview` / `ArtboardsPane`), continuous background
  spanning pages, safe-zone guides, page number token.
- [x] Carousel export: ZIP of numbered slices (per locale folders, matching
  the existing multi-locale export convention).
- [x] PDF export: multi-page from selected artboards or a carousel, embedded
  fonts, vector shapes/text where possible, rasterized effects. Screen grade
  (RGB) in 1.0.
- [x] Multi-locale PDF: one PDF per locale.
- [x] Mobile: export/share PDF and slices.

**Done when:** a 10-page LinkedIn carousel exports as one PDF that LinkedIn
accepts, with selectable text, in EN and FR.

---

### Batch 10 — AI imaging: generation, upscale, AI/MCP coverage (M)

> **2026-12-12** — API imaging is enabled by default. **Generate image**
> in the title bar sends a description and a size to GPT Image 2.6 Sunburst,
> Gemini Nano Banana 3 or a custom OpenAI-compatible endpoint. It adds one
> image layer. **Expand**
> and **Upscale** share the retouch dialog. Both save the provider's result as
> a patch, so they replay, export and reset offline without a provider.
> Expand keeps every photo pixel and only fills the new margins.
>
> Upscale is API-only (OpenAI or Gemini, 2× or 4×, up to 3840 px per side).
> These models redraw the photo, so fine details can change, and the dialog
> says so. No local upscale pack was downloaded or measured, so none is offered.
>
> Expand refuses photos inside groups or with a painted mask. Results are
> limited to 3:1. After moving or resizing an expanded layer, reset derives the
> new box from what is visible. Undo restores the exact earlier one.
>
> Edit Design and MCP now read and write adjustments, masks, paths, text effects
> and blend modes. MCP gains `resizeArtboard` and `setCarousel`. Batches that
> name a missing asset or a broken clip mask are refused. No operation can start
> a provider call. Boolean path operations stay user-only.
>
> Chrome tests used intercepted requests and fixture replies. Live access, CORS,
> billing and output quality for all three providers remain open, as do Safari
> and packaged desktop. See [API variants](spikes/api-variants.md).

Everything here is opt-in and goes through the engine registry (§4.3).
Generation and canvas expansion require the user's own API key.

- [x] Image generation into an image layer through `imageGeneration` engines
  (API only), with aspect presets
  matching the artboard.
- [x] Expand canvas (outpainting) through `generativeFill`, sharing UI with B5.
- [x] Upscale via API. Add a local pack only if small, fast and good enough (§4.3).
- [x] Prompt-to-template and Edit Design learn the new schema features
  (adjustments, masks, paths, text effects, blend modes), and validation
  covers them.
- [x] MCP operations cover the new features, with the same safety requirements
  as Milestone E.
- [x] Privacy: every API call shows what is sent. Nothing is sent without a
  user action. Keys never reach projects, backups, diagnostics or MCP
  resources.

**Done when:** with no key and no model installed, every manual tool works, and
each AI tool explains its requirements. Offer downloads only for qualified
local packs, with size and licence information. Disclose all API uploads.

---

### Batch 11 — Hardening, flag removal & release candidate (L)

**2026-12-12 — [Released as v1.0.0](https://github.com/kilianvivien/calqo/releases/tag/v1.0.0).**
Built locally from the tagged commit, then signed and published with `gh`.
The final build passed the ad-hoc signature, SDK 27.2, macOS 11 deployment
target, AVFoundation, DMG integrity, updater signature and SHA-256 checks.
The public updater feed serves 1.0.0.

An earlier candidate run passed 852 unit tests, 27 Rust tests and 57 scenarios in
each of Chrome and Playwright WebKit.

After the flags were removed and the tour added, typecheck, lint, 849 unit
tests, 27 Rust tests, the web build and 56 scenarios in each of Chrome and
Playwright WebKit passed. Four that need installed model weights were skipped.

| Batch | Decision and evidence |
| --- | --- |
| B3 | Default. One-click headline clips survive translation, portable import and SVG export. |
| B6 | Default. Pen editing, booleans and SVG round-trips passed. |
| B8 | Default. All 42 starters passed EN/FR bounds and fit checks in three target formats, using synthetic French where needed. |
| B10 | Default. Manual editing works without a key. API tools explain requirements and uploads. Pack downloads require user consent. Provider responses were simulated. |
| B1, B2 | Default. Still to check: target-device latency, wider photo comparisons and Safari/native effects parity. |
| B4, B5 | Default. Still to check: live API, real-photo quality and device checks. Local tests used the pinned U²-Netp and MI-GAN weights. |
| B7 | Default. Still to fix: starter collisions and overflow documented above. Nothing is applied until the user adds an effect. |
| B9 | Default. Still to check: LinkedIn acceptance and native sharing. |
| MCP | Agent drawing remains opt-in pending the safety review. |

- [x] Remove all feature flags and the Labs pane. Ignore the stored values.
- [x] Add a welcome tour for new users (`src/app/onboarding/`). They cut out a
  photo, style type, switch language, resize and export a sample poster.
  People with saved projects don't see it on launch. Reopen it from Settings,
  the command palette or the macOS Help menu.
- [x] Redesign the format picker: formats grouped by shape and drawn at one
  scale, with a preview of the starter gallery.
- [x] Freeze schema v3 with v1–v3 fixtures and guard against lossy downgrade.
  Portable imports, starters and backup restores isolate asset IDs and rebuild
  missing or corrupt derived PNGs from originals, operations and saved patches.
  Missing inputs remain visible for repair. Backups filter provider secrets.
- [x] Exercise 4K effects and ten-page bilingual exports. Phone limits are
  8.5 MP per surface, 10 MP of effect caches, 24 MP of PDF rasters and
  48 MiB of archive inputs. Physical-device profiling remains open.
- [x] Unify inspector sections, preset grids, selection lists, dialogs and
  mobile controls. Check keyboard navigation, focus return, reduced
  motion, solid surfaces, dark mode and representative EN/FR layouts.
- [x] Update export fidelity, MCP limitations, README, in-app limitations,
  model and dependency notices. Attach verified SHA-256 checksums, licence
  and notices when drafting with the Release workflow.
- [x] Run local typecheck, lint, unit and native tests, production build and
  the Chrome and Playwright WebKit suites. WebKit covers the storage fallback
  and SVG baseline fix. It does not certify Safari.
- [ ] Complete the §7–8 flow on Safari, target devices and packaged macOS,
  including physical file transfer, one live provider and offline replay.
  Install both packs before going offline.
- [x] Build, sign and publish v1.0.0 with checksums, licence and notices.
- [ ] Download the quarantined DMG and repeat §4.5, including first launch,
  model installation, WebGPU, native encoding and a signed update from 0.9.4.
  This was not done before publication.

**Done when:** the acceptance criteria in §8 pass.

---

## 6. Per-Feature Checklist

Every deliverable in every batch follows this checklist, together with the
Definition of Done in `plan.md` §5:

- [ ] Schema v3 field (optional), migration, fixture, `budgets.ts` limit.
- [ ] Mutations through `projectCommands.ts`. One undo step per user
  action.
- [ ] `LayerRenderer` + every export path: PNG/JPEG/WebP, SVG, HTML (both
  modes), GIF/video (renders, not animatable), PDF, `.calqo`.
- [ ] Specific export warnings where fidelity drops.
- [ ] Asset ids reachable by `remapProjectAssetIds` (copies, starters,
  backups).
- [ ] AI prompts, output schemas, `agentSkillFile`, MCP `operationSchemas`.
- [ ] Test every offered AI engine and the missing-key state. For local options,
  verify the pinned manifest, licence, notices, size, speed, quality and
  missing-pack state. Keep API-only tools free of download prompts.
- [ ] EN + FR strings. Light, dark and `data-transparency="solid"`.
- [ ] Mobile decision applied (edit / render-only).
- [ ] Browser (Chrome + Safari) and desktop parity verified. Native
  acceleration optional.
- [ ] Unit tests + at least one E2E path for the feature.

---

## 7. Reliability Gates — Folded In and Relaxed (proposal)

### Keep as 1.0 blockers

- `.calqo` portability as a tested contract (Milestone B) — more important now
  that assets carry derivatives and ops.
- Beta-critical E2E flows (Milestone A): create/edit/export/reload, envelope
  import, malformed import recovery, mobile viewport path. Extended with one
  flow per batch.
- Schema compatibility freeze (Milestone F).
- Smoke matrix on **Chrome, Safari, and the non-notarized macOS desktop app**
  (installed from a quarantined DMG download).
- Verify that secure settings never export API keys (Milestone C).
- Docs: getting started, export fidelity, AI/privacy (exists), new
  editing tools.
- Release artifact basics: checksums, licence, third-party notices (now
  required because of models).

### Move to 1.x

- Notarized macOS builds. **1.0 ships ad-hoc signed and not notarized** (§4.5),
  with the documented Gatekeeper "Open Anyway" step.
- PWA as a release-gated surface. Mark it **experimental** in 1.0.
- Intel macOS, Windows and Linux desktop builds.
- Live-provider verification across every AI provider. The 1.0 gate is the mock
  path plus a smoke test with one real provider.
- Full documentation set (translation workflow deep-dive, troubleshooting
  guide).
- Multi-browser bug bash beyond Chrome/Safari/desktop.
- MCP Live Drawing (Milestone E) stays opt-in unless it meets its safety bar.

---

## 8. 1.0 Acceptance Criteria

A user can, offline and without an account:

1. Start from a starter, drop in a photo, **remove its background** on device,
   **adjust** it with a preset, and **erase** a distraction.
2. Put that photo **inside headline text**, add a **curved** subtitle and a
   **glow**, using a **blend mode** over a textured background.
3. Draw a simple logo with the **pen**, combine shapes with **boolean ops**,
   export it as clean SVG.
4. **Magic-resize** the post to story, landscape and portrait, translate it to
   French, and review all formats with no overflow.
5. Turn it into a **10-page carousel** and export a **PDF** per locale.
6. Save, move and reopen the `.calqo` file on another machine with every edit
   still non-destructive.

Step 1's AI tools need either the optional open-source model packs (installed
once from the app, then offline) or an API engine with the user's key. Every
other step needs neither. With a provider key, the same user can also generate
images and use generative fill.

---

## 9. Open Decisions

| # | Decision | Default until decided |
| --- | --- | --- |
| 1 | **Model choices**: which permissive-licence packs to offer per capability (licence policy decided 2026-12-11: Apache-2.0/MIT/BSD only, no restrictive packs) | Decided per pack after the B0 spikes |
| 2 | **Object erase quality bar**: if no small open-source inpaint pack is good enough, does erase ship API-only in 1.0? | Local pack + API variant; API-only fallback if the spike fails |
| 3 | **PDF grade**: screen-only (RGB) or print-grade (CMYK, bleed, crop marks)? | Screen-grade in 1.0; print-grade in 1.x |
| 4 | **Gate split** in §7: confirm which gates stay as 1.0 blockers | As proposed in §7 |
| 5 | **Linked copies** in magic resize: in 1.0 or 1.1? | Stretch goal in B8 |
| 6 | **Local model scope** (decided 2026-12-11) | Small downloads and fast, focused tasks only. Show size and check free space. Image generation and generative fill are API-only for 1.0. |
| 7 | **Warp text rendering**: path-based (vector, exportable) or raster distortion | Decided by the B7 spike |
