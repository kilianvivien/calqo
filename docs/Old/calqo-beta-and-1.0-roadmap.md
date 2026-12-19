# Calqo beta and 1.0 roadmap (archived)

> Historical snapshot through 1.1.1. See the [active roadmap](../plan.md) for priorities.


> **2026-12-19 · [1.1.0 released](https://github.com/kilianvivien/calqo/releases/tag/v1.1.0)** —
> [In-app agent chat](../calqo-in-app-agent-chat-plan.md) ships as a macOS preview
> with Mistral Vibe. The inspector shows the active model and effort, canvas
> approval mode and grouped activity. Packaged interactive checks remain open.

> **2026-12-12 — [1.0.2 released](https://github.com/kilianvivien/calqo/releases/tag/v1.0.2)**, after
> **[1.0.1](https://github.com/kilianvivien/calqo/releases/tag/v1.0.1) and
> [1.0.0](https://github.com/kilianvivien/calqo/releases/tag/v1.0.0).** The active plan is
> [the 1.0 roadmap](../roadmap-1.0.md). Batch 11 records the flag decisions,
> compatibility and memory checks, and shared UI pass for Batches 1–10.
> All 1.0 editing tools are available by default. Agent drawing stays opt-in.
> The pen uses a compact icon toolbar. Generation and generative fill
> offer GPT Image 2.6 Sunburst and Gemini Nano Banana 3.
> New users get a hands-on welcome tour. Checks still
> open after the release include Safari, physical devices, a live provider, a cross-machine
> project transfer and the quarantined macOS install and update. See §§5–8
> of the active plan for evidence and outstanding acceptance checks.

### Tooling verification — 2026-11-03

Playwright is updated to 1.64.1 (1.65.2 since 0.9.1). Browser tests use the installed stable Chrome
channel, with a minimum version of 156.0.8078.73; CI installs stable Chrome.
Typecheck and all 9 browser tests passed. This is a development-tooling update;
no application version or release status changed.

**Planning date:** 2026-06-27
**Status refreshed:** 2026-12-19
**Current working-tree version:** `1.1.1` in package and Tauri metadata
**Release status:** [`v1.1.1`](https://github.com/kilianvivien/calqo/releases/tag/v1.1.1)
was published on 2026-12-19 from a local Apple Silicon build. AVFoundation
linkage, VideoToolbox symbols, the minisign signature against the app's public
key and the release checksums passed verification. The public updater endpoint
serves the 1.1.1 manifest. All 894 JavaScript unit tests and 32 Rust unit tests
passed; the Chrome smoke tests were not rerun for this release. Agent SVG
insertion, chat image paths (including Antigravity's image folder) and an
in-app update from 1.1.0 remain unverified in the packaged app.
[`v1.1.0`](https://github.com/kilianvivien/calqo/releases/tag/v1.1.0) was
published the same day from the [Release workflow](https://github.com/kilianvivien/calqo/actions/runs/50498529070).
See [refinement verification](../refinement-verification.md) for earlier checks.
**Planning inputs:** `docs/Old/calqo-post-phase-m-implementation-plan.md`,
`docs/Old/calqo-mcp-live-drawing-implementation-plan.md`,
`docs/Old/PRD-calqo-v0.5.md`, README, package scripts, schema/export/adapter code,
and current test files.

This roadmap replaces the old phase-letter backlog as the practical plan for
getting Calqo out of alpha, through a first beta, and then to 1.0.

The bias is deliberate: **make the current editor trustworthy before adding
more editor surface area**. Calqo already has enough product to deserve polish:
desktop shell, browser editor, mobile quick edit, prompt-a-template,
translation, portable `.calqo` envelopes, raster/SVG/HTML-wrapper export,
creative frames/strokes, PWA prompts, and a public alpha DMG. The next release
should prove that those features are reliable, recoverable, documented, and
repeatable.

---

## 1. Current Snapshot

### 1.1.0 — macOS agent chat preview (released 2026-12-19)

- [x] In-app chat with Mistral Vibe, with model and effort controls, canvas
  approvals and grouped activity in the inspector.
- [x] The Mistral model picker suggests `mistral-5-flash` and `mistral-5-nano`
  (public preview). The default stays `mistral-large-4`.

### 1.0.2 — Photo editing polish (released 2026-12-12)

- [x] Curves are edited on the graph: five draggable handles per channel,
  arrow keys, double-click to reset a point, and one undo step per drag. The
  slider rows are gone. The saved format and rendering are unchanged.
- [x] The retouch dialog has an icon tool rail, the photo at its center and a
  settings panel. A hint and numbered steps say what to do next. Hold Compare
  to see the original; `[` and `]` size the brush; Cmd/Ctrl+Z works inside the
  dialog; Expand margins can be dragged on the photo.
- [x] npm and Rust dependencies are updated within their current major
  versions, which clears the open Dependabot alerts. TypeScript 7, Paper 0.17
  and rmcp 3 are left for later.

### 1.0.1 — Canvas navigation and starters (released 2026-12-12)

- [x] Coherent canvas navigation. A mouse wheel, a trackpad pinch and
  Cmd/Ctrl + scroll zoom at the pointer; a two-finger scroll pans. Double-click
  empty canvas, or anywhere with the hand, to zoom in or return to fit. The
  desktop app also maps the trackpad's two-finger double tap (smart zoom).
- [x] Only the select tool picks, drags and transforms layers. The hand tool,
  Space or a middle-button drag moves the canvas one to one.
- [x] A resized window keeps a chosen view; a fitted artboard is reframed.
- [x] 56 starters, up from 42: two more per category, all in English and
  French, adding LinkedIn, Threads, Bluesky and TikTok formats, two more
  carousels and two animated covers. Nearly all existing starters were
  refreshed with 1.0 tools, and clipped or overlapping text was fixed.
- [x] Starter thumbnails are rendered by the app (`pnpm starters:thumbnails`).
- [ ] Check wheel, pinch and smart zoom on real hardware in the macOS app.
  Browsers do not name the input device, so wheel detection is a heuristic
  (`src/editor/canvas/viewport.ts`).

### 0.9.4 — Editable SVG lettering (released 2026-12-10)

- [x] Edit live SVG lettering, including styled spans and text on paths, from
  the desktop layer inspector or mobile text sheet. Text edits are undoable.

### 0.9.3 — Layered SVG import (released)

- [x] Import embedded SVG images and separable vector groups as individual
  project layers, with one undo step per file.
- [x] Preserve hidden layer state and carry SVG tints through canvas and export.

### 0.9.2 — Window appearance fix (released 2026-12-09)

- [x] The native window follows the app theme (`appWindow.setTheme`), so macOS
  draws light-mode traffic lights for a Light app on a Dark Mac.
- [x] Version bump to 0.9.2, release notes, and download link.

### 0.9.1 — Dependency and model refresh (released 2026-12-09)

- [x] Dependency refresh: all minor/patch updates plus `@anthropic-ai/sdk` 1.x
  (API version `2026-10-21`), i18next 27, react-i18next 18, jsdom 31,
  jest-dom 8. TypeScript stays on 6.x until typescript-eslint supports 7.
  Dynamic i18n keys go through `asTranslate` (`src/lib/i18n/translate.ts`).
- [x] Model defaults: Gemini `gemini-4-hydrogen`, OpenAI `gpt-6.2-sol`,
  Mistral `mistral-large-4`; untouched old defaults and the OpenAI models
  retired on 2026-12-11 migrate. Claude refusal fallbacks cover Fable 5.2.
- [x] Model picker offers built-in suggestions per provider before the live list
  loads.
- [x] Tauri Rust crates aligned with the npm packages (tauri 2.13, tauri-build
  2.8, plugin-dialog 2.9, plugin-fs 2.8, plugin-clipboard-manager 2.5,
  plugin-updater 2.14); building them needs Rust 1.94 or newer.
- [x] Version bump to 0.9.1, release notes, and download link.

### 0.9.0 — AI quality (released 2026-10-09)

Phase 1:

- [x] Low-risk dependency refresh: Tauri API/CLI/plugins, React 19.3,
  react-konva, mediabunny, Dexie, DOMPurify, Zustand, Playwright, Prettier,
  typescript-eslint, Tailwind, Testing Library. New runtime dependency:
  `@anthropic-ai/sdk`, loaded lazily only when Claude is selected.
- [x] Provider defaults: Gemini `gemini-3.8-flash`, Ollama `gemma4`,
  OpenRouter `openrouter/free` (the previous OpenRouter default pointed at a
  retired model). Untouched stale defaults migrate; user-chosen models do not.
- [x] New presets: Anthropic Claude (official SDK adapter, default
  `claude-opus-5-5`) and OpenAI.
- [x] Shared request layer (`src/editor/ai/completion*.ts`): streaming with an
  idle timeout instead of a fixed 45 s deadline, cancellation, JSON-schema
  output with fallback to JSON mode, image input, inline-reasoning stripping,
  and a downgrade ladder for endpoints that reject a schema, images, a custom
  temperature or streaming. Downgrades surface as diagnostics warnings.
- [x] Model picker: the Model field can load the provider's live model list.
- [x] Prompt-a-template quality: the uploaded style reference is sent as an
  image to vision-capable models; the prompt now describes gradients, groups,
  shadows and layout guidance; gradient shorthand is normalized; contrast is
  checked against gradient stops; progress and cancel in the dialog. The
  "paste an image URL" field became a free-text style note, because models
  cannot open links. Works with no project open.
- [x] Edit with AI (`designEditService.ts`, `EditDesignDialog.tsx`): the model
  returns MCP-style operations, executed by the MCP executor as one undoable,
  all-or-nothing batch with a revision check and one repair retry. Scope is
  deliberately static layout on the active artboard; locked layers are left
  alone; images/SVGs cannot be created.
- [x] Copy tools on text layers: shorten, rephrase, punchier, formal,
  friendlier, proofread, with one tightening retry on overflow.
- [x] Translation: several target locales per run, batches of 40 items, a
  shortening pass for overflowing text, single-undo apply.
- [x] User doc: [AI providers: setup and privacy](../ai-providers.md).
- [x] Tests: `aiRequestLayer.test.ts`, `aiDesignEdit.test.ts`,
  `e2e/ai-edit-smoke.spec.ts` (stubbed endpoint, including a streamed reply).

Carried past the release:

- [ ] Hands-on runs against real providers. Everything above is verified
  against stubs only; model ids were checked against vendor pages on
  2026-10-09 but no live request was made.
- [ ] Apple Intelligence check for the new flows (it keeps the compact prompt
  and has no image input; design edits may exceed its context).
- [ ] Mobile: Edit with AI and copy tools are desktop-shell only.
- [x] Version bump to 0.9.0, release notes, and download link.

Phase 2, one commit per step:

- [x] Build and test tooling: Vite 8, @vitejs/plugin-react 6, vite-plugin-pwa
  2, Vitest 5, jsdom 30. No config changes; the Safari 14 target still
  down-levels the bundle.
- [x] Lint tooling: ESLint 10, eslint-plugin-react-hooks 7, jest-dom 7. The
  React Compiler rules that react-hooks 7 adds to `recommended`
  (`set-state-in-effect`, `refs`, `immutability`) are switched off in
  `eslint.config.js`: 57 pre-existing findings, deferred to their own change.
- [x] nanoid 6, tailwind-merge 3, lucide-react 1 (brand icons removed
  upstream; the GitHub link uses `src/components/GithubIcon.tsx`).
- [x] immer 11; i18next 26 and react-i18next 17.
- [x] Zod 4. Two behaviour changes needed code: `.partial()` now applies field
  defaults, which would have reset untouched style/marker properties on every
  `updateLayer` patch (fixed with a default-free `patchOf`, regression test in
  `mcpExecutor.test.ts`); and union errors moved to `errors` with
  branch-relative paths.
- [x] Konva 10 with `Konva.legacyTextRendering = true`. Konva 10's default
  alphabetic baseline shifts all text; a PNG export of a text-heavy fixture is
  byte-identical between Konva 9.3.22 and 10.7.1 with the flag on. Adopting the
  new baseline would need the text overlay and HTML/SVG exports recalibrated
  and a migration story for existing designs.
- [x] TypeScript 6.0 (pinned `~6.0.3`). Dropped the deprecated `baseUrl`
  from `tsconfig.json`, so the config is ready for 7.
- [ ] TypeScript 7 stays deferred: typescript-eslint 8.71 supports
  `<6.1.0` only, and TypeScript 7 no longer ships the compiler API it is
  built on. Revisit when typescript-eslint supports it.
- [x] Post-upgrade cleanup: Rust Tauri crates updated to match the npm
  packages (tauri 2.12, plugins), Zod's no-op `.finite()` calls removed,
  ESLint config moved from the deprecated `tseslint.config` to
  `defineConfig`, lockfile deduped.
- [x] Native build: signed arm64 release built locally on the updated Tauri
  crates and verified (see the release status above).
- [ ] Open Dependabot alerts on Rust crates (`rustls`, `rmcp`) to review.

The local browser gate now passes 691 unit tests and 9 Chromium smoke tests.

Implemented and worth protecting:

- macOS SDK refresh (0.7.2): local build scripts explicitly select the active
  Xcode SDK (27 or newer), retain minimum macOS 11.0 and native traffic lights,
  and provide a Mach-O SDK verification command. The manual Release workflow
  uses the Xcode 27 preview runner and verifies SDK/deployment metadata.
  - Validation: release checks pass (649 unit tests); the arm64 0.7.2 release
    app builds with VideoToolbox enabled. Mach-O reports SDK 27.0 / minimum
    11.0; bundle version/minimum, ad-hoc signature and AVFoundation linkage
    are verified. Hosted workflow and visual comparison of traffic lights
    remain unverified; SDK-dependent appearance is a hypothesis.
- macOS titlebar alignment (0.7.1): use native traffic-light inset `(18, 24)`
  for the 44px toolbar. The initial `y: 20` correction was 4 logical pixels too
  high in the user's dev-app screenshot; lower it by that measured amount.
- AI provider cleanup (0.7.1): remove the offline demo option. Saved demo
  selections fall back to AI off, preserving configured real providers.
  - Validation: `pnpm release:check` passes (649 tests), and the macOS debug
    app bundle builds. Native visual verification remains pending because the
    accessibility inspection tool timed out.
- Apple Intelligence (0.8.0): add the on-device AFM 3 provider for the macOS
  app, with native preflight, managed `fm serve` lifecycle, loopback-only chat
  proxying, cancellation, a persisted on/off switch, bilingual setup guidance,
  and exit cleanup.
- Core browser editor: projects, tabs, artboards, layers, Konva canvas,
  selection, transform, grouping, undo/redo, alignment, snapping, arrange tools.
- Local-first storage and portability boundaries: Dexie-backed browser storage,
  Tauri file/settings/dialog/clipboard/font adapters, and a shared project
  schema.
- `.calqo` export/import already serializes a `calqo.project` envelope with
  inlined asset data URLs. Portability exists; it now needs compatibility,
  repair UX, and release testing.
- Export pipeline: PNG/JPG/WebP, SVG with documented caveats, HTML raster
  wrapper and editable HTML, batch export, layer-specific export warnings.
- Animation: scene timing, transitions, GIF/video export, and native VideoToolbox.
- AI: Gemini-specific path, OpenAI-compatible providers, local
  provider options, prompt-a-template, translation, provider diagnostics, secure
  desktop settings.
- Multilingual content: per-project locales, per-layer content variants,
  glossary support, translation pipeline.
- Tauri foundation: macOS desktop shell, native menus, native open/save,
  macOS Keychain-backed key handling with legacy migration, local fonts, native clipboard/image
  flows, Apple Silicon DMG packaging.
- Responsive phone browser surface: project browser, active-artboard editor,
  bottom sheets, text/image/color/layer/arrange/translate/export/share flows.
- Tablet-ready desktop editor (iPad PWA / touch screens): the full desktop
  shell drives with touch and Apple Pencil — stage touch handlers, two-finger
  pinch-zoom/pan (canvas and crop editor), long-press context menu,
  finger-sized transform/crop handles on coarse pointers, expanded tap targets
  on shell chrome, and viewport/overscroll locking in standalone mode. The
  macOS Tauri app inherits the same interactions for Sidecar + Pencil use.
- Creative tools: image frames, masks, filters, sticker outlines, stroke looks,
  editable raster background removal, freehand brush presets, SVG library,
  mobile styling parity.
- Tests: unit suites by phase and targeted safety regressions, plus Chromium
  smoke coverage for editor, starters, HTML, brand and asset workflows.

Clear gaps observed:

- Release metadata should be checked before every package: README, package
  metadata, Tauri config, and Cargo package version all need to name the same
  release.
- Browser CI is defined in `.github/workflows/verify.yml`; the existing macOS
  Release workflow remains manual. A successful hosted run is still required.
- Desktop release is unsigned/not notarized and Apple Silicon only.
- PWA install/update exists, but is not yet a release gate.
- Existing E2E coverage is useful but narrow; it does not yet act as a full
  browser/desktop/mobile release confidence suite.
- ~~Missing assets are warned about, but the user still needs a repair/relink
  workflow.~~ Closed: see Milestone B.
- Portable `.calqo` envelopes exist, but compatibility, size, malformed asset,
  and old-file behavior should be tested and documented as first-class release
  promises.
- ~~Editable HTML/CSS export is not implemented.~~ Closed: see Milestone B
  ("HTML (editable)" mode).
- ~~Brand/template production workflows are not implemented.~~ Closed: see
  Milestone D (local starter gallery + Brand Lite).
- MCP live drawing is a compelling future differentiator, but it introduces a
  local-agent security surface. It should be a labs track, not a beta blocker.

---

## 2. Product Principles For The Next Releases

- **Beta means dependable, not bigger.** A beta user should trust save, reopen,
  import, export, translate, and recover flows.
- **1.0 means clear promise.** The app should make the PRD's core static social
  visual workflow feel complete without pretending to be Canva.
- **No hidden platform magic.** Browser, PWA, and Tauri capabilities should be
  shown honestly, with graceful fallback paths.
- **Keep the project schema boring.** Bump schema only for real document
  contract changes. Prefer local library records for templates/brand defaults
  unless the project needs a portable snapshot.
- **Adapters stay sacred.** No direct Dexie, browser storage, filesystem,
  clipboard, or Tauri imports inside editor/UI feature code.
- **AI remains optional.** Core create/edit/export must work offline. Provider
  keys must never leak into project files, diagnostics, logs, or MCP resources.
- **Every user-facing change ships EN/FR.**
- **Known limitations are product UI, not shame.** If SVG, HTML, clipboard,
  PWA, desktop signing, or provider behavior has limits, surface them clearly.

---

## 3. Roadmap Overview

Recommended order:

1. **Milestone A - Beta Reliability Freeze**
2. **Milestone B - Portability, Export, And Recovery Polish**
3. **Milestone C - Desktop, PWA, And Release Operations**
4. **Milestone D - 1.0 Product Completion**
5. **Milestone E - MCP Live Drawing Labs**
6. **Milestone F - 1.0 Release Candidate**

Milestones A-C are the alpha-exit path. Milestones D and F form the 1.0 path.
Milestone E can run after beta foundations are stable, but it should not block
1.0 unless it is already safe, documented, and easy to disable.

---

## Milestone A - Beta Reliability Freeze

**Target:** first beta, leaving alpha.
**Theme:** stop product drift, make quality repeatable, and harden core flows.

### Deliverables

- [ ] Reconcile release metadata.
  - Update README status/download copy to match `package.json` and actual
    release tags.
  - Add a short changelog or release notes file.
  - Document which platforms are official beta targets.
- [x] Add browser CI for every pull request (unreleased refinement).
  - Install with pnpm.
  - Run `pnpm typecheck`, `pnpm test`, `pnpm lint`, and `pnpm build`.
  - Run Playwright Chromium smoke at minimum.
  - Cache pnpm and Playwright browsers appropriately.
- [x] Define a local release gate script and checklist (`pnpm verify`,
      `docs/refinement-verification.md`; native/manual checks remain explicit).
  - Browser clean install.
  - Browser build.
  - Unit tests.
  - E2E smoke.
  - Tauri dev smoke.
  - Tauri build smoke on the release machine.
- [ ] Expand E2E into beta-critical flows.
  - Fresh browser create/edit/export/reload.
  - Import a `.calqo` envelope with assets.
  - Import malformed/bare project JSON and show recovery.
  - Translate with mock provider and verify layout warnings.
  - Prompt-a-template mock path and validated adoption.
  - Mobile viewport open/edit/export path.
- [x] Add focused regression coverage for save/reopen trust (failed close,
      overlapping browser/native writes, independent imported assets).
  - Browser autosave coalescing and reload restore.
  - Native save/save-as dirty-state transitions.
  - Failed save/import messages.
  - Close/reopen behavior with unsaved native files.
- [ ] Run a stabilization bug bash.
  - One pass each on Chrome, Safari, installed PWA if available, and Tauri.
  - Track failures as release blockers or documented limitations.

### Acceptance Criteria

- A clean checkout can prove the beta gate without manual source inspection.
- README, app version, known limitations, and release artifacts agree.
- A tester can create, save, reopen, import, translate, export, and reload
  without losing work or needing to understand implementation details.
- CI is green before a beta tag is cut.

### Out Of Scope

- Editable HTML/CSS export.
- Brand kits, campaign sets, hosted galleries.
- MCP live drawing.
- Multi-platform desktop expansion beyond explicitly supported beta targets.

---

## Milestone B - Portability, Export, And Recovery Polish

**Target:** beta hardening, then 1.0 carryover.
**Theme:** projects should move between machines and exports should be
predictable.

### Deliverables

- [ ] Make `.calqo` portability a tested contract.
  - Keep the current JSON envelope format with inlined assets.
  - Add fixture files for current envelope, bare project JSON, missing asset
    references, malformed asset payloads, and older schema inputs.
  - Assert assets restore under the expected refs and layer geometry survives.
- [x] Import layered SVGs into an artboard.
  - Preserve the names, positions, and stacking order of embedded image layers
    in Pixelmator SVGs. Import separable top-level SVG groups as individual SVG
    assets with their shared definitions. Make each file import one undo step.
  - Keep positioned images as native layers in mixed raster/vector SVGs. Use
    the outer SVG viewport for sizing, including absolute units such as mm.
  - Apply SVG layer and list marker tints consistently on the canvas and in
    raster, SVG, and editable HTML exports.
- [x] Add missing asset repair UX.
  - Detect missing image/SVG assets on open/import and in diagnostics
    (`src/editor/assets/missingAssets.ts`, watched via
    `useMissingAssetsWatcher`).
  - Let users relink, remove, or keep placeholders (`RepairAssetsModal.tsx`).
  - Reject raster/SVG replacement mismatches with localized recovery copy.
  - Preserve layer geometry, frame, mask, filters, crop, and focal point when
    relinking (`relinkAsset` in `projectCommands.ts`, one undo step).
  - Surface unresolved missing assets before export (export dialog warning +
    status-bar badge).
- [x] Add package size and asset health warnings.
  - Warn before exporting huge `.calqo` files (`estimateEnvelopeBytes`, export
    dialog).
  - Flag oversized raster assets earlier in import and export flows
    (`assetHealth.ts`, import-time toast).
  - Offer user-approved downscale via `OptimizeAssetsModal.tsx` /
    `downscaleImageBlob`, applied through the same `relinkAsset` machinery
    (undoable, no hidden quality loss below rendered size × export ratio).
  - Persist editable warning thresholds as app settings and show actual encoded
    before/after sizes before approval.
- [x] Polish export mode language.
  - Renamed the raster HTML mode to "HTML (image wrapper)"; added a new
    "HTML (editable)" mode producing real text/CSS/SVG
    (`htmlLayoutExport.ts`), with per-layer fidelity tiers and rasterized
    fallback for unsupported layers.
  - Make PNG the recommended pixel-faithful path for frames, effects, masks,
    blend modes, and creative strokes.
  - Fixed portable typography fidelity: editable HTML now preserves its full
    inline text style, SVG uses semantic text anchors instead of exporter-side
    font-width offsets, and both formats embed used Google Font faces when
    available (`portableFonts.ts`).
- [x] Improve SVG/export warning specificity (layer/locale IDs, text fit versus
      decorative clipping, and navigation to the affected layer).
  - Group warnings by artboard and affected layer where practical.
  - Keep the inspector's export notes and export dialog warnings in sync.
- [ ] Add browser capability fallbacks.
  - Clipboard unsupported path.
  - Web Share unsupported path.
  - Download fallback for mobile/PWA.

### Acceptance Criteria

- A `.calqo` file with local assets can be exported, moved, imported, and
  edited on a fresh browser profile.
- Missing assets do not silently disappear; the user sees a repair path.
- HTML export does not imply editability until editable HTML/CSS is actually
  implemented.
- Export warnings are specific enough that users know whether to switch to PNG,
  relink assets, reduce asset size, or fix text overflow.

---

## Milestone C - Desktop, PWA, And Release Operations

**Target:** beta quality bar for distributed builds.
**Theme:** make installation/update paths boring.

### Deliverables

- [ ] Decide beta desktop support matrix.
  - Apple Silicon macOS only is acceptable for first beta if stated clearly.
  - Intel macOS, Windows, and Linux can remain 1.0 or later if they are not
    being built and tested.
- [ ] Sign and notarize macOS beta builds, or explicitly hold desktop at alpha.
  - Unsigned desktop builds are acceptable for developer/tester alphas, but a
    public beta should ideally avoid manual Gatekeeper workarounds.
  - Document certificate/notarization steps if credentials are available.
- [ ] Harden Tauri release flow.
  - Verify `pnpm tauri:build` from a clean checkout.
  - Verify native `.calqo` open/save round-trips.
  - Verify secure settings do not export API keys.
  - Verify native clipboard/image drop/local font smoke paths.
- [ ] Treat PWA as a real distribution path or mark it experimental.
  - Test install prompt.
  - Test update prompt.
  - Test offline/cache behavior expectations.
  - Document browser-specific limits.
- [x] In-app auto-update (0.6.4).
  - `tauri-plugin-updater` + `tauri-plugin-process` behind
    `src/lib/adapters/updater/`; the browser build reports the feature as
    unsupported and keeps using the service worker.
  - Background check after launch and every six hours, a bottom prompt for the
    hit, Settings ▸ Updates and Calqo ▸ Check for Updates… for on-demand runs,
    plus an auto-check switch and a per-version skip.
  - Signed `latest.json` served from the GitHub release; the public key ships in
    `src-tauri/tauri.conf.json`. Setup and release routine in
    `docs/releasing.md`.
- [x] Automate the release build (0.6.4).
  - `.github/workflows/release.yml` builds on an Apple Silicon runner and fails
    the run if AVFoundation/VideoToolbox is missing from the binary, if the
    updater signature is absent, or if the public key is unset.
  - `pnpm version:check` keeps `package.json`, `tauri.conf.json`, and
    `Cargo.toml` in agreement; the workflow also checks them against the tag.
  - The release is drafted, not published, so publishing stays a deliberate act.
  - Typecheck/lint/test stay local (`pnpm release:check`) rather than burning
    macOS runner minutes at 10x billing.
- [ ] Add the remaining release artifact checks.
  - SHA-256 generation.
  - Third-party notices if needed.
  - License included.
  - (Done: app version visible in UI — About and Settings ▸ Updates; release
    notes generated by the workflow.)

### Acceptance Criteria

- A beta user can install or run Calqo through the supported path without
  guessing which build is current.
- Desktop security/key-storage behavior is verified and documented.
- PWA behavior is either release-gated or clearly experimental.
- Release artifacts can be reproduced by the maintainer from a clean checkout.

---

## Milestone D - 1.0 Product Completion

**Target:** 1.0 feature-complete candidate.
**Theme:** finish the essential workflow gaps without broadening the product.

### Deliverables

- [x] Add a small local starter gallery.
  - 56 license-clean `.calqo` samples under `public/starters/` (self-made
    text/shape content, no binary assets), with exactly 6 varied starting
    points in each of marketing, editorial, event, media, lifestyle,
    diplomacy, and playful;
    credited in
    `public/starters/CREDITS.md` and schema-validated in CI
    (`src/tests/unit/starters.test.ts`).
  - Every catalogue entry includes a local thumbnail plus dimension/preset
    metadata, all validated alongside the envelopes.
  - Bundled and user starters both live in the _Starters_ tab of
    `NewProjectModal.tsx`; instantiation clones fresh asset ids via
    `starterService.ts`/`remapProjectAssetIds`.
  - The mobile new-project sheet exposes the bundled starter catalogue with
    the same localized names and category filters; the obsolete generated
    alpha sample and its dedicated entry point were removed.
  - Canvas and overview rendering wait for the exact artboard font faces to
    settle, and the Konva font-weight patch completes before React mounts, so
    the first selection cannot change fallback fonts or text measurements.
  - The native AI menu exposes a localized checked toggle for Agent Drawing;
    it starts/stops the same persisted MCP setting as the Settings pane and
    stays synchronized when either surface changes it.
- [x] Add "save as starter" or "duplicate from starter" if it stays simple.
  - "Save as starter" in the project manager (`ProjectManagerModal.tsx`)
    snapshots the current `.calqo` envelope plus a rendered thumbnail into a
    local `starters` Dexie table (`starterLibrary` adapter); starters remain
    normal Calqo projects, no new schema or marketplace.
  - Saved starters have their own pinned gallery category on desktop and phone.
    The library loads in its own effect, separate from the bundled catalogue:
    reading both in one effect tied the library to a `bundled` dependency that
    changed the moment the catalogue landed, cancelling the in-flight read so
    saved starters never appeared (`src/tests/unit/customStarters.test.tsx`
    pins the ordering).
  - Each saved starter can be renamed, duplicated, exported as a portable
    `.calqo` file, or deleted from its gallery card; phones offer open and
    delete.
  - App backups carry the starter library and restore it additively under fresh
    ids, alongside projects and brand profiles.
- [x] Keep the local project library usable as it grows.
  - The desktop project manager supports localized search plus ascending and
    descending name/date sorting, with a viewport-capped modal and an
    independently scrolling results pane.
- [x] Add lightweight brand defaults.
  - Named Brand Lite profiles (palette, heading/body font, optional logo,
    glossary defaults) live in a `brandProfiles` Dexie table as app data, never
    in the project document (`brandService.ts`, Settings ▸ Brand).
  - New-project and prompt-a-template both offer a profile selector
    (`applyBrandProfile` sets palette/glossary in one undo step; fonts flow
    through workspace defaults; logo insertion copies the blob into the
    project's own asset store).
  - Offline mock output deterministically applies the selected palette and
    distinct heading/body fonts.
  - No governance/enforcement — profiles only seed defaults, always
    overridable, and are excluded from `.calqo` exports (app-backup round-trip
    only, no keys).
- [ ] Improve AI reliability for current flows.
  - Better preflight: selected provider, key status, network expectations,
    provider-specific caveats.
  - Clear validation failures with repair guidance.
  - Ensure diagnostics and logs redact secrets.
  - 0.9.0 phase 1 covers timeouts, streaming, cancellation, capability
    downgrades and model listing (see the snapshot); live-provider
    verification is what keeps this item open.
  - Keep mock output deterministic for automated tests only.
- [ ] Polish mobile quick edit.
  - Finish touch target and reduced-transparency audit.
  - Ensure bottom sheets trap focus correctly and do not expose desktop-only
    dead ends.
  - Keep phone scoped to quick edits, image replacement, color, layers,
    translation, export/share.
- [ ] Update user documentation.
  - AI provider setup and privacy is written: `docs/ai-providers.md`.
  - Getting started.
  - Browser vs desktop differences.
  - `.calqo` portability.
  - AI provider setup and privacy.
  - Translation workflow.
  - Export fidelity and recommended formats.
  - Troubleshooting and recovery.

### Acceptance Criteria

- A new user can start from a local example, adapt it, translate it, export it,
  and save a portable file without needing a tutorial video.
- The app has enough starter material to demonstrate its strengths without
  pretending to be a template marketplace.
- Brand defaults speed up creation but never block manual overrides.
- AI and translation failures are recoverable, explainable, and testable.

### Explicitly Deferred Beyond 1.0

- Full brand kit governance.
- Template slot constraints and campaign-set generation.
- Hosted template/gallery infrastructure.
- Full blank-canvas phone authoring.
- Animation/video has shipped through the animation plan; further animation
  scope is tracked there rather than deferred wholesale.
- Real-time collaboration.

---

## Milestone E - MCP Live Drawing Labs

**Target:** opt-in labs track after beta foundations are stable.
**Theme:** let local coding agents safely create editable Calqo graphics without
making the main app less stable.

This milestone is now specified by `docs/calqo-tauri-agent-drawing-plan.md`,
which supersedes the older browser-companion plan: agent drawing is
**Tauri-only**, served by an MCP server embedded in the Rust backend, with no
companion process or sidecar. Browser users keep the static agent-skill
`.calqo` fallback. It is not a beta blocker and should not block 1.0 unless it
is complete, disabled by default, and well tested.

### MVP Scope

- [x] Add shared MCP operation contracts.
  - `src/editor/mcp/operationSchemas.ts`
  - command-level operations, not arbitrary project patches.
  - Zod validation for add/update/delete/reorder/group/artboard/content-locale
    operations.
  - `baseRevision` support to avoid stale writes.
- [x] Add an in-app operation executor.
  - Resolve project/artboard.
  - Validate all operations before mutation.
  - Apply one batch through `editProject` as one undoable step.
  - Return changed ids and structured warnings.
  - Keep autosave, history, and selection behavior in the normal command path.
- [x] Add read-only context serializers.
  - App status.
  - Active project/artboard summary.
  - Current schema/operation guidance.
  - Social preset list.
  - No raw secrets, no default asset blobs.
- [x] Add "Agent drawing" UI.
  - Disabled by default.
  - Pairing status.
  - Session token.
  - Permission mode: off, read only, ask, session write.
  - Audit log of tool calls and changed layer ids.
- [x] Implement the embedded Tauri Rust MCP server.
  - `rmcp` Streamable HTTP server on `127.0.0.1`, bearer-token auth.
  - Auto-start with the app when the settings toggle is enabled.
  - Tools: `calqo_get_status`, `calqo_get_guide`, `calqo_request_control`,
    `calqo_create_project`, `calqo_apply_operations`,
    `calqo_apply_and_preview`, `calqo_validate_operations`, `calqo_get_preview`,
    `calqo_insert_image`, `calqo_insert_svg`.
  - Copy-paste host setup snippets (Claude Code, Codex CLI, Antigravity,
    OpenCode, generic) in the Agent drawing settings tab.
- [x] Tighten the first-use and visual iteration loop from independent agent
      field reports (Claude Code / Opus 4.8 and OpenCode / GLM 5.2).
  - Publish typed operation, layer, fill, stroke, and patch schemas through
    `tools/list`; agents no longer receive unconstrained `operations.items`.
  - Add `calqo_apply_and_preview` as the preferred one-call validate → apply →
    render loop while keeping the individual tools for advanced clients.
  - Return leaf JSON paths for invalid fields, accept stroke-only line layers,
    document line point bounds, and warn when text/list copy overflows its box.
  - Make MCP server instructions self-contained so compatible hosts learn the
    workflow automatically; keep downloadable skills as a file-based fallback,
    not a prerequisite for live drawing.
  - Add user-triggered one-click setup that safely merges only Calqo's entry
    into Codex, Antigravity, and OpenCode user config (or uses Claude Code's
    own CLI); retain native copy/paste fallbacks, explicit restart guidance,
    and a starter request.
- [x] Reduce time-to-first-edit and completion latency (0.6.5).
  - Include the active artboard's editable layer context in the required status
    call and point empty sessions directly to project creation, eliminating
    routine discovery/resource round trips.
  - Return a compact quick-start from `calqo_get_guide`; keep the complete
    animation, multilingual, image, and effects reference at
    `calqo://schema/operations` so no authoring capability is removed.
  - Commit the already validated/simulated document instead of interpreting
    every operation batch twice, while retaining atomicity, one-step undo,
    autosave, selection, and revision behavior.
  - Render bounded MCP previews directly at their final scale instead of
    producing, decoding, resampling, and re-encoding a full-size PNG.
  - Guide agents to start with a substantial first draft, avoid redundant dry
    runs, stop after the brief is met, and report visible progress in concise,
    user-friendly language rather than MCP/schema internals.
- [x] Use native artboard backgrounds in agent-authored projects (0.7.0).
  - Expose a validated `setArtboardBackground` operation for solid, gradient,
    and image backgrounds instead of requiring a full-artboard shape layer.
  - Make locked canvas layers transparent to hit testing so existing AI-made
    background layers no longer swallow deselection or tool clicks.
- [x] Let capable agents add generated or web-sourced raster assets.
  - `calqo_insert_image` prefers an absolute same-machine `filePath`, so
    generated binaries never pass through model context. The Rust gateway
    reads only bounded PNG/JPEG/WebP files, converts them inside Calqo, then
    persists the blob through the asset adapter and places an editable image
    layer as one undoable change.
  - Bounded data URLs remain a compatibility fallback and tolerate base64
    line wrapping; callers must provide exactly one source.
  - Return the updated preview and asset/layer ids for immediate visual
    iteration; reject stale revisions, invalid MIME signatures, undecodable
    images, oversized blobs, and layer-cap violations.
  - Calqo does not fetch agent-supplied URLs, keeping remote credentials and
    local-network targets outside the MCP trust boundary.
  - Local MCP sessions stay alive for 24 hours instead of rmcp's five-minute
    idle default, covering image-generation and troubleshooting pauses while
    still collecting abandoned sessions.
- [x] Act on Codex's in-app chat feedback (released in 1.1.1).
  - `calqo_insert_svg` takes SVG markup (or a `.svg` path) and adds one
    sanitized, editable SVG layer in one undo step, with an aspect-preserving
    default size and optional tint.
  - In-app chats may pass `filePath` to `calqo_insert_image` for files in their
    working folder and in the agent's own generated-image folder
    (`~/.codex/generated_images` for Codex, `~/.gemini/antigravity/brain` for
    Antigravity). Paths are resolved through symlinks before the check.
  - The editing tool descriptions carry copyable background, text, shape, edit,
    SVG and image examples; Rust and Vitest tests run them against the contract.
  - Validation names where a misplaced field belongs (typography outside
    `style`, swapped `addLayer`/`updateLayer` shapes, invented `addText`-style
    operations). Typography beside a text layer is now refused instead of
    silently dropped.
  - Unverified: Antigravity's image folder and an end-to-end Codex chat run
    against a build with these changes.
- [x] Keep the browser app out of scope for live drawing.
  - Browser users get the static agent-skill `.calqo` fallback instead.
  - No companion process, WebSocket bridge, or sidecar.

### Safety Requirements

- Off by default.
- Loopback only.
- Random pairing token.
- User approval before writes.
- Strict operation validation.
- Whole-project imports still go through `safeImportProject`.
- SVG imports use existing sanitization.
- No provider keys exposed through resources, logs, diagnostics, or tool output.
- No arbitrary filesystem write tool.
- Rate limits and layer-count caps.
- Audit log visible in Calqo.

### Acceptance Criteria

- A local MCP Inspector or fake client can read status/resources.
- After explicit user approval, a local agent can add/edit editable layers in
  the desktop app.
- Undo treats one agent batch as one user-visible step.
- Invalid, malicious, stale, or oversized operation payloads fail cleanly.
- Disabling Agent drawing leaves no active bridge connection.

### Not In The MVP

- Remote MCP mode.
- Multi-agent lock management.
- Agent asset library browsing.
- Rich visual diff UI.
- Automatic provider calls unless the user invokes an AI tool.

---

## Milestone F - 1.0 Release Candidate

**Target:** final 1.0 gate.
**Theme:** prove the promise, freeze scope, and ship honestly.

### Deliverables

- [ ] Declare 1.0 supported surfaces.
  - Browser.
  - PWA, if release-gated.
  - macOS desktop, if signed/notarized and tested.
  - Other desktop platforms only if built and smoke-tested.
- [ ] Freeze the schema compatibility promise.
  - Current schema fixtures.
  - Old fixture imports.
  - Corrupt/missing asset behavior.
  - Document migration expectations.
- [ ] Run the 1.0 smoke matrix.
  - Chrome and Safari browser core path.
  - Mobile viewport path.
  - PWA path if supported.
  - Tauri path if supported.
  - Import/export path with assets.
  - AI mock path.
  - Real-provider smoke only when keys are available, with no requirement for
    contributors to possess keys.
- [ ] Complete release docs.
  - README status.
  - Changelog.
  - Known limitations.
  - Privacy/local-first note.
  - Security note for API keys and optional MCP.
  - Troubleshooting.
- [ ] Cut release artifacts.
  - Version bump.
  - Git tag.
  - GitHub release.
  - Checksums.
  - Desktop artifacts if supported.
  - Static web deployment if used.

### Acceptance Criteria

- A user can complete the core PRD jobs-to-be-done:
  - make a static social post,
  - adapt it across artboards,
  - translate it,
  - generate an editable AI starting point,
  - export it,
  - save/reopen/move it.
- The release has no hidden "works only on my machine" steps.
- Known limitations are current and visible.
- Optional labs work, including MCP, cannot compromise the stable core.

---

## 4. Cut Line

For beta, ship only when Milestones A-C are complete or explicitly narrowed.

For 1.0, ship only when Milestones A-D and F are complete. Milestone E is
allowed in 1.0 only if it remains opt-in and meets its safety requirements;
otherwise it should remain behind a labs flag or move to 1.1.

The strongest 1.0 is not the one with editable HTML or a large template system.
It is the one where Calqo's existing promise feels calm: create, edit,
translate, export, save, move, recover.

---

## 5. Definition Of Done For Roadmap Items

- Status is reflected in this file and any older implementation plan whose
  status banner would otherwise mislead contributors.
- User-facing behavior has EN/FR strings.
- Adapter boundaries are preserved.
- Schema changes include migration and fixture tests.
- Import/export compatibility is considered.
- `pnpm typecheck` passes.
- `pnpm test` passes.
- `pnpm lint` passes.
- Relevant E2E smoke is added or updated.
- README/docs/known limitations change with product behavior.
- No API keys, local paths, or private asset data leak into diagnostics, logs,
  project exports, or MCP resources.
