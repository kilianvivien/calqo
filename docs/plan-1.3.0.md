# Calqo 1.3.0 · Fast, native and open

> **2026-12-24 · [1.3.0](https://github.com/kilianvivien/calqo/releases/tag/v1.3.0) is released.**
> All eleven phases are written. The checks that need a Mac, a phone or another app were not
> done before release and are still open in one [checklist](release-1.3.0.md). Update the
> status line of a phase when a check passes. See the [roadmap](plan.md) for what comes next
> and the checks still open from 1.2.0.

## What success looks like

A designer hands a social team a layered Photoshop poster, a Figma frame or an
Illustrator logo. The team opens it in Calqo, checks what survived, changes a
headline in four languages, resizes the layout and sends editable artwork back.
The original stays intact. A teammate can finish the job offline using only the
saved Calqo project.

Throughout, Calqo should feel like a Mac app. Files open from Finder, edits
land immediately, and one click gives a design a new look or a coordinated way
to move.

## Phases at a glance

| Phase | Result | Size | Depends on | Release |
| --- | --- | --- | --- | --- |
| [1 · Measure and clean up](#phase-1--measure-and-clean-up) | Trusted numbers and a smaller codebase | M | — | Required |
| [2 · Instant editing](#phase-2--instant-editing) | Dragging, typing and undo feel immediate | L | 1 | Required |
| [3 · At home on the Mac](#phase-3--at-home-on-the-mac) | Files, windows and menus behave as expected | L | — | Required |
| [4 · Heavy work and the Rust core](#phase-4--heavy-work-and-the-rust-core) | Large files and exports never block the editor | L | 1 | Required, Rust only where it wins |
| [5 · Open, place and send back](#phase-5--open-place-and-send-back) | One safe import and export workflow, with SVG and PDF | XL | 4 | Required |
| [6 · Themes and templates](#phase-6--themes-and-templates) | A new look or motion style in one click | L | 2 | Themes required, larger library next |
| [7 · Photoshop](#phase-7--photoshop) | Layered PSD in and out | XL | 4, 5 | Required |
| [8 · Figma](#phase-8--figma) | Round trips through a plugin | L | 5 | Required |
| [9 · Campaigns and shortcuts](#phase-9--campaigns-and-shortcuts) | One template becomes 120 finished files | L | 2, 6 | Next |
| [10 · Illustrator, Sketch and research](#phase-10--illustrator-sketch-and-research) | More formats, each proven first | L | 5 | Next and research |
| [11 · Release](#phase-11--release) | A signed, tested 1.3.0 | M | All required | Required |

**Order** — Work from top to bottom. Phase 3 can run beside phases 1 and 2, and
phase 6 beside phases 5 and 7. **Required** phases block the release. **Next**
work ships only if it passes its own acceptance test. Otherwise it moves to a
1.3.x release. A delayed file format must not hold back phases 1–6.

**Rules for every phase**

- Keep the web and Mac builds at the same editing features. List any Mac-only
  addition in the README with its web equivalent.
- Apply changes through `projectCommands.ts` as one undo step. Keep native code
  behind `src/lib/adapters/`. Cancelling leaves the project unchanged.
- Extend the agent and MCP tools when a new editable feature lands, or list the
  gap in the [known limitations](mcp-known-limitations.md).
- Finish with the [definition of done](plan.md#definition-of-done).

## Phase 1 · Measure and clean up

> **In progress (2026-12-22).** Size M. Do this before changing the renderer or the undo history.
> The fixtures, runner and cleanup are done. **Still open:** the baseline on the
> 24 GB reference Mac (Chrome and packaged app), Safari and a phone, plus the
> manual file compatibility check. Steps are in [Performance baseline](performance/README.md).

**Goal** — Know what is slow and remove what is unused, so later phases can
prove that they helped.

### 1. Fixtures and measurements

- [x] Commit a seeded fixture generator and permission-cleared reference
      renders: a 1080 × 1350 poster with 150 layers, a 1,000-layer vector board,
      a 100 MB layered photo document, a ten-second animation and a 30-board
      campaign with four locales. Record source dimensions, decoded pixels and
      font versions.
- [x] Measure file selection to first preview, time to first editable frame,
      pointer to paint, frame time during pan and zoom, text input latency,
      undo, launch, peak memory, save duration and export throughput. Separate
      decoding, conversion, validation, persistence and rendering in local
      diagnostics. Never record artwork, file paths or text.
- [ ] Capture 1.2.1 on a fixed 24 GB Apple Silicon Mac, with a pinned Chrome
      build and the packaged app. Record OS, scale, viewport and power mode. Run
      five cold opens and 20 warm interactions per fixture. Report medians for
      opens and p95 across input events and frames. Repeat the small poster on
      a phone and in Safari. Keep benchmarks off shared CI runners.

| Proposed gate | Workload | Target |
| --- | --- | --- |
| First useful preview | Local 100 MB PSD with embedded composite | Median ≤ 2 s, cancellation acknowledged within 250 ms |
| Editing | 150-layer poster at 100% | p95 input to paint ≤ 50 ms, pan frame ≤ 20 ms |
| Large artwork | 1,000 visible vector layers | p95 pan frame ≤ 33 ms and no missing hit targets |
| Undo and redo | 150-layer poster, 80 steps | p95 ≤ 50 ms |
| Launch | Packaged app, warm start | Usable window ≤ 1.5 s |
| Memory recovery | Open, edit and close the photo fixture five times | Retained decoded asset bytes within 10% of the first settled close |
| Batch throughput | Identical 120 PNG outputs, scripted individually on 1.2.1 | At least 25% less elapsed time with equal dimensions and visual quality |

These are targets. Revise an unrealistic one with the baseline and a reason
before implementation. Investigate any repeatable regression over 10% in another
workload.

### 2. Dead code

- [x] Search for unused files, exports, dependencies, Rust functions, Tauri
      commands, translation keys, styles and assets. Compare a tool such as Knip
      with the bundle report. Check dynamic imports, workers and menu command IDs
      by hand, because a scanner can miss them.
- [x] Start with the animation prototype in `src/spike/`, which appears to be
      used only by tests. Then look for unreachable schema branches and older
      render paths. Keep every migration that opens an older file.
- [ ] Remove in small, separate commits. Test both builds after each group and
      record the change in bundle size and launch time.
- [x] Add an unused-code check to `pnpm release:check` (`pnpm unused`, using Knip).

**Acceptance** — A second person can reproduce the baseline from the documented
steps within 10%. After the cleanup, a 1.0, 1.1 and 1.2 project open and export
as before, all checks pass, and the bundle is no larger.

## Phase 2 · Instant editing

> **Built (2026-12-22), awaiting the reference Mac.** Size L. Depends on phase 1.
> Every item below is done, with [before and after numbers](performance/README.md#instant-editing-phase-2).
> **Still open:** the acceptance gates in Chrome and the packaged app on the
> reference Mac, including the launch window, which only the packaged app shows.

**Goal** — Editing a busy poster feels as light as editing an empty one.

**First usable milestone** — Drag a layer on the 150-layer poster and undo 80
steps within the phase 1 gates, with no visual change.

### 1. Undo and saving

- [x] Stop copying the project for history. `historyStore.ts` keeps up to 80 full
      copies made with `structuredClone`. Store references to the immutable state
      and share unchanged boards. Test that later edits cannot alter an old step.
- [x] Coalesce continuous gestures, reuse immutable blobs and avoid reserializing
      unchanged boards on autosave. Simulate a crash during autosave and recover
      the last complete revision. Each board now has its own record, and autosave
      waits for a drag to end. Projects saved by 1.2 move over on their next save,
      after which 1.2 can no longer open the copy in local storage.

### 2. Draw only what changed

- [x] Skip unchanged layers. `LayerRenderer` was not memoized. Compare layer
      data, assets, locale and selection, and add render-count tests for dragging,
      typing and slider changes.
- [x] Lift the dragged layer onto its own surface, because all artwork shares one
      Konva layer and repaints together. Use today's path when a blend mode or
      mask above depends on that layer.
- [x] Cull offscreen layers with bounds expanded for shadows, masks and rotation.
      Only the active board is on the canvas.
- [x] Cache static groups and invalidate only the affected ones. Keep
      snapping, hit testing and pressure accurate at 25%, 100% and 400%.
- [x] Separate active transforms and brush drafts from unrelated inspector updates.

### 3. Launch and feedback

- [x] Show the window with a preview of the last project, then load AI, export and
      dialogs on demand. Never show a blank window or a control that does nothing.
- [x] Respond to every click within 100 ms. Show progress for work over one second
      and allow cancellation. Pause thumbnails and checks while the user drags or
      types. Opening files and exports can be cancelled; adding a photo and
      writing to disk show progress only.

**Acceptance** — On the 150-layer poster, drag, type, move a photo slider and undo
80 steps while a thumbnail and a review run in the background. Meet the phase 1
gates in Chrome and the packaged app. Exports match 1.2.1 pixel for pixel.

## Phase 3 · At home on the Mac

> **In progress (2026-12-22).** Finder, File → Open and project drops now
> share one import path. An isolated ad-hoc build on Apple Silicon (French UI)
> opened `Été #1.calqo` at launch, opened a second file from Finder and
> refocused the first without creating a third tab.
> Open Recent and workspace restoration are implemented. An isolated French
> Mac build restored two tabs, retained 73% zoom, switched tabs through Open
> Recent and saved directly to the linked copy. Tab close, window close and
> Quit now review unsaved files.
>
> **2026-12-23 · Code complete, Mac checks open.** The rest of this phase is
> written. The web parts pass unit and Chromium browser tests. The native
> parts were type-checked against the macOS SDK bindings on Linux, and their
> platform-independent logic is unit tested, but **nothing below has run on a
> Mac yet**. Unticked items name the check that remains.

**Goal** — Someone who has never read a guide can open, edit, share and close a
design the way they do in other Mac apps. Everything must work in the ad-hoc
signed, non-notarized app.

**First usable milestone** — Double-click a `.calqo` file in Finder and get the
right project, in the right tab, whether or not Calqo was running.

### 1. Files and windows

- [x] Register `.calqo` as a document type with its own icon in
      `tauri.conf.json`. Handle Tauri's opened-file event at launch and while
      running. Reuse the path tracking in `desktopFileStore.ts` to switch to a
      file that is already open. macOS generates the document icon from the
      app icon and extension. Check the icon and default handler on a second Mac.
- [x] Add **Open Recent** and restore tabs, zoom and selection after a restart.
      Handle files that moved or sit on a disconnected drive. Keep ten recent
      paths. Restore links only for matching file metadata. If a link fails,
      keep the local project and use Save As on the next save. Both builds
      restore the active board, pan, zoom and valid layer selection per tab.
- [x] Show the unsaved dot in the close button. Before closing, offer the standard
      Save, Don't Save and Cancel choices. The dot covers all tabs in the
      window. Don't Save leaves the external file untouched and retains
      the local copy in Projects. Cancelling a later prompt keeps all tabs
      open. A failed write or a newer edit blocks the close. In the packaged
      French app, verified the red close button, File → Close, Quit, Escape,
      Command-D and Return using disposable files. Check Command-W and the
      macOS traffic-light dot outside screen sharing on the second Mac.
- [ ] Extend `nativeFileDrops.ts`: drop images where the pointer is, and drag a
      board or selection out to Finder, Mail or Messages as a PNG. Paste images,
      SVG and styled text from other apps with predictable results. Written:
      the status bar has a drag button, and paste always tries copied layers,
      SVG, styled text or image, then plain text, in that order. **Check on a Mac:** drops,
      dragging to Finder, Mail and Messages, and pasting from Pages and Figma.

### 2. Look and behavior

- [ ] Use the system glass or sidebar material behind the title bar and side
      panels where macOS supports it. Keep the CSS glass as the fallback and the
      area around the artwork neutral. Check GPU cost and background updates,
      because system glass had update bugs on macOS 26.2. Written with the
      sidebar material. **Check on a Mac:** appearance, GPU cost and updates.
- [ ] Follow the accent color, light and dark mode, Reduce Transparency, Increase
      Contrast and Reduce Motion while the app runs. Settings → Appearance has
      an Automatic theme. Pale accents are darkened to stay readable. The
      browser build follows light and dark, contrast and motion. **Check on a
      Mac:** each setting, changed while Calqo is open.
- [ ] Review every menu item. Enable it only when it works, use standard names and
      shortcuts, and make Edit commands act on text while a text field has focus.
      Support full screen, window tiling and title bar double-click. Undo, Redo,
      Cut and Delete now act on the focused field, Snap and Dark Appearance show
      a check mark, and Cut has its shortcut. **Check on a Mac:** full screen,
      tiling and double-click, which AppKit and Tauri already provide.
- [x] Use icon-only inspector tabs with localized tooltips, accessible names
      and keyboard navigation. At 980 × 680, check the panel for horizontal
      overflow in English and French with text and a long-named shape.
- [ ] Simplify the interface. Show the controls that matter for the selection,
      group the rest under one disclosure and remember its state. Watch five real
      tasks and remove duplicated controls. Resize rules, variables and the
      sticker outline moved under **More options**, and every group remembers
      whether it is open. **Still open:** watching five real tasks.
- [ ] Show export progress in the Dock, share through the system sheet and reveal
      finished files in Finder. **Check on a Mac.**
- [ ] Detect when the app runs from the disk image or a temporary location and
      offer to move it to Applications. Show current **Open Anyway** steps on the
      download page. Written, including asking before replacing an installed
      copy. **Check on a Mac** from the DMG and from a quarantined download.

### 3. On-device photo tools

- [ ] Add Apple's Vision framework to `cutoutEngines.ts` on macOS 14 or later,
      with no download. When a photo has several subjects, let the user click the
      one to keep. Compare edges and speed with U²-Netp, which stays the engine on
      the web and older Macs. The engine and the subject picker are written.
      **Check on a Mac:** masks, and the comparison with U²-Netp.
- [ ] Detect faces and the main subject to set the focal point of new photos. Use
      it in Magic Resize and campaigns. Never move a focal point the user set.
      The web build keeps today's center default. Detection runs once at import
      and is stored with the photo. A layer copies it when created, so a focal
      point the user sets always wins. **Check on a Mac.**

**Acceptance** — On a second Mac, download the DMG, follow the first-launch steps
and double-click a `.calqo` file. Cut out one of two people, drag the PNG into
Mail, quit with unsaved work and reopen. Repeat in English and French with Reduce
Transparency and Increase Contrast on.

## Phase 4 · Heavy work and the Rust core

> **In progress (2026-12-23).** Size L. Written and tested in Chromium on Linux.
> **Still open:** the packaged Mac app, Safari and phones, and the input gate
> during a 120-file export on the reference Mac. No Rust candidate made a whole
> task twice as fast, so none is adopted. See the
> [decisions](performance/core.md).

**Goal** — Decode, retouch and export large artwork without freezing the editor,
with one implementation for both builds.

### 1. Keep the interface free

- [x] Move expensive decoding, path parsing, thumbnails and ZIP work to workers.
      Transfer buffers once, limit concurrent decodes by estimated pixel cost and
      discard stale results when the user switches tabs. Photos above 4 MP,
      including those in thumbnails, combining outlines above 200 points,
      background removal and ZIP checksums run in workers. Thumbnails are still
      drawn by Konva on the main thread, when the user pauses.
- [x] Cache image previews by asset revision and target size. Evict by decoded byte
      cost, release object URLs on close and keep full resolution for export.
      Compare exports before and after eviction. Exports are identical. Photo
      memory kept after closing the 24 MP fixture fell from 92 to 6 MB.
- [ ] Stream large outputs to disk where supported. On browsers with little memory,
      extend `exportBudget.ts` with a bounded queue, numbered batches and
      cancellation between files. Written: the Mac app and, for large batches,
      Chrome and Edge write to the chosen file. Other browsers save numbered
      ZIP files of at most 192 MB, or 48 MB on phones. **Check** on a Mac, in
      Safari and on a phone.

### 2. Set up the shared core

- [x] Follow the layout that already worked in NotaBene. Put the rules in
      `src-tauri/core`, with no Tauri or disk access, and a thin wrapper in
      `src-tauri/core-wasm`. Link the core into the Mac app and compile it to
      WebAssembly for the web view and browser. The core is not linked into the
      Mac app yet, because no native job needs it.
- [x] Commit the generated WebAssembly so that web contributors do not need Rust.
      Add a test that fails when it is older than its source. Pin the toolchain and
      bindings version. Only `src/lib/core/` may import it. Rust is pinned to
      1.97.0. Plain C functions with a version check replace a bindings tool.
- [x] Load it on demand and stay within the 32 MB per-file offline cache limit.
      The module is 49 KB, and release builds leave it out while nothing uses it.

### 3. Move work that wins

- [x] Benchmark the candidates in this order (in Chromium on Linux):

  | Work | Why it may pay | Compare with |
  | --- | --- | --- |
  | PSD and other binary decoding | New code, large files, needs strict limits on hostile input | A TypeScript codec |
  | Heal, clone, color key, mask and whole-image operations | Heavy pixel loops already outside the interface | Today's worker, and the GPU for simple adjustments |
  | GIF palettes, dithering and encoding | Repeated work on every frame | `gifenc` |
  | Boolean paths, stroke outlines and shape morphing | Dense geometry on complex logos | Paper.js and current code |
  | ZIP and PNG output for large batches | Long exports | Current code |

- [ ] Adopt a candidate only if the whole task, including data transfer, is at
      least twice as fast in both Chrome and the packaged app, and results match on
      shared fixtures. Record download size and launch cost. None qualified in
      Chrome. **Confirm in the packaged app** with the **Compare core** button.
- [x] Leave selection, layout and ordinary edits in TypeScript unless a trace says
      otherwise. In NotaBene, text matching ran ten times faster, but passing a
      whole document across cost 9.9 ms against 0.5 ms in TypeScript.
- [ ] On the Mac, use WebAssembly for interactive work in the web view and native
      code where it already owns the file, such as decoding and export. Sending
      large pixel buffers to native code can cost more than it saves.
- [x] Run one fixture set natively, in WebAssembly and against the old TypeScript.
      Fuzz the file parsers. Keep Zod as the authority for project data. Remove the
      old version after one release without a mismatch.

**Acceptance** — Retouch a large photo and export 120 PNGs while editing another
board. Input stays within the phase 1 gate. Publish a short decision for every
candidate, including those that stay in TypeScript.

## Phase 5 · Open, place and send back

> **In progress (2026-12-23).** Size XL. Written and tested in Chromium on Linux,
> including the scenario below. **Still open:** opening exported files in
> Illustrator, Inkscape and Affinity, files saved by those apps, and Safari,
> phones and the packaged Mac app. See [Design files](interchange.md).
> Phases 7, 8 and 10 build on it.

**Goal** — Bring outside artwork in, understand what changed and send editable work
back, without ever risking the original.

**First usable milestone** — Open an SVG logo as editable layers, read its report,
change a color and export it again.

### 1. One workflow

- [x] Add **Open design**, drag and drop, **Place as artwork** and **Export for
      editing**. Open creates a new local project. Place adds a group to the current
      board in one undo step. Saving defaults to a new `.calqo` file and never
      overwrites the source.
- [x] Detect the format from its content. Before decoding full-resolution layers,
      show a thumbnail, page or frame picker, dimensions, color profile, estimated
      memory and missing fonts or links. Offer editable and appearance-first modes.
      On phones, offer a composite preview and say when a desktop is required. On phones,
      **Same appearance** is selected first and files above 24 MB are refused.

### 2. Shared foundations

- [x] Create format adapters under `src/editor/interchange/` with one normalized
      representation for transforms, clipping, paths, groups, text runs, images and
      effects. Map it to the existing schema, validate with `safeImportProject` and
      apply it through `projectCommands.ts`. Add migrations and old-project fixtures
      for any durable change. The saved project format did not change, so no migration
      was needed.
- [x] Stage blobs with fresh IDs, deduplicate identical content within the import
      and remap references. Commit only after validation. Cancel, quota errors and
      partial reads clean up after themselves and keep the project, history and
      selection intact.
- [ ] Extend the limits in `src/lib/schema/budgets.ts` to compressed and expanded
      bytes, pixels, nesting, paths, layers, CPU time and worker memory. Reject
      unsafe archive paths and encrypted files. Never run document scripts, follow
      external URLs or look for files outside the chosen folder. Review codec
      licenses, size and offline support. Done for SVG and PDF, with
      [limits and licenses](interchange.md#limits). Archives and their paths arrive
      with phase 8. PDF pages are parsed in a worker. SVG is read on the main thread.
      The time limit stops between steps, and worker memory is bounded through
      pixels and counts because browsers offer no direct limit.

### 3. A clear report

- [x] Show each layer as **Editable**, **Converted**, **Rasterized** or **Skipped**.
      Link warnings to their layer and explain the fix. Offer a before/after overlay
      and a downloadable report. Ask users to acknowledge omissions.

### 4. SVG and PDF

- [x] Expand SVG into editable groups, fills, strokes, compound paths, gradients,
      clipping and supported text. Keep `viewBox` transforms and winding rules.
      Sanitize on import. Offer this beside today's single-layer import.
- [ ] Read PDF pages, including PDF-compatible Illustrator files. Map points, page
      boxes, rotation and embedded images consistently, with an explicit 72-point to
      pixel scale. When an AI file has no
      [PDF content](https://helpx.adobe.com/illustrator/using/saving-artwork.html),
      explain how to resave it. Written. Tested with PDFs from Chromium,
      ReportLab, Matplotlib and pdf-lib. **Check** with files saved by Illustrator.
- [ ] Export true SVG and vector PDF for Illustrator, Inkscape and Affinity, with
      scoped IDs, embedded assets and a choice of live text or paths where fonts
      allow. Label rasterized effects, unsupported spot colors, overprint and text
      substitutions. Test in each named app before listing it. Written, and read back by Calqo,
      Chromium and Poppler. PDF keeps live text only for the bundled Inter font.
      **Check** in Illustrator, Inkscape and Affinity.

**Acceptance** — Import a document with a missing font, an absent linked photo, a
nested mask and an unsupported effect. Relink the photo, substitute the font and
inspect the fallback. Cancel halfway, retry, undo placement and reopen offline.
Verify that no asset or identifier leaked between projects. Then exchange a
three-artboard identity kit and compare board bounds, path holes, baselines and
editable nodes.

## Phase 6 · Themes and templates

> **In progress (2026-12-24).** Size L. Written and tested in Chromium on Linux,
> including the scenario below. **Still open:** the same scenario in Safari, on a
> phone and in the packaged Mac app, where MP4 uses VideoToolbox, and a review of the
> French copy by a second reader.

**Goal** — Give any design a new look and a coordinated way to move in one click,
and keep every layer editable.

**First usable milestone** — Apply **Editorial** to a finished post, shuffle its
colors, add the **Calm** animation theme and undo both.

### 1. Layer roles

- [x] Add an optional role to layers: headline, supporting text, photo, logo, button
      or background. Detect it from type, size and position, and let users correct
      it. The field is additive, so older projects need no migration. Themes and
      campaigns share it.

### 2. Design themes

- [x] Define a theme as named colors, type styles, spacing, corners, strokes, effects
      and background treatment. Build it on 1.2.0 brand variables and typography
      styles, so results stay linked. Calqo has templates today but no themes.
- [x] Ship 16 with light and dark variants: Minimal, Editorial, Bold, Pastel, Neon,
      Retro print, Brutalist, Luxe, Organic, Tech, Playful, Institutional, Sport,
      Food, Festival and Handmade. Use fonts that work offline and check contrast in
      every variant.
- [x] Preview on the current design, apply to a board or the project in one undo and
      shuffle colors within the theme. Leave photos, logos and locked layers alone. A
      brand always wins over a theme.
- [x] Save, edit and share themes through the library.

### 3. First animation themes

- [x] Ship **Calm**, **Snap**, **Bounce** and **Editorial** with today's presets,
      stagger and transitions. Assign motion by role, preview on the user's design
      and apply in one undo. Ask before replacing hand-made motion.
      [1.4.0](plan.md#3-animation-themes--core) expands the set to 16.
- [x] Add **Cinematic**, **Cascade**, **Float** and **Crossing**, and a **Duration**
      slider that runs any theme at 40 to 250 % of its own timing. Motion made at another
      pace is still replaced as theme motion; an edited layer is still kept.

### Simpler inspector

- [x] Show what a layer needs first: its content, type and colors, or its fit and
      actions. Groups in use open by themselves. The rest starts closed, and layer mask,
      paths, sticker outline, role, export notes and creating components are under **More
      options**. Stroke settings appear once there is a stroke.
- [x] Use icons for fit, alignment, line style, ends and corners, with their names as
      tooltips. Shorten French labels that wrapped, and stop splitting words.
- [x] Edit text on the canvas in place, in its real style, so the small toolbar shows its
      result at once.

### 4. Templates · Next

- [x] Grow the library from 56 to 90, filling gaps in carousels, stories, launches,
      quotes, events, recruitment and seasonal posts. Tag roles in all of them.
- [x] Animate at least 30. Only two are animated today. Show a moving preview on
      hover and keyboard focus.
- [x] Add search and filters for purpose, format, theme and motion. Show templates in
      the user's brand colors on request. On phones, templates open first and take the
      brand from the Themes window, and previews do not move.

**Acceptance** — Restyle a finished three-board campaign with four design themes and
four animation themes. Verify contrast, French copy, brand links, reading time and
one undo for each. Save, reopen and export PNG and MP4 in both builds.

## Phase 7 · Photoshop

> **In progress (2026-12-24).** Size XL. Depends on phases 4 and 5. Written and tested
> in Chromium on Linux with files saved by Photoshop and a second reader, psd-tools.
> **Still open:** open Calqo's files in Photoshop, then decide on editable text. Repeat
> the scenario in Safari, on a phone and in the packaged Mac app.

**Goal** — Open a layered PSD, change it and return a layered PSD that Photoshop
users can keep editing.

**First usable milestone** — Open an 8-bit RGB poster with groups and masks, edit the
headline and see an accurate report.

- [x] **Choose the codec** — Compare candidates against the
      [Adobe specification](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)
      on a small corpus. Include the Rust core from phase 4.
      [ag-psd](interchange.md#the-photoshop-codec) was chosen.
- [x] **Read** — Start with 8-bit RGB and RGBA, transparency, ordered pixel layers,
      names, visibility, opacity, groups, masks and common blend modes. Show the
      composite early and decode selected layers on demand.
- [x] **Keep editable** — Map supported text and vector shapes to editable objects.
      Rasterize smart objects, adjustment layers and unsupported effects within the
      smallest correct group and list every affected layer.
- [ ] **Write** — Save layers, a merged preview, resolution and color metadata.
      Default to one file per board and locale with predictable ZIP names. Enable
      text export only after confirming that it stays editable in Photoshop. Written.
      Text is saved as pixels. Development builds (`pnpm dev`) offer **Editable
      text** so that it can be tried. **Check** both in Photoshop, then set
      `PSD_TEXT_CHECKED` in `exportEditable.ts`.
- [x] **Color** — Convert wide-gamut, CMYK or high-bit-depth content only through a
      verified path and with consent. Otherwise offer a preview or explain how to
      convert the file.

**Acceptance** — Go from Photoshop to Calqo and back, then the reverse. Edit a
headline, move a masked photo, hide a group and reopen. Check alpha edges on light
and dark backgrounds, dimensions, layer order, text and the composite. Test the
result in a second reader.

## Phase 8 · Figma

> **In progress (2026-12-24).** Size L. Depends on phase 5. Written, and tested in
> Chromium on Linux against a stand-in for Figma's plugin API. **Still open:** install
> [the plugin](../plugins/figma/README.md) in Figma and repeat the acceptance scenario
> there, then in Safari and the packaged Mac app.

**Goal** — Move a frame between Figma and Calqo and back without duplicates or lost
edits. Calqo needs no account or upload.

**First usable milestone** — Export a selected frame with the plugin and open it in
Calqo offline as editable layers.

- [ ] **Out of Figma** — Use the
      [Plugin API](https://developers.figma.com/docs/plugins/) to save selected
      frames, groups, vectors, text spans, paints, constraints, images and supported
      auto layout as a versioned local package. Include a reference render and
      content hashes. Keep tokens out of files and backups. Written. **Check** in
      Figma.
- [ ] **Back to Figma** — Add **Send to Figma**, which saves a package the plugin
      rebuilds on a new page. Resolve fonts before writing text. Map components and
      variables where the meaning matches. Report detached instances, unsupported
      variants and prototype interactions. Written. **Check** in Figma, above all
      text position, auto layout and instances.
- [x] **Repeat transfers** — Create a copy by default. On later transfers, compare
      source IDs and the last revision, preview changes and keep local overrides. If
      both sides changed a layer, offer keep, replace or duplicate. Cancelling never
      leaves a page half replaced.
- [x] **Screen sizes** (added) — Phone, tablet, laptop and desktop artboards, listed
      after the social formats. Calqo stays a tool for social posts.

**Acceptance** — Transfer a responsive card with a nested component, image fill and
two text styles both ways. Change the translation in Calqo and the logo in Figma.
Reconcile once, repeat the import and verify no duplicates or lost overrides.

## Phase 9 · Campaigns and shortcuts

> **In progress (2026-12-24).** Size L. Depends on phases 2 and 6. Replaces the former
> phase 6 of the 1.2.0 plan. Written, and tested in Chromium on Linux. **Still open:**
> scan the codes with two phones, repeat the scenario from a backup on a second
> machine, try a real pen, and check Safari and the packaged Mac app, where choosing
> a whole folder is untested.

**Goal** — Produce a coordinated set of posts from one editable template.

**First usable milestone** — Paste five spreadsheet rows, map two columns and see five
finished posts side by side.

### 1. Bulk creation

- [x] Import a CSV or paste rows. Map columns to text, localized copy and chosen local
      images. Preview three records, validate every row and highlight missing fields.
      Treat spreadsheet formulas as text.
- [x] Generate by product, locale and format with Magic Resize and linked copies.
      Filter the contact sheet by preflight warnings. Lock intentional crop and layout
      overrides. Batch-edit shared content and review changes before applying them.
- [x] Export with product, locale, format and board tokens in filenames. Detect
      collisions after normalization and case folding. Save a manifest with status and
      source revision. Retry only failed files and flag results that edits made stale.

### 2. Asset and font manager

- [x] Find missing media, substitute fonts, preview line-break changes and relink a
      folder by hash or confirmed filename. Show every affected board before applying
      one undoable change.

### 3. Everyday shortcuts

- [x] **Command palette** — <kbd>⌘K</kbd> finds commands, templates, layers, boards and
      settings in English and French. Build it on the shared command list. Show each
      shortcut and explain why a command is unavailable.
- [x] **Copy and paste style** — Copy fill, stroke, effects, type or photo adjustments,
      with a choice of what to paste. Copy and paste landed with phase 3.
- [ ] **QR codes** — Add an editable QR layer for links, text and contact details. Keep
      the quiet zone and check contrast. Let a campaign column set the link.
      Written. A decoder reads the exported PNG and H.264 video. **Check** with phones.
- [ ] **Reusable brushes** — Save named brushes across sessions, preview them at actual
      size, mark favorites and share versioned packs without artwork. Test pressure and
      mouse input on the same stroke. Written, and tested with simulated pressure.
      **Check** with a pen.

**Acceptance** — Generate ten products × four languages × three formats. Relink one
product image across 12 variants, preserve a custom story crop, interrupt the export
and resume to exactly 120 uniquely named files. Scan a QR code from the PNG and MP4
with two phones. Restore the template from backup on a second machine and repeat
offline.

**Tested so far** — Unit tests cover the 120-file scenario with a stand-in renderer:
stop part way, resume, retry one failure and compare every name. They also relink one
image across 12 posts and keep a story crop. A browser test pastes five rows, exports
five real PNGs and reads each code back.

**Limits** — A project holds 100 artboards, so a campaign shares that room with other
boards. Languages do not count, because every post holds all of them. A QR code has one
content for all languages. Components become plain layers on the posts and follow the
template on the next refresh. Images are chosen from files, never fetched from a link.

## Phase 10 · Illustrator, Sketch and research

> **In progress (2026-12-24).** Size L. Depends on phase 5. Each direction can ship later
> without blocking 1.3.0. Both directions are written and the research is published.
> **Neither ships yet:** Sketch is hidden in released builds, and the Illustrator script is
> a prototype. **Still open:** a round trip in Sketch and in Illustrator.

**Goal** — Add formats only when a real round trip works. Keep unverified formats out
of the file picker.

- [ ] **Illustrator companion · Next** — Prototype a companion that reads selected
      artboards into a local package and recreates editable objects for Illustrator's
      own Save As. Validate installation, host versions, offline use and updates without
      duplicates. Never rename a PDF to AI.
      The [script](../plugins/illustrator/README.md) is written and passes in a stand-in,
      updates included. **Check** in Illustrator.
- [ ] **Sketch · Next** — Follow the
      [archive schema](https://developer.sketch.com/file-format/) for pages, artboards,
      shapes, text, bitmaps and symbols. Pin supported versions. Write a new archive with
      a preview and assets, validate its JSON and reopen it in Sketch.
      Reads versions 91–196 and writes 146, valid against the public schema. **Check** in
      Sketch, then set `SKETCH_CHECKED`.
- [x] **Research** — Publish a feasibility result for standalone AI and FIG files, PSB,
      OpenRaster with Krita and GIMP, and print production. FIG needs a supported format
      contract and a successful reopen in Figma. Rank other formats by user requests,
      editable coverage, cost and maintenance risk.
      [Published](spikes/design-formats.md). There are no user requests on record to rank
      by, and OpenRaster was not tried in a GIMP that supports it.

**Acceptance** — Exchange an identity kit with a compound logo, clipping path, live text
and gradient in each shipped direction. Test both AI save options and check that the
unsupported one gives a useful recovery path.

**Tested so far** — Browser tests send the identity kit through a Sketch file and through
the Illustrator script in a stand-in. Both come back editable and look the same, except for
a shadow that Illustrator scripts cannot add. Calqo also draws 262 files saved by Sketch
within 0.3% of their previews. An AI file with PDF content opens, and one without names the
option to turn on. Those two files are made by hand.

## Phase 11 · Release

> **Released (2026-12-24), checks still open.** Size M. Everything that can be checked in
> Chromium on Linux is done, and [1.3.0](https://github.com/kilianvivien/calqo/releases/tag/v1.3.0)
> is public with a signed update. **Still open:** the
> [release checklist](release-1.3.0.md), above all the packaged Mac app and the update
> from 1.2.1.

- [ ] **Formats** — Keep fixtures for every advertised direction, including malformed,
      oversized and older files. Record app versions, expected editable objects,
      intentional fallbacks and reference PNGs. Assert structure exactly and document
      the tolerance for visual differences. Review every changed reference by hand.
      [Sample files](interchange.md#sample-files) in every format are checked for exact
      objects, picture and 45 kinds of damage each. **Check** them in the real apps.
- [ ] **Performance** — Repeat the phase 1 matrix and publish before and after results,
      without project content. Keep deterministic tests for render counts, cache eviction
      and queue limits in the local test suite.
      [Measured](performance/README.md#all-of-130-phase-11) on Linux without a GPU. **Check**
      on the reference Mac.
- [ ] **Experience** — Verify keyboard navigation, screen-reader labels, English and
      French copy, light and dark themes, solid transparency, offline use and
      cancellation. Exercise Chrome, Safari, the packaged Apple Silicon app and mobile
      quick edit. An [audit](release-1.3.0.md#checked-on-linux) in Chromium found three
      mistakes, now fixed. **Check** Safari, the packaged app, a phone and the French copy.
- [x] **Compatibility** — Open 1.2.1 projects, restore backups, check relinked assets and
      verify still and animated exports. Exchange formats carry a still frame unless
      stated. Explain the chosen frame and keep motion in the source project.
      Tested with a library, a backup and a clip that the 1.2.1 code wrote. The packaged
      app is on the checklist.
- [x] **Documentation** — Publish the format support table with exact app versions, sample
      files, performance results, known limits, plugin installation and recovery steps.
      In [Design files](interchange.md). App versions follow as each app is checked.
- [ ] **Ship** — Run the release checks, build signed updater artifacts and verify an
      update from 1.2.1. Follow [releasing.md](releasing.md).

**Release blockers** — Data loss, crashes, unbounded memory growth, a missed performance
gate without a recorded decision, a feature that works in only one build without being
listed, or a format that silently drops content.
