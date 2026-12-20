# Calqo roadmap

> **2026-12-19 · [1.1.1 released](https://github.com/kilianvivien/calqo/releases/tag/v1.1.1)**
> Start with animation, then refine drawing, shapes and selection. Follow
> with typography and layout, reusable components, preflight and bulk creation.
> Explore Claude in the macOS Agent tab in parallel.

## Close out 1.1.1

The Apple Silicon build passed signature, checksum and video linkage checks.
The updater serves 1.1.1. All 894 JavaScript and 32 Rust tests passed.
Chrome smoke tests were not rerun for this release.

- [ ] Run Chrome smoke tests and verify a quarantined Mac install and an
      in-app update from 1.1.0. Open an existing animated project and export it.
- [ ] In the packaged [Mistral Vibe preview](calqo-in-app-agent-chat-plan.md#13-implementation-and-verification-2026-12-19),
      test sign-in, approval and denial, SVG insertion, generated images
      (including Antigravity paths), cancellation and session reload.
- [ ] Record Safari, physical-device, live-provider and cross-machine transfer
      results against [1.0 Batch 11](Old/roadmap-1.0.md). Keep untested cases open.

## Phase 1 · Animate

> **2026-12-20 · In progress on `release/1.2.0` (app 1.2.0, unreleased).**
> All three slices are implemented with unit, component and Chromium E2E
> coverage. Not yet done: the cross-format release check, Safari/WebKit and
> packaged-Mac passes, and stylus/phone checks. Open items stay unchecked below.

**First usable milestone** — Open a finished post, stagger the headline,
image and call to action, then adjust all three against a looping preview
without losing their relative timing. Ship this workflow before adding curves.

The [existing editor](Old/calqo-animation-extension-plan.md) has presets, scenes,
a timing overview and a compact lane for the selected layer. Each diamond
captures position, scale, rotation and opacity together. Keep that shortcut
and make the expanded timeline optional.

### 1. Edit timing across layers

- [x] Expand the timing overview into a resizable timeline with layer names,
      a shared playhead, zoom to fit, frame stepping and a loop range.
      Selecting a row selects its canvas layer and vice versa.
- [x] Drag preset bars and pose diamonds, nudge by keyboard and snap to the
      playhead or nearby edges. Show the time delta and allow snap override.
      Move a selection as one unit, stopping at scene bounds or collisions.
      Escape cancels the gesture. One undo restores every affected layer.
- [x] Add **Stagger** with a choice of layer order, interval and live preview.
      Flag overflow before applying. Keep zoom, selection and loop range local
      to the editor. Reuse existing project timing data.

**Acceptance** — In a five-second fixture, stagger three layers by 150 ms,
shift them together by 500 ms and verify starts at 500, 650 and 800 ms.
Undo, redo, save and reopen. Check keyboard-only editing and confirm the
compact controls still work on a phone.

- [x] Stagger, grouped shift, undo/redo, save and reopen, keyboard-only
      nudging (`animationTimeline.test.ts`, `expandedTimeline.test.tsx`,
      `e2e/animateTimeline.spec.ts`).
- [ ] Phone check. The phone surface still has no Animate UI. On narrow
      desktop windows the transport keeps its compact controls and hides
      frame stepping, loop and expand below the `sm`/`md` breakpoints.

Implementation notes: `src/editor/animation/timeline.ts` is the pure model
for rows, drag ranges, snapping, stagger and loop time. Edits are written
back as preset delays and pose times through `applyLayerAnimations`, with
no schema change. The editor-local state is in `src/lib/state/timelineStore.ts`
and the loop range is in `animationPlaybackStore`. Option/Alt turns snapping
off. Arrow keys move the selection by one frame and Shift+arrow by ten.
Comma and period step the playhead. Stagger moves each layer's entrance,
or the intermediate poses of a keyframed layer. Exits stay anchored to the
scene end.

### 2. Refine motion on the canvas

- [x] With a pose selected, draw its position path and ghost the previous
      and next poses. Drag a point to change position at that time while
      preserving the base layout, rotation, scale and opacity.
- [x] Add per-segment easing previews and a curve editor with reset.
      Start with supported easing values. Check how custom curves would
      round-trip through the schema, MCP and exporters before enabling them.
- [x] Let users copy motion to another layer and choose whether to preserve
      timing or fit the destination duration. Preview replacement of existing
      motion and allow cancellation.

**Acceptance** — Adjust a headline’s landing and ease-out, copy it to a
second headline, then change locale. Verify the text stays editable, the
static composition is unchanged and both motions survive reopening.

- [ ] Run this end to end in a browser. Unit coverage exists for path
      geometry, position-only pose edits, segment easing and transfer
      (`motionTransfer.test.ts`).

Custom-curve assessment: MP4, GIF and animated HTML all sample the shared
evaluator, so a new curve type would export without further work. The cost
is in the contract. `easingSchema` is a closed enum used by the project
schema and the MCP `setLayerMotionKeyframe` schema, and older Calqo versions
would reject a project that contains a curve object. Enabling custom curves
needs a schema version bump with migration fixtures, MCP schema and guide
updates, and an evaluator easing function. The picker offers the six
supported curves until that work is done.

“Fit” scales timing to the destination scene. “Keep timing” keeps absolute
milliseconds, trimming at a shorter scene or holding the last pose on a
longer one. Offsets scale with the artboard’s short side. Presets that a
layer cannot use, such as text reveals on shapes, and locked layers are
listed as skipped.

### 3. Reuse and export

- [x] Save reusable motion presets locally, including stagger settings.
      Apply them to different text lengths and aspect ratios. Exclude source
      content, asset references and absolute layer IDs.
- [x] Add a seamless-loop preview that jumps across the last/first frame
      boundary. Surface unsupported effects before export and offer a
      supported format or an explicit fallback.

Presets are stored in app settings under `animation.motionPresets` and are
validated on load. Applying a preset fits it to the destination scene. The
seam check plays a wrapping loop range around the scene boundary. Export
preflight (`src/editor/export/animationPreflight.ts`) blocks GIFs longer than
15 s and HTML exports that would flatten motion until the user switches to MP4
or accepts the fallback. GIF frame-rate limits, text reveals that play as a
whole and timing conflicts are shown as notes.

**Release check for every slice** — Compare editor playback with decoded
MP4 and GIF frames and animated HTML at the start, between poses, at a
keyframe and across the loop boundary. Account for frame quantization.
Include a legacy project, a static export and EN/FR text in the fixtures.
Record timing drift, visual differences and export time on browser and Mac.

- [ ] Not run for 1.2.0 yet. The changes do not touch the compiler, evaluator
      or exporters. Timing edits only change existing preset and keyframe
      fields, so the existing conformance tests still apply.

## Phase 2 · Drawing, shapes and selection

**Goal** — Draw a badge over a photo, refine its outline and select a thin
detail inside a group without moving the artwork underneath. Build on the
[existing pen, node and boolean tools](Old/roadmap-1.0.md#batch-6--bézier-pen-node-editing--boolean-ops-l).

### 1. Drawing and path editing

- [ ] Add adjustable freehand stabilization with a live preview. Preserve
      deliberate corners, pressure changes and stroke endpoints. Compare
      quick flicks, tight turns and slow curves before and after pen-up.
- [ ] Preview the next Bézier segment and highlight the anchor that will
      close or resume a path. Make handles easier to grab at low zoom and
      let users select and nudge several anchors together.

### 2. Shape creation and refinement

- [ ] Show dimensions while dragging. Make aspect locking, drawing from the
      center and snapping consistent across shapes, with visible hints.
- [ ] Add on-canvas controls for individual corner radii, polygon sides and
      star depth. Keep values in sync with the inspector and editable after
      resizing. Preview boolean results before applying them.

### 3. Precise selection

- [ ] Highlight the click target before selection. Use a screen-space hit
      tolerance for thin strokes and small handles. Let users cycle through
      overlapping layers and select a group member directly.
- [ ] Support marquee selection by containment or intersection, with clear
      add/remove feedback. Skip locked and hidden layers. Distinguish a
      selection drag from a move and let Escape cancel either gesture.

**Acceptance** — Repeat the badge workflow at 25%, 100% and 400% zoom with
a mouse or trackpad. Check touch targets and pressure on a stylus device.
Verify that each completed edit takes one undo, cancelled gestures leave
the project unchanged, and the background stays put. Reopen the project
and compare stroke widths, corners and cutouts in the editor, SVG and PNG.

## Phase 3 · Typography and layout

**Goal** — Keep a headline, supporting copy and call to action balanced when
the language or format changes.

- [ ] Extend letter spacing with per-pair kerning, range-level tracking and
      paragraph spacing. Support mixed styles within a text layer and
      preserve emphasis when editing each locale.
- [ ] Add balanced headline wrapping, optical alignment, column and baseline
      guides, and optional suggestions for uneven spacing.
- [ ] Introduce horizontal and vertical auto-layout groups with padding,
      gaps, alignment and sizing that follows content or fills available
      space. Respect these constraints during Magic Resize.
- [ ] Let users link text to a saved typography style, preview an update
      across the project and detach individual layers.

**Acceptance** — Switch a square announcement to a longer French headline
and resize it to a story. The button follows the copy without overlap.
Verify line breaks and inline emphasis in preview, PNG and editable HTML.

## Phase 4 · Components and reusable design systems

**Goal** — Turn a recurring design into a template whose branding can be
updated without overwriting local content.

- [ ] Extend Brand Lite with named color, typography and spacing variables.
      Preview affected layers before applying a change and support one undo.
- [ ] Turn a group into a reusable component with linked instances. Expose
      text, image and color overrides, protect fixed elements and let users
      reset overrides or detach an instance.
- [ ] Save components, assets and templates in a local cross-project library.
      Make library updates opt-in per project. Embed the resources needed to
      open a portable project independently of the original library.

**Acceptance** — Reuse a branded footer in two projects. Accept a logo update
in one and keep the other unchanged. Verify localized calls to action survive
the update and the exported project opens on a second machine.

## Phase 5 · Design quality and preflight

**Goal** — Find issues across formats and languages before exporting.

- [ ] Preview platform crops, interface overlays and safe areas. Let users
      toggle guides without including them in the artwork.
- [ ] Extend resize fit checks to flag text overflow, possible collisions,
      low contrast, insufficient image resolution, missing translations and
      deviations from linked brand styles. Jump to the affected layer and
      allow intentional overlaps to be dismissed.
- [ ] Check animated text reading time and loop boundaries. Compare quality
      and estimated file size across export settings.
- [ ] Keep core checks local. Offer optional AI critique with a preview of
      what will be shared and let users approve suggestions individually.

**Acceptance** — Seed a clipped French headline, a missing translation and
a low-resolution photo across three formats. Find each from one review
screen offline, fix the source, rerun checks and verify the warnings clear.

## Phase 6 · Campaigns and bulk creation

**Goal** — Produce a coordinated set of posts from one editable template.

- [ ] Import a local CSV or paste spreadsheet rows. Map columns to template
      text, localized copy and image fields. Preview sample rows and report
      missing assets or invalid values before generating the batch.
- [ ] Build on Magic Resize and linked copies to generate a campaign by
      record, format and locale. Review variants side by side, filter by
      preflight warnings and batch-edit shared content while preserving
      per-format layout overrides.
- [ ] Export selected variants with configurable filenames and locale
      folders. Detect naming collisions up front and retry failed outputs
      without regenerating successful files.

**Acceptance** — Generate 10 products × 4 languages × 3 formats locally.
Correct one product's image across its 12 variants, preserve a custom story
crop and verify 120 uniquely named files in the exported ZIP.

## Explore separately · Claude Agent on macOS

**Preferred approach** — Like the Vibe preview and experimental Codex and
Antigravity integrations, let the installed agent manage sign-in. Explore
driving the user’s unmodified Claude Code through the official Agent SDK.
External MCP works today. In-app Claude remains disabled.

- [ ] Confirm with Anthropic whether its [hosting rules](https://code.claude.com/docs/en/legal-and-compliance)
      cover this SDK-driven chat UI with subscription use. Record the answer,
      applicable Commercial Terms and distribution requirements in
      [the agent plan, §5.2.2](calqo-in-app-agent-chat-plan.md#522-claude-agent-on-macos).
- [ ] Prototype the local driver against the existing Agent tab and scoped
      MCP session. Verify streaming, approvals, cancellation and cleanup in
      the packaged app. Leave login and billing with Claude Code.
- [ ] If subscription use is unclear or unavailable, evaluate a separate,
      explicitly selected API-key mode. Never switch billing automatically.
      Keep external MCP available if neither in-app option passes review.

## Definition of done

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

## History

See the [archived beta and 1.0 plan](Old/calqo-beta-and-1.0-roadmap.md)
for milestones A–F and release notes, and [refinement verification](Old/refinement-verification.md)
for earlier test evidence.
