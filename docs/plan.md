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
      results against [1.0 Batch 11](roadmap-1.0.md). Keep untested cases open.

## Phase 1 · Animate

**First usable milestone** — Open a finished post, stagger the headline,
image and call to action, then adjust all three against a looping preview
without losing their relative timing. Ship this workflow before adding curves.

The [existing editor](calqo-animation-extension-plan.md) has presets, scenes,
a timing overview and a compact lane for the selected layer. Each diamond
captures position, scale, rotation and opacity together. Keep that shortcut
and make the expanded timeline optional.

### 1. Edit timing across layers

- [ ] Expand the timing overview into a resizable timeline with layer names,
      a shared playhead, zoom to fit, frame stepping and a loop range.
      Selecting a row selects its canvas layer and vice versa.
- [ ] Drag preset bars and pose diamonds, nudge by keyboard and snap to the
      playhead or nearby edges. Show the time delta and allow snap override.
      Move a selection as one unit, stopping at scene bounds or collisions.
      Escape cancels the gesture. One undo restores every affected layer.
- [ ] Add **Stagger** with a choice of layer order, interval and live preview.
      Flag overflow before applying. Keep zoom, selection and loop range local
      to the editor. Reuse existing project timing data.

**Acceptance** — In a five-second fixture, stagger three layers by 150 ms,
shift them together by 500 ms and verify starts at 500, 650 and 800 ms.
Undo, redo, save and reopen. Check keyboard-only editing and confirm the
compact controls still work on a phone.

### 2. Refine motion on the canvas

- [ ] With a pose selected, draw its position path and ghost the previous
      and next poses. Drag a point to change position at that time while
      preserving the base layout, rotation, scale and opacity.
- [ ] Add per-segment easing previews and a curve editor with reset.
      Start with supported easing values. Check how custom curves would
      round-trip through the schema, MCP and exporters before enabling them.
- [ ] Let users copy motion to another layer and choose whether to preserve
      timing or fit the destination duration. Preview replacement of existing
      motion and allow cancellation.

**Acceptance** — Adjust a headline’s landing and ease-out, copy it to a
second headline, then change locale. Verify the text stays editable, the
static composition is unchanged and both motions survive reopening.

### 3. Reuse and export

- [ ] Save reusable motion presets locally, including stagger settings.
      Apply them to different text lengths and aspect ratios. Exclude source
      content, asset references and absolute layer IDs.
- [ ] Add a seamless-loop preview that jumps across the last/first frame
      boundary. Surface unsupported effects before export and offer a
      supported format or an explicit fallback.

**Release check for every slice** — Compare editor playback with decoded
MP4 and GIF frames and animated HTML at the start, between poses, at a
keyframe and across the loop boundary. Account for frame quantization.
Include a legacy project, a static export and EN/FR text in the fixtures.
Record timing drift, visual differences and export time on browser and Mac.

## Phase 2 · Drawing, shapes and selection

**Goal** — Draw a badge over a photo, refine its outline and select a thin
detail inside a group without moving the artwork underneath. Build on the
[existing pen, node and boolean tools](roadmap-1.0.md#batch-6--bézier-pen-node-editing--boolean-ops-l).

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
for milestones A–F and release notes, and [refinement verification](refinement-verification.md)
for earlier test evidence.
