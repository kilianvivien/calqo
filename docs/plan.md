# Calqo roadmap

> **2026-12-19 · [1.1.1 released](https://github.com/kilianvivien/calqo/releases/tag/v1.1.1)**
> Next priority is editing motion across layers. Claude in the macOS Agent tab
> is a separate feasibility study. Neither has a release date.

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

## Next up · Animate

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
