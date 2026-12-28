# Calqo roadmap

> **2026-12-25 · [1.3.1](https://github.com/kilianvivien/calqo/releases/tag/v1.3.1) is the current release.**
> 1.3.0 shipped before the manual checks
> in its [release checklist](release-1.3.0.md), which are still open. Some manual checks
> from 1.2.0 are [still open](#checks-still-open).

## Roadmap to 1.5.0

> **1.3.1 · Calmer.** Released on 2026-12-25. One AI
> window for creating and editing, one set of inspector controls with rare options in closed
> groups, PDF next to the other export formats, plain wording in English and French, short
> transitions, and Mac menus with Align and Arrange submenus. Text wraps live while its box
> is resized from a side and scales with it from a corner. Generating an image is part of the
> Image tool. The button that dragged an artboard out as a PNG is gone. Still to check on a Mac: the
> menus, the dimmed bars of an inactive window, and the glass behind the new controls.
>
> Proposed 2026-12-21. 1.3.1 has shipped. 1.4.0 was [started](plan-1.4.0.md) on 2026-12-27,
> with more Mac work in every milestone. Nothing in 1.5.0 has started.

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
  [adoption rule](plan-1.3.0.md#3-move-work-that-wins).
- **Konva is tuned first.** A GPU renderer is prototyped in 1.4.0 and adopted
  only if it passes the gate below. No feature may depend on it before then,
  except the ones marked *needs GPU*.

### Performance budgets

Proposed targets, measured with the
[1.3.0 baselines](plan-1.3.0.md#1-fixtures-and-measurements)
on the 24 GB Apple Silicon reference Mac. Revise them once, with the measured
values and a reason, before work starts on each release.

| What the user feels | 1.3.0 | 1.4.0 | 1.5.0 |
| --- | --- | --- | --- |
| Launch to usable window, warm | ≤ 1.5 s | ≤ 1.2 s | ≤ 1 s |
| Input to paint, 150-layer poster (p95) | ≤ 50 ms | ≤ 25 ms | ≤ 25 ms |
| Pan and zoom frame, same poster (p95) | ≤ 20 ms | ≤ 8.3 ms with the GPU renderer, ≤ 16.7 ms without | no regression |
| Undo or redo, same poster (p95) | ≤ 50 ms | ≤ 25 ms | no regression |
| Playback of the ten-second fixture | baseline recorded | 60 fps, under 1% dropped frames | no regression |
| Visible response after starting an AI action | baseline recorded | ≤ 100 ms | ≤ 100 ms, and the canvas stays usable |

1.4.0 and 1.5.0 list **Core** work, which must ship, **Next** work, which
ships only if it passes its own test, and **Research**, which ends in a written
decision.

## 1.3.0 · Fast, native and open

The [1.3.0 plan](plan-1.3.0.md) details each phase with its steps and acceptance test.

| Phase | Result |
| --- | --- |
| [1 · Measure and clean up](plan-1.3.0.md#phase-1--measure-and-clean-up) | Baselines and the dead-code sweep |
| [2 · Instant editing](plan-1.3.0.md#phase-2--instant-editing) | Immediate dragging, typing, undo and launch |
| [3 · At home on the Mac](plan-1.3.0.md#phase-3--at-home-on-the-mac) | Finder, menus, system materials and on-device cutouts |
| [4 · Heavy work and the Rust core](plan-1.3.0.md#phase-4--heavy-work-and-the-rust-core) | Large files and exports that never block the editor |
| [5 · Open, place and send back](plan-1.3.0.md#phase-5--open-place-and-send-back) | Safe import and export, with editable SVG and PDF |
| [6 · Themes and templates](plan-1.3.0.md#phase-6--themes-and-templates) | 16 design themes, 8 animation themes, a larger library |
| [7 · Photoshop](plan-1.3.0.md#phase-7--photoshop) | Layered PSD in and out |
| [8 · Figma](plan-1.3.0.md#phase-8--figma) | Round trips through a plugin |
| [9 · Campaigns and shortcuts](plan-1.3.0.md#phase-9--campaigns-and-shortcuts) | Bulk creation, command palette and QR codes |
| [10 · Illustrator, Sketch and research](plan-1.3.0.md#phase-10--illustrator-sketch-and-research) | More formats, each proven first |
| [11 · Release](plan-1.3.0.md#phase-11--release) | Checks, documentation and publication |

## 1.4.0 · Motion with depth

**Goal** — Give a still post convincing motion in one click, then let people
refine it without learning animation software.

> **Started 2026-12-27.** The [1.4.0 plan](plan-1.4.0.md) has the build order and what is done.
> Items marked *Mac* were added that day to strengthen the Mac app. They work in the
> ad-hoc signed app, or say what has to be checked first.

**First usable milestone** — Pick an animation theme on a finished post,
flip one card in 3D, change the pace, and export an MP4 that matches the
preview.

### 1. GPU renderer gate · Core

- [ ] Define a renderer interface covering drawing, hit testing, text, blends,
      masks, effects and frame capture. Put today's Konva renderer behind it
      without visible changes. Done for exports. The editing canvas stays on
      Konva, so it does not need one yet.
- [x] Prototype a WebGPU renderer behind a hidden switch. Draw layers as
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
      [Decided](spikes/gpu-renderer.md) on 2026-12-27: Konva stays, because
      WebGPU needs 2.6× to 5.6× the drawing memory. Whether it draws photo
      adjustments and 3D waits for speed measurements on a Mac.
- [ ] *Mac* — Find out whether the app's web view can draw at 120 Hz on a ProMotion
      display. The 8.3 ms pan budget only matters if it can. Do less work in Low
      Power Mode and when the Mac runs hot, and never lower export quality for it.
      Previews now slow to 30 frames per second. **Check on a Mac.**
- [x] Keep Konva as the automatic fallback where WebGPU is missing. Never lose
      a design or an export because of the graphics hardware.

### 2. A timeline that can do more · Core

- [x] Show a track per property when a layer is expanded. The project format
      already stores tracks separately; today a pose diamond moves position,
      scale, rotation and opacity together. Keep that as the simple view.
- [x] Add custom curves and springs. This needs the schema version, migration
      and MCP changes listed in the [1.2.0 notes](Old/plan-1.2.0.md#2-refine-motion-on-the-canvas).
      Projects are now schema v4, which 1.3 cannot open.
- [x] Animate color, gradients, corner radius, stroke drawing, masks, blur,
      photo adjustments and letter spacing. Add shape morphing between paths
      with a compatible structure, and explain when two shapes cannot morph.
- [x] Animate a group as a whole while its children keep their own motion.
      Animate the parts of a component once and reuse the motion in every
      instance.
- [x] Remove the current limit where styled text reveals as one block. Split
      by line, word or letter and keep emphasis, kerning and curved text.
- [ ] *Mac* — Put **Animate** and **Play or Pause Animation** in the View menu, with a
      check mark for the mode. Written. **Check on a Mac.**
- [ ] *Mac* — Pinch the timeline to zoom it, scroll it with two fingers, and feel clips
      snap to the playhead and to each other. Written. **Check on a Mac.**

### 3. Animation themes · Core

An animation theme gives a whole design one coordinated way of moving. It
sets entrances, emphasis, exits, stagger, easing and board transitions by
**role** (headline, supporting text, photo, logo, button, background), so it
works on any design. 1.3.0 ships eight themes built on today's presets.

- [x] Expand to 16 themes. Each must read as a distinct personality:

  | Theme | Character | Ships in |
  | --- | --- | --- |
  | Calm | Soft fades, slow drift | 1.3.0 |
  | Snap | Quick slides, firm stops | 1.3.0 |
  | Bounce | Playful pops with overshoot | 1.3.0 |
  | Editorial | Line-by-line wipes, long holds | 1.3.0 |
  | Cinematic | Long pulls into focus | 1.3.0 |
  | Cascade | Everything drops into place | 1.3.0 |
  | Float | Long soft rises, a hovering button | 1.3.0 |
  | Crossing | Arrivals from both sides | 1.3.0 |
  | Neon | Flicker, glow and pulse | 1.4.0 |
  | Paper | Cutouts that drop, tilt and settle | 1.4.0 |
  | Kinetic | Large type that drives the layout | 1.4.0 |
  | Retro | Stepped frames and hard cuts | 1.4.0 |
  | Launch | Product reveal with a light sweep | 1.4.0 |
  | Parallax | Layers at different depths *(3D)* | 1.4.0 |
  | Card deck | Boards that flip and stack *(3D)* | 1.4.0 |
  | Showcase | Slow orbit around tilted cards *(3D)* | 1.4.0 |

- [x] Preview themes on the user's own design, with **Pace** and **Intensity**
      controls. Detect roles automatically and let the user correct them.
      Lock layers that should not move.
- [x] Keep every result editable in the timeline. Switching themes replaces
      only the motion the theme created and asks before touching manual edits.
- [x] Let users save a theme from an animated design and attach one to a brand.
- [x] Adapt timing to text length, language and format so that copy stays
      readable. Reuse the reading-time and loop checks from
      [1.2.0](Old/plan-1.2.0.md#phase-5--design-quality-and-preflight).
- [x] *Mac* — Stop theme previews that play by themselves as soon as Reduce Motion is
      turned on, without a restart. Playing one on purpose still works.

### 4. Light 3D · Core for the first group

Flat layers placed and moved in space. This is not a 3D modeling tool, and
layers do not cut through each other.

- [x] **Shared model** — Add tilt X, tilt Y, depth, pivot, perspective and
      back-face visibility as optional layer properties that can be animated.
      Add one camera per board. Provide an on-canvas tilt handle and a reset.
- [x] **First group** — Card flip with a different back, perspective tilt and
      swing, layered depth with camera push or pan, folding panels, and flip,
      cube and stack transitions between boards.
- [ ] **Photo depth** — Separate the subject from its background, fill the gap
      behind it and move the two planes. Limit the movement to what the fill
      can hide.
- [ ] **3D type** — Letters that turn or fold in one after another, and a
      layered extrusion with an adjustable angle and color. The letters are done, the
      extrusion is open.
- [ ] **Next** *(needs GPU)* — Page curl, cloth-like waves, a light that moves
      across tilted cards, depth of field, and a tilted phone or poster mockup
      that shows another board.
- [x] **Rendering check first** — Konva has no perspective transform. Compare a
      textured mesh with a WebGPU plane on a card flip and a tilted photo
      before building the interface. If neither is sharp and fast enough on
      machines without WebGPU, show those effects as unavailable there.
- [x] *Mac* — Turn the camera or a tilted card with the trackpad, building on two-finger
      rotation (milestone 7), with a haptic tick when it lies flat.
- [x] **Export rules** — MP4 and GIF use the same renderer as the preview.
      Animated HTML uses CSS 3D where it matches, or a labeled image fallback.
      PNG captures the chosen frame. SVG and PDF rasterize tilted layers, and
      preflight says so. Reduced motion shows the resting pose.

**Exit test** — Flip a price card, tilt a photo stack and push the camera
through three depths. Compare preview, MP4, GIF and HTML at the start, at 45°,
edge-on, at 135° and across the loop. Check sharp text, correct front and back
order, clicking on a tilted layer, and reopening in EN and FR.

### 5. Scenes, loops and data · Core

- [x] **Match move** — When two boards share a layer, component or linked
      variant, move it from one layout to the next instead of cutting.
- [x] **Perfect loop** — Adjust the last pose or crossfade so that a clip
      repeats without a jump. Show the change before applying it.
- [x] Copy motion to other formats and languages when resizing. Scale travel
      with the format and time with the reading length.
- [x] Add simple charts, progress bars, counters and countdowns as editable
      layers. They read from a small table, follow the theme and grow or count
      up when animated. Format numbers for each content language.
- [x] *Mac* — Paste a range from Numbers or Excel as a chart, or drop a CSV file from
      Finder on the board.

### 6. Motion exports · Next

- [x] Improve GIF color with better palettes and dithering, and show the real
      file size before saving. Add animated WebP and APNG if the encoders pass
      size, license and offline checks.
- [ ] Export video with transparency from the Mac app, after checking that the
      result opens in at least two other video apps. Written. **Check on a Mac.**
- [x] Render several boards, languages and formats in one resumable queue.
- [ ] *Mac* — Keep exporting at full speed behind other windows, and keep an idle Mac
      awake until the export ends. Written. **Check on a Mac.**
- [ ] *Mac* — Encode transparent video with the system encoder, as HEVC with alpha or
      ProRes 4444, and show finished files in Finder. Written. **Check on a Mac.**
- [ ] *Mac* — Notify when a long export ends in the background. Moved up from 1.5.0,
      because the queue needs it. Written, with a bouncing Dock icon as the fallback.
      **Check on a Mac** that notifications work in the ad-hoc signed app.
- [x] Bring presets, animation themes, playback and MP4 export to the phone
      layout. Keep the full timeline on desktop.
- [x] **Research** — Lottie export for the subset that survives accurately.
      [Not in 1.4.0](spikes/lottie.md).

### 7. Mac · Core

- [ ] Open projects in separate windows and restore them after a restart.
      Give each project one owner window, so two windows never save over each
      other. Add a clean playback window for a second display. Written, and tested in the
      browser. **Check on a Mac.**
- [ ] Pick colors from anywhere on screen with the system color picker. Written.
      **Check on a Mac**, including a second display and a wide-gamut color.
- [ ] Insert a photo from an iPhone through the system menu. Written. **Check on a Mac.**
- [ ] Add haptic ticks when layers snap, and rotate with two fingers, where the
      trackpad supports it. Both follow the system settings. Written, and rotation
      also works in Safari. **Check on a Mac:** direction, thresholds and feel.
- [ ] Add New, Open Recent and running exports to the Dock icon's menu. Written.
      **Check on a Mac.**
- [ ] Go through the app with VoiceOver and with the keyboard alone, starting with the
      timeline, the curve editor and the 3D controls. These three and the tabs are
      done for the keyboard. The rest of the app, and VoiceOver itself, are open.
- [x] Add named versions with previews, side-by-side comparison and restore.
      Restoring creates a new version and never discards the current one.

**Release test** — Animate a finished five-layer post with a theme in under
60 seconds, starting from the canvas. Adjust one curve, add a card flip and
turn it into three formats and two languages. Export MP4, GIF and HTML, quit
during an export, reopen and resume. Run it on a Mac with WebGPU and one
without. On the Mac,
switch to another app during the export and check that it keeps its speed.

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
- [ ] Notify when a long AI task finishes in the background. Exports do so from 1.4.0.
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

## Shipped in 1.2.0

All five phases shipped, followed by the 1.2.1 fixes for the canvas menu and false
review warnings. The [archived plan](Old/plan-1.2.0.md) has the implementation notes.

| Phase | What it added | Known limits |
| --- | --- | --- |
| 1 · Animate | Expanded timeline, stagger, motion paths, motion copy and reusable presets | Six fixed easing curves. No Animate interface on phones |
| 2 · Drawing | 18 brushes, stabilization, better path editing, editable corners and stars, precise selection | — |
| 3 · Typography | Styled text ranges, kerning, balanced wrapping, auto layout, linked text styles | Styled text reveals as one block |
| 4 · Components | Brand variables, components with overrides, a cross-project library | Instance parts cannot be moved. Nested instances become plain content |
| 5 · Review | Platform guides, local checks, format comparison, optional AI critique | Text over photos is not checked for contrast. Platform zones are approximate |

### Checks still open

- [ ] **Safari and the packaged Mac app** — Repeat the acceptance flows of all five
      phases. Compare line breaks and emphasis between preview, PNG and editable HTML.
- [ ] **Animation** — Refine and copy a headline's motion end to end in a browser.
      Compare playback with decoded MP4, GIF and HTML frames, including the loop, and
      record drift and export time.
- [ ] **Drawing** — Repeat the badge workflow at 25%, 100% and 400%, then with a stylus
      and touch. Reopen and compare the editor, SVG and PNG.
- [ ] **Library** — Open an exported `.calqo` with components on a second machine.
- [ ] **AI critique** — Run it against a real provider.
- [ ] **Agent chat** — In the packaged [Mistral Vibe preview](calqo-in-app-agent-chat-plan.md#13-implementation-and-verification-2026-12-19),
      test sign-in, approval and denial, SVG insertion, generated images (including
      Antigravity paths), cancellation and session reload.
- [ ] **Install and update** — Run Chrome smoke tests, then verify a quarantined Mac
      install and an in-app update. Export an existing animated project afterwards.
- [ ] **Remaining 1.0 checks** — Record Safari, physical-device, live-provider and
      cross-machine results against [1.0 Batch 11](Old/roadmap-1.0.md).

## Deferred · Claude Code on macOS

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
for milestones A–F and release notes, the
[1.2.0 phases](Old/plan-1.2.0.md), and [refinement verification](Old/refinement-verification.md)
for earlier test evidence.
