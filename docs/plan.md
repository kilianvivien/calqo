# Calqo roadmap

> **2026-12-21 · [1.2.1](https://github.com/kilianvivien/calqo/releases/tag/v1.2.1) maintenance release.**
> All six automated scenarios across phases 1–5 passed in Chrome and WebKit
> (12 runs). Manual acceptance checks remain open. Phase 6 is planned.
> Claude Code is deferred beyond 1.2.0.
> Next up is [1.3.0](plan-1.3.0.md): speed, Mac integration, themes, design
> file exchange and campaigns. The [roadmap to 1.5.0](#roadmap-to-150) covers
> motion with light 3D (1.4.0) and the AI studio (1.5.0).

## Roadmap to 1.5.0

> Proposed 2026-12-21. Nothing in 1.3.0, 1.4.0 or 1.5.0 has shipped.

**Where we are going** — Calqo becomes the fastest way to make a social
graphic on a Mac, still or animated. You start from a sentence, a photo, a
Photoshop file or a template. Every step stays editable, works offline unless
you choose an online AI provider, and responds as fast as you can move.

| Release | Theme | The moment it has to deliver |
| --- | --- | --- |
| [1.3.0](#130--fast-native-and-open) | Fast, native and open | Double-click a design in Finder, fix the headline, restyle it with a theme and send a layered file back. |
| [1.4.0](#140--motion-with-depth) | Motion with depth | Turn a finished post into a polished loop in under a minute, with 3D depth if you want it. |
| [1.5.0](#150--the-smart-studio) | The smart studio | Describe a campaign and get editable, on-brand posts in every size and language, still and animated. |

### What every release must respect

1. **Speed is a feature.** Each release has measured budgets (below). A
   feature that breaks one is fixed, narrowed or held back.
2. **It just works.** No setup before first use. Each feature needs a sensible
   default, one undo, a cancel, and an error message that says what to do next.
3. **It belongs on the Mac.** Use the system's menus, shortcuts, sheets,
   file handling, materials and accessibility settings. If macOS already has
   a way to do something, use that.
4. **AI makes layers, not pictures.** AI results are valid Calqo content that
   you can edit, compare and undo. Show what leaves the device before sending.
5. **One result everywhere.** The canvas, PNG, MP4, GIF and HTML agree, or
   preflight says what will differ.
6. **Stay focused.** Do the common job in one step and keep the depth one
   level down. New controls must replace or simplify something where possible.

### Decisions for this roadmap (2026-12-21)

- **1.3.0 keeps its design file exchange scope** and gains speed, Mac and
  theme work. It is a large release, so it is built in order and unfinished
  format directions wait rather than delay the rest.
- **Motion means graphics.** Text, shapes, photos, themes and light 3D.
  Imported video, soundtracks and multi-track editing are out of scope.
- **The Mac app stays ad-hoc signed and is not notarized.** The plan only
  relies on what runs inside the main app. Quick Look, Share and other app
  extensions are not promised. Shortcuts support is limited to links.
- **One product, two builds.** The web and Mac apps share the editor and nearly
  every feature. Mac-only additions need a sensible web equivalent, or are
  listed as Mac-only.
- **Rust where it is measurably faster.** A shared core runs natively on the
  Mac and as WebAssembly on the web. See the
  [adoption rule](plan-1.3.0.md#shared-rust-core-where-it-wins).
- **Konva is tuned first.** A GPU renderer is prototyped in 1.4.0 and adopted
  only if it passes the gate below. No feature may depend on it before then,
  except the ones marked *needs GPU*.

### Performance budgets

Proposed targets, measured with the
[1.3.0 baselines](plan-1.3.0.md#1-establish-performance-and-fidelity-baselines)
on the 16 GB Apple Silicon reference Mac. Revise them once, with the measured
values and a reason, before work starts on each release.

| What the user feels | 1.3.0 | 1.4.0 | 1.5.0 |
| --- | --- | --- | --- |
| Launch to usable window, warm | ≤ 1.5 s | ≤ 1.2 s | ≤ 1 s |
| Input to paint, 150-layer poster (p95) | ≤ 50 ms | ≤ 25 ms | ≤ 25 ms |
| Pan and zoom frame, same poster (p95) | ≤ 20 ms | ≤ 8.3 ms with the GPU renderer, ≤ 16.7 ms without | no regression |
| Undo or redo, same poster (p95) | ≤ 50 ms | ≤ 25 ms | no regression |
| Playback of the ten-second fixture | baseline recorded | 60 fps, under 1% dropped frames | no regression |
| Visible response after starting an AI action | baseline recorded | ≤ 100 ms | ≤ 100 ms, and the canvas stays usable |

Each release below lists **Core** work, which must ship, **Next** work, which
ships only if it passes its own test, and **Research**, which ends in a written
decision.

## 1.3.0 · Fast, native and open

The [1.3.0 plan](plan-1.3.0.md) has the full scope and tests. It keeps design
file exchange and campaigns, and adds:

- **Instant editing** — undo without copying the project, redraw only what
  changed, clear out dead code, and move proven hot spots to a shared Rust core.
- **At home on the Mac** — open `.calqo` files from Finder, recent files,
  system materials and accent color, drag artwork out to other apps, and
  one-click cutouts with Apple's own subject detection.
- **Themes** — restyle a whole design in one click, a larger and better
  animated template library, and the first four animation themes.
- **Everyday shortcuts** — a command palette, copy and paste style, QR codes
  and crops that keep the subject in frame.

**Build order** — Baselines, dead code, instant editing, Mac integration, the shared
import and export workflow, themes, PSD, SVG and PDF, Figma, campaigns, then
the remaining formats.

## 1.4.0 · Motion with depth

**Goal** — Give a still post convincing motion in one click, then let people
refine it without learning animation software.

**First usable milestone** — Pick an animation theme on a finished post,
flip one card in 3D, change the pace, and export an MP4 that matches the
preview.

### 1. GPU renderer gate · Core

- [ ] Define a renderer interface covering drawing, hit testing, text, blends,
      masks, effects and frame capture. Put today's Konva renderer behind it
      without visible changes.
- [ ] Prototype a WebGPU renderer behind a hidden switch. Draw layers as
      textures and keep Calqo's existing text and path engines as the source
      of shapes, so line breaks and outlines cannot drift. Start with photo
      adjustments and close the open
      [GPU adjustments spike](spikes/gpu-adjustments.md).
- [ ] Test it in the packaged app on macOS 26 and later as well as in Chrome
      and Safari. Check workers, GPU reset, sleep and wake, and two displays.
- [ ] Record a decision. **Adopt** only if it meets the 1.4.0 budgets, matches
      reference images within the documented tolerance, recovers from a lost
      GPU, and uses no more than 1.25× the memory. Otherwise keep it for photo
      adjustments and 3D effects only, and stay on Konva for the rest.
- [ ] Keep Konva as the automatic fallback where WebGPU is missing. Never lose
      a design or an export because of the graphics hardware.

### 2. A timeline that can do more · Core

- [ ] Show a track per property when a layer is expanded. The project format
      already stores tracks separately; today a pose diamond moves position,
      scale, rotation and opacity together. Keep that as the simple view.
- [ ] Add custom curves and springs. This needs the schema version, migration
      and MCP changes listed in [Phase 1](#phase-1--animate).
- [ ] Animate color, gradients, corner radius, stroke drawing, masks, blur,
      photo adjustments and letter spacing. Add shape morphing between paths
      with a compatible structure, and explain when two shapes cannot morph.
- [ ] Animate a group as a whole while its children keep their own motion.
      Animate the parts of a component once and reuse the motion in every
      instance.
- [ ] Remove the current limit where styled text reveals as one block. Split
      by line, word or letter and keep emphasis, kerning and curved text.

### 3. Animation themes · Core

An animation theme gives a whole design one coordinated way of moving. It
sets entrances, emphasis, exits, stagger, easing and board transitions by
**role** (headline, supporting text, photo, logo, button, background), so it
works on any design. 1.3.0 ships four themes built on today's presets.

- [ ] Expand to 12 themes. Each must read as a distinct personality:

  | Theme | Character | Ships in |
  | --- | --- | --- |
  | Calm | Soft fades, slow drift | 1.3.0 |
  | Snap | Quick slides, firm stops | 1.3.0 |
  | Bounce | Playful pops with overshoot | 1.3.0 |
  | Editorial | Line-by-line wipes, long holds | 1.3.0 |
  | Neon | Flicker, glow and pulse | 1.4.0 |
  | Paper | Cutouts that drop, tilt and settle | 1.4.0 |
  | Kinetic | Large type that drives the layout | 1.4.0 |
  | Retro | Stepped frames and hard cuts | 1.4.0 |
  | Launch | Product reveal with a light sweep | 1.4.0 |
  | Parallax | Layers at different depths *(3D)* | 1.4.0 |
  | Card deck | Boards that flip and stack *(3D)* | 1.4.0 |
  | Showcase | Slow orbit around tilted cards *(3D)* | 1.4.0 |

- [ ] Preview themes on the user's own design, with **Pace** and **Intensity**
      controls. Detect roles automatically and let the user correct them.
      Lock layers that should not move.
- [ ] Keep every result editable in the timeline. Switching themes replaces
      only the motion the theme created and asks before touching manual edits.
- [ ] Let users save a theme from an animated design and attach one to a brand.
- [ ] Adapt timing to text length, language and format so that copy stays
      readable. Reuse the reading-time and loop checks from
      [Phase 5](#phase-5--design-quality-and-preflight).

### 4. Light 3D · Core for the first group

Flat layers placed and moved in space. This is not a 3D modeling tool, and
layers do not cut through each other.

- [ ] **Shared model** — Add tilt X, tilt Y, depth, pivot, perspective and
      back-face visibility as optional layer properties that can be animated.
      Add one camera per board. Provide an on-canvas tilt handle and a reset.
- [ ] **First group** — Card flip with a different back, perspective tilt and
      swing, layered depth with camera push or pan, folding panels, and flip,
      cube and stack transitions between boards.
- [ ] **Photo depth** — Separate the subject from its background, fill the gap
      behind it and move the two planes. Limit the movement to what the fill
      can hide.
- [ ] **3D type** — Letters that turn or fold in one after another, and a
      layered extrusion with an adjustable angle and color.
- [ ] **Next** *(needs GPU)* — Page curl, cloth-like waves, a light that moves
      across tilted cards, depth of field, and a tilted phone or poster mockup
      that shows another board.
- [ ] **Rendering check first** — Konva has no perspective transform. Compare a
      textured mesh with a WebGPU plane on a card flip and a tilted photo
      before building the interface. If neither is sharp and fast enough on
      machines without WebGPU, show those effects as unavailable there.
- [ ] **Export rules** — MP4 and GIF use the same renderer as the preview.
      Animated HTML uses CSS 3D where it matches, or a labeled image fallback.
      PNG captures the chosen frame. SVG and PDF rasterize tilted layers, and
      preflight says so. Reduced motion shows the resting pose.

**Exit test** — Flip a price card, tilt a photo stack and push the camera
through three depths. Compare preview, MP4, GIF and HTML at the start, at 45°,
edge-on, at 135° and across the loop. Check sharp text, correct front and back
order, clicking on a tilted layer, and reopening in EN and FR.

### 5. Scenes, loops and data · Core

- [ ] **Match move** — When two boards share a layer, component or linked
      variant, move it from one layout to the next instead of cutting.
- [ ] **Perfect loop** — Adjust the last pose or crossfade so that a clip
      repeats without a jump. Show the change before applying it.
- [ ] Copy motion to other formats and languages when resizing. Scale travel
      with the format and time with the reading length.
- [ ] Add simple charts, progress bars, counters and countdowns as editable
      layers. They read from a small table, follow the theme and grow or count
      up when animated. Format numbers for each content language.

### 6. Motion exports · Next

- [ ] Improve GIF color with better palettes and dithering, and show the real
      file size before saving. Add animated WebP and APNG if the encoders pass
      size, license and offline checks.
- [ ] Export video with transparency from the Mac app, after checking that the
      result opens in at least two other video apps.
- [ ] Render several boards, languages and formats in one resumable queue.
- [ ] Bring presets, animation themes, playback and MP4 export to the phone
      layout. Keep the full timeline on desktop.
- [ ] **Research** — Lottie export for the subset that survives accurately.

### 7. Mac · Core

- [ ] Open projects in separate windows and restore them after a restart.
      Give each project one owner window, so two windows never save over each
      other. Add a clean playback window for a second display.
- [ ] Pick colors from anywhere on screen with the system color picker. Insert
      a photo from an iPhone through the system menu.
- [ ] Add haptic ticks when layers snap, and rotate with two fingers, where the
      trackpad supports it. Both follow the system settings.
- [ ] Add named versions with previews, side-by-side comparison and restore.
      Restoring creates a new version and never discards the current one.

**Release test** — Animate a finished five-layer post with a theme in under
60 seconds, starting from the canvas. Adjust one curve, add a card flip and
turn it into three formats and two languages. Export MP4, GIF and HTML, quit
during an export, reopen and resume. Run it on a Mac with WebGPU and one
without.

## 1.5.0 · The smart studio

**Goal** — Remove the repetitive work between an idea and a finished campaign
while the person keeps control of every layer.

**First usable milestone** — Select a card, type “calmer, and shorter in
French”, see the proposed result on the canvas and keep it or undo it.

### 1. Ask Calqo · Core

- [ ] Extend the 1.3.0 command palette so that <kbd>⌘K</kbd> takes a command or a
      request. It knows the selection, board, language and brand. Replace the
      separate prompt, edit and translate dialogs once it covers their tasks.
- [ ] Show each proposal as a ghosted preview with a short list of changes.
      Accept all, accept some, or refine. An accepted proposal is one undo.
- [ ] Route simple requests to Apple's on-device model when available. Use the
      user's provider or installed agent for the rest. Name the destination,
      show what is shared, and never switch to a paid provider silently.
- [ ] Turn unambiguous requests such as “align these” into ordinary commands
      with no AI call. Keep the canvas usable, stream progress and cancel fast.

### 2. From brief to campaign · Core

- [ ] Start from a sentence, pasted text, a document or photos. Ask at most
      three questions, then propose four clearly different directions as
      editable designs.
- [ ] Turn the chosen direction into a campaign: a post, story, carousel and
      banner, in the chosen languages, with a design theme and an animation
      theme. Build on Magic Resize, components and the campaign tools.
- [ ] Draft the caption, alternative text and hashtags for each platform and
      language. Export them with the images.
- [ ] Keep facts safe. Never invent prices, dates, quotes or claims. Mark
      missing facts as placeholders that preflight will catch.

### 3. Make anything editable · Core

- [ ] **Image to layers** — Turn a flat poster or screenshot into text, shapes,
      cutout subjects and a repaired background. Show confidence per layer and
      keep the original underneath for comparison. Ask users to confirm that
      they have the right to reuse the image.
- [ ] **Style from a reference** — Extract the palette, type feeling, spacing
      and composition into a design theme without copying logos or artwork.
- [ ] **Select by describing** — “All the prices” or “the person on the left”.
      Run on the device wherever the model quality allows.

### 4. A brand that looks after itself · Core

- [ ] Propose a brand from existing projects: colors, type, spacing, logo use,
      tone and motion. Analyze locally and let the user edit each part.
- [ ] **Fix with review** — Offer fixes for preflight issues such as overflow,
      poor contrast, collisions and drift from the brand. Show them as a
      before/after list. Apply only the approved ones.
- [ ] Check contrast for text over photos, which preflight does not do yet.
- [ ] **Fit copy** — Shorten or rephrase to fit the box in each language while
      respecting the glossary. Offer three options with their line breaks.
- [ ] Add Apple's on-device translation as a provider on supported macOS
      versions. Say when a language must be downloaded first.

### 5. Direct motion with words · Next

- [ ] Change animation in plain language: “bring the price in last”, “less
      bouncy”, “make it loop”, “tilt the cards toward me”. The result is normal
      timeline and 3D edits.
- [ ] Suggest an animation theme from the content and brand, with a reason.
      Offer three short previews made by the theme engine without an AI call.
- [ ] Create variations for testing, such as three hooks or two paces, and
      label them in the campaign view.

### 6. Mac · Next

- [ ] **Quick make** — A global shortcut opens a small window. Drop a photo or
      paste text, pick a design and copy or drag out the result. Users choose
      the shortcut, and it is off by default.
- [ ] Accept text and images from other apps through the Services menu. Offer
      documented `calqo://` links for opening templates and starting exports
      from Shortcuts. Ask before a link writes a file or starts an AI request.
- [ ] Notify when a long export or AI task finishes in the background.
- [ ] **Research** — Test Quick Look previews, Shortcuts actions and Spotlight
      on a downloaded, quarantined, ad-hoc signed build. Ship one only if it
      loads reliably on a second Mac. Otherwise list it as blocked by signing.

### 7. Prove the AI is good · Core

- [ ] Build a fixed set of 60 tasks: briefs, edits, translations, motion
      requests and flat images, in English and French. Include refusals,
      missing facts and hostile text inside imported files.
- [ ] Score valid output, instruction following, readable layout, brand match,
      preserved content, time and cost. Compare each model with the version
      that shipped before it, and use human review for visual quality.
- [ ] Set the pass marks from a 1.4.0 baseline before building. No AI feature
      leaves preview if it damages unrelated layers or sends undisclosed data.

**Release test** — From a two-sentence brief and three photos, produce a
product launch in four formats and three languages, still and animated.
Record the time to the first usable direction and to the final export. Then
disconnect from the network and confirm that every design, theme, export and
on-device feature still works.

## Not planned through 1.5.0

- Video or audio layers, multi-track editing, music or voice generation.
- 3D models, scenes with lights and materials, or a general 3D editor.
- Accounts, hosted storage, real-time collaboration and automatic posting.
- App extensions that require notarization or an Apple Developer membership.
- Local image generation models. Image generation keeps using the user's
  own provider.

## 1.2.1

- Compacted the canvas menu and isolated scrolling from canvas gestures.
- Reduced false contrast and overlap warnings for layered lettering and illustrations.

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
> All three slices are implemented with unit and component tests plus
> end-to-end coverage in Chrome and WebKit. Not yet done: the cross-format release check, Safari and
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

> **2026-12-20 · In progress on `release/1.2.0` (app 1.2.0, unreleased).**
> All three slices are implemented with unit tests and smoke tests in Chrome and WebKit
> (`e2e/drawingPrecision.spec.ts`). Not yet done: the 25% / 400% manual pass,
> stylus and touch checks, Safari, and the reopen-and-compare check
> across editor, SVG and PNG. Open items stay unchecked below.

**Goal** — Draw a badge over a photo, refine its outline and select a thin
detail inside a group without moving the artwork underneath. Build on the
[existing pen, node and boolean tools](Old/roadmap-1.0.md#batch-6--bézier-pen-node-editing--boolean-ops-l).

### 1. Drawing and path editing

- [x] Offer 18 brush presets with inspector swatches and a live sample.
      Brushes remember size, flow, dynamics and stabilization for the session.
      They share the current ink color.
      Desktop and phone use the same draft renderer. The optional brush ID
      preserves preset selection on reopen. Older files use appearance-based
      detection and need no data rewrite.
- [x] Expand canvas actions for layers and empty space. Share localized
      commands between the browser title bar and macOS menus, including
      shape tools, visibility, locking, alignment and distribution.

- [x] Add adjustable freehand stabilization with a live preview. Preserve
      deliberate corners, pressure changes and stroke endpoints. Compare
      quick flicks, tight turns and slow curves before and after pen-up.
      *`stabilizeStroke` (`freehandGeometry.ts`) smooths by a corrected
      Gaussian ("twicing"), so slow curves keep their shape. It never smooths
      across endpoints or detected corners, and it keeps one sample per
      input, so pressure stays aligned. The new Brush "Stabilization" slider
      (0–10, default 4) drives both the live preview and the commit, on
      desktop and phone. Unit tests cover a slow curve, a quick flick and a
      tight turn. A hands-on stylus comparison is still open.*
- [x] Preview the next Bézier segment and highlight the anchor that will
      close or resume a path. Make handles easier to grab at low zoom and
      let users select and nudge several anchors together.
      *The pen preview draws the real next curve, and it snaps to the first
      anchor (ringed) when a click would close the path. Open endpoints show
      a resume ring: click a selected endpoint to keep drawing from it (a
      start anchor reverses the contour). Anchors and handles have
      screen-constant hit areas. Shift-click or drag a box to select several
      anchors; arrows and drags move them together, and Escape cancels a
      drag.*

### 2. Shape creation and refinement

- [x] Show dimensions while dragging. Make aspect locking, drawing from the
      center and snapping consistent across shapes, with visible hints.
      *All drag tools share one resolver, `resolveDraft` (`shapeDraft.ts`):
      ⇧ locks the natural ratio (1:1, a regular star or polygon) or 45° steps
      for lines and arrows, ⌥ draws from the centre, snapping applies to the
      moving corner, and ⌘ suspends it. Modifier changes apply mid-drag,
      Escape cancels, and a label by the cursor shows W × H (or length and
      angle) with the active hints.*
- [x] Add on-canvas controls for individual corner radii, polygon sides and
      star depth. Keep values in sync with the inspector and editable after
      resizing. Preview boolean results before applying them.
      *Schema: optional `cornerRadii` and a parametric `polygon` spec
      (`kind`, `sides`, `innerRatio`) that stays valid through resizes. These
      are additive optional fields, so there is no migration; existing
      projects parse unchanged. The canvas, PNG, SVG, HTML, PDF and boolean
      outlines all draw these shapes the same way. `ShapeHandlesOverlay`
      edits corners (⌥ for a single corner), star depth and sides. Each drag
      is one undo step and Escape cancels. The inspector has "Independent
      corners", Sides/Points and Star depth fields. Hovering or focusing
      Union/Subtract/Intersect/Exclude previews the result on the canvas.*

### 3. Precise selection

- [x] Highlight the click target before selection. Use a screen-space hit
      tolerance for thin strokes and small handles. Let users cycle through
      overlapping layers and select a group member directly.
      *Hovering outlines the layer a click would pick, using its rotated
      footprint. Thin strokes get a hit width of at least 14 screen px.
      ⌥-click cycles down through overlapping layers, and ⌘/Ctrl-click
      selects a group member, which can then be moved on its own.*
- [x] Support marquee selection by containment or intersection, with clear
      add/remove feedback. Skip locked and hidden layers. Distinguish a
      selection drag from a move and let Escape cancel either gesture.
      *With the select tool, dragging from empty canvas is a selection drag;
      only dragging a layer moves it. ⇧ adds, ⌥ removes (red), and ⌘/Ctrl
      selects only layers fully inside. Would-be picks are outlined, and a
      label shows the action and count. Escape cancels a marquee or a move
      (Design mode) and leaves the project unchanged. The marquee keeps
      tracking over HTML overlays, and a click followed by a quick drag no
      longer counts as a zooming double click.*

**Acceptance** — Repeat the badge workflow at 25%, 100% and 400% zoom with
a mouse or trackpad. Check touch targets and pressure on a stylus device.
Verify that each completed edit takes one undo, cancelled gestures leave
the project unchanged, and the background stays put. Reopen the project
and compare stroke widths, corners and cutouts in the editor, SVG and PNG.

## Phase 3 · Typography and layout

> **2026-12-21 · In progress on `release/1.2.0` (app 1.2.0, unreleased).**
> All four items are implemented with unit tests and Chrome and WebKit runs of
> the acceptance flow (`e2e/typographyLayout.spec.ts`). Not yet done: a
> side-by-side visual check of preview, PNG and editable HTML, Safari,
> the packaged Mac app and phone. Open items stay unchecked below.

**Goal** — Keep a headline, supporting copy and call to action balanced when
the language or format changes.

- [x] Extend letter spacing with per-pair kerning, range-level tracking and
      paragraph spacing. Support mixed styles within a text layer and
      preserve emphasis when editing each locale.
      *Schema: optional `paragraphSpacing`, `kerningPairs` (thousandths of an
      em), `textWrap` and `opticalAlign` on the text style, and per-locale
      `runs` (weight, italic, underline, colour, font, tracking) on text
      layers. All fields are additive and optional, so there is no
      migration; older Calqo versions drop them. A layer switches to the
      typographic engine (`richText.ts`) only when it uses one of these
      features, so existing text renders as before. Canvas, PNG, SVG, PDF
      and editable HTML share that layout. ⌘B/I/U and a toolbar style the
      selection on the canvas and in the inspector. Typing remaps ranges,
      and a new locale picks up whole-text or matching emphasis.*
- [x] Add balanced headline wrapping, optical alignment, column and baseline
      guides, and optional suggestions for uneven spacing.
      *Balanced wrapping keeps the line count and narrows the widest line.
      Optical alignment hangs quotes and punctuation into the margin. Each
      artboard has an optional `layoutGrid` (columns, gutter, margin,
      baseline). Guides are editor-only, layers snap to columns, and text can
      snap to the baseline. The artboard inspector suggests fixes for widows
      and uneven gaps between three or more aligned layers.*
- [x] Introduce horizontal and vertical auto-layout groups with padding,
      gaps, alignment and sizing that follows content or fills available
      space. Respect these constraints during Magic Resize.
      *Groups get an optional `layout` and children an optional `layoutItem`
      (hug, fixed or fill, or absolute). "Auto layout" groups a selection in
      one undo step. Layout is resolved after every edit for the active
      locale, and per locale when exporting, so each language gets its own
      spacing. Dragging a child reorders it. Magic Resize scales padding,
      gaps and type, then lays the groups out again.*
- [x] Let users link text to a saved typography style, preview an update
      across the project and detach individual layers.
      *Project-level `typographyStyles`. The inspector links, resets,
      detaches, renames and deletes styles. "Update style" previews the
      change on the canvas and lists affected layers before applying. Local
      font-size changes scale with the style. MCP and agent prompts can
      edit `runs`, `layout` and `layoutItem`.*

**Acceptance** — Switch a square announcement to a longer French headline
and resize it to a story. The button follows the copy without overlap.
Verify line breaks and inline emphasis in preview, PNG and editable HTML.

- [x] Automated: the French switch, story resize and button placement run
      in unit tests and in Chrome and WebKit E2E. Emphasis survives the locale switch
      and appears in the SVG and HTML output.
- [ ] Manual: compare line breaks and emphasis in the preview, PNG and
      editable HTML side by side, including Safari and the packaged
      Mac app.
- Known limit: text reveal animations on typographic text play as one
  unit, not by word or letter.

## Phase 4 · Components and reusable design systems

> **2026-12-21 · In progress on `release/1.2.0` (app 1.2.0, unreleased).**
> All three items are implemented with unit tests and Chrome and WebKit runs of
> the acceptance flow (`e2e/componentsLibrary.spec.ts`). Not yet done: a
> real two-machine check, Safari and the packaged Mac app. Open items
> stay unchecked below.

**Goal** — Turn a recurring design into a template whose branding can be
updated without overwriting local content.

- [x] Extend Brand Lite with named color, typography and spacing variables.
      Preview affected layers before applying a change and support one undo.
      *Projects get optional `variables` (named colours and spacing).
      Typography variables are the Phase 3 typography styles. Layers link a
      fill, stroke, text colour, gap or padding through `variables`, and an
      artboard background through `backgroundVariable`. Like linked text
      styles, a layer keeps the resolved value, so renderers are unchanged.
      Setting a linked value by hand drops the link. Changing a variable
      previews it on the canvas, then rewrites every linked layer, component
      parts included, in one undo step. A scaled spacing moves by the same
      ratio. Brand profiles store the same variables. Applying a brand matches
      them by name, previews the change and applies it in one step. New
      projects created from a brand take them on.*
- [x] Turn a group into a reusable component with linked instances. Expose
      text, image and color overrides, protect fixed elements and let users
      reset overrides or detach an instance.
      *Components live in `project.components`. Instances are groups with a
      `component` link, and their children carry `componentKey`. After every
      edit (`normalizeComponents`), edits to the main update the component.
      Instance edits to text, emphasis, image, colour or visibility become
      overrides, and other edits are undone. Instances rebuild with their own
      scale, so resizes and Magic Resize keep working. Copies never duplicate
      the main. The inspector shows overrides, resets them per part or all at
      once, protects parts ("Protect in instances"), detaches, switches the
      main and deletes the component. Auto layout inside components reflows
      per locale. Schema fields are additive, so there is no migration.*
- [x] Save components, assets and templates in a local cross-project library.
      Make library updates opt-in per project. Embed the resources needed to
      open a portable project independently of the original library.
      *A new Dexie table (v4, `LibraryAdapter`) stores components and images
      with their assets inlined. Templates reuse the starter library. The new
      Library tab saves and publishes versions, and inserts components,
      images and templates. Inserting copies the component and its assets into
      the project with fresh ids, linked by `source {libraryId, version}`.
      Projects list newer versions and update only when accepted, keeping
      overrides by part. Component assets count as used, so `.calqo` export,
      import remapping and cleanup keep them. App backups include the
      library.*

**Acceptance** — Reuse a branded footer in two projects. Accept a logo update
in one and keep the other unchanged. Verify localized calls to action survive
the update and the exported project opens on a second machine.

- [x] Automated: the footer flow runs in unit tests and in Chrome and WebKit E2E.
      One project takes the version 2 logo and keeps its French call to
      action, and the other stays on version 1. The exported project imports
      again with the library deleted and its own copy of the new logo.
- [ ] Manual: open the exported `.calqo` on a second machine, and repeat
      the flow in Safari and the packaged Mac app.
- Known limits: instance parts cannot be moved or restyled beyond the
  overrides above, and nested instances become plain content inside a new
  component. Pasting an instance into a project without its component
  detaches it.

## Phase 5 · Design quality and preflight

> **2026-12-21 · In progress on `release/1.2.0` (app 1.2.0, unreleased).**
> All four items are implemented with unit tests and Chrome and WebKit runs of
> the acceptance flow (`e2e/preflightReview.spec.ts`). Not yet done:
> Safari, the packaged Mac app and a live AI critique run against a
> real provider. Open items stay unchecked below.

**Goal** — Find issues across formats and languages before exporting.

- [x] Preview platform crops, interface overlays and safe areas. Let users
      toggle guides without including them in the artwork.
      *`src/editor/preflight/platforms.ts` defines schematic profiles: the
      Instagram profile grid crop, Story and TikTok interface zones, the
      YouTube duration badge, and link-preview, wide-feed and Pinterest
      crops. Each artboard picks a profile from its preset, or the author
      picks one. `PlatformOverlay` draws the crop, zones and safe area on the
      editor stage only, like the layout grid. The settings live in
      `uiStore`, not in the project, and an E2E test checks that a PNG export
      is byte-identical with guides on and off.*
- [x] Extend resize fit checks to flag text overflow, possible collisions,
      low contrast, insufficient image resolution, missing translations and
      deviations from linked brand styles. Jump to the affected layer and
      allow intentional overlaps to be dismissed.
      *`runPreflight` is a pure local engine. For every artboard and content
      locale, on the auto-layout result, it checks text overflow, missing
      translations, missing files, upscaling past 1.25× (using asset size,
      crop and fit), ink-box collisions (ignoring backdrops that contain the
      text), WCAG contrast against solid shapes and the background,
      typography-style drift, platform zones and crops, and off-canvas
      layers. Issues have stable ids. Errors (overflow, missing translation,
      missing file) cannot be dismissed. Other issues can, and the dismissal
      is saved in `project.preflight.dismissed` as one undo step. The Review
      panel, opened from the status bar or Magic Resize, groups issues by
      artboard. **Show layer** switches artboard and locale and selects
      the layer. Magic Resize's review grid counts the checks for each new
      size.*
- [x] Check animated text reading time and loop boundaries. Compare quality
      and estimated file size across export settings.
      *Reading time is about 3.3 words per second plus 0.5 s (CJK
      characters at 2.5 per second), sampled from the compiled clip every
      50 ms against opacity and wipe. The scene is also checked as a whole.
      A loop jump is flagged when opacity, reveal or offset differ between
      the first and last frames. The Formats tab encodes PNG 1×/2×, JPEG
      92/75 and WebP 90/70 for real, with a 1:1 preview. It estimates MP4
      (H.264/HEVC) from the encoder's bitrate policy and GIF from its caps.*
- [x] Keep core checks local. Offer optional AI critique with a preview of
      what will be shared and let users approve suggestions individually.
      *Every check above runs offline. `aiCritique.ts` builds the full
      request first: artboard size, layers (ids, boxes, text, fonts, colours)
      and local findings, with no asset bytes, file names, other artboards,
      settings or keys. An optional preview image (768 px PNG) can be added.
      The panel shows exactly that before sending. Replies are validated:
      layer ids must exist, numbers are clamped and colours must be hex.
      Each suggestion is applied or dismissed on its own, and an applied
      one is a single undo step.*

**Acceptance** — Seed a clipped French headline, a missing translation and
a low-resolution photo across three formats. Find each from one review
screen offline, fix the source, rerun checks and verify the warnings clear.

- [x] Automated: unit tests and Chrome and WebKit E2E seed all three issues on
      Instagram square, Story and LinkedIn post. With the browser offline,
      the Review panel lists each issue for all three formats and jumps to
      the French headline. After the sources are fixed, **Run again**
      clears them.
- [ ] Manual: repeat in Safari and the packaged Mac app, and run an
      AI critique against a real provider.
- Known limits: platform zones are approximate and need updating when apps
  change. Contrast is measured against solid fills and the average of
  gradient stops, not images, so text over photos is not checked.
  Collisions use measured ink boxes and ignore rotation. Motion file sizes
  are estimates.

## Phase 6 · Campaigns and bulk creation

> Scheduled for 1.3.0. See [section 5 of its plan](plan-1.3.0.md#5-turn-imported-work-into-campaigns).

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

## Deferred beyond 1.2.0 · Claude Code on macOS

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
