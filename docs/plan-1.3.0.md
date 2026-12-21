# Calqo 1.3.0 · Fast, native and open

> Proposed 2026-12-21, expanded the same day with instant editing, Mac integration and themes (sections 6–8). No 1.3.0 feature has shipped. See the [active roadmap](plan.md) for 1.2.0, the original campaign brief and the path to 1.5.0.

## What success looks like

A designer hands a social team a layered Photoshop poster, a Figma frame or an Illustrator logo. The team opens it in Calqo, checks what survived, changes a headline in four languages, resizes the layout and sends editable artwork back. The original stays intact. A teammate can finish the job offline using only the saved Calqo project.

Throughout, Calqo should feel like a Mac app. Files open from Finder, edits land immediately, and one click gives a design a new look or a coordinated way to move.

Prioritize the following in order. Each milestone has its own acceptance test. Publish a support table with exact app versions and sample files before announcing compatibility.

1. **Release requirements** — performance baselines, instant editing, Mac integration, design themes, the first animation themes, safe import and export, layered PSD, editable SVG, PDF exchange, a Figma plugin and clear warnings about lost editability.
2. **Next priorities** — bulk creation, asset relinking, the wider template library, everyday shortcuts, Illustrator companion workflow and Sketch documents. Ship a direction only after it passes its own tests.
3. **Research** — standalone native AI and FIG readers and writers, PSB, OpenRaster and print production. Publish feasibility results for each direction. Keep unverified formats out of the file picker.

Build in this order: section 1, 6, 7, 2, 8, 3, 5. Within section 6, remove dead code first and choose Rust work only after the baselines exist. Do the section 4 work alongside the feature that needs it. Sections 6–8 do not depend on any file format, so a delayed codec must not hold them back. If a format is not ready, move it to a 1.3.x release.

## 1. Establish performance and fidelity baselines

- [ ] Capture 1.2.0 timings before changing the renderer. Commit a seeded fixture generator and permission-cleared reference renders. Include a 1080 × 1350 poster with 150 layers, a 1,000-layer vector board, a 100 MB layered photo document, a ten-second animation and a 30-board campaign with four locales. Record source dimensions, decoded pixels and font versions.
- [ ] Measure file selection to first preview, time to first editable frame, pointer to paint, frame time during pan and zoom, text input latency, peak memory, save duration and export throughput. Separate decoding, conversion, validation, persistence and rendering in local diagnostics. Never record artwork, file paths or text.
- [ ] Use a fixed 16 GB Apple Silicon reference machine, a pinned Chrome build and the packaged Mac app. Record OS, scale, viewport and power mode. Run five cold opens and 20 warm interactions per fixture. Report medians for opens and p95 across sampled input events and frames. Repeat the small poster on a physical phone and Safari. Keep benchmarks separate from variable-speed shared CI runners.

| Proposed gate | Workload | Target |
| --- | --- | --- |
| First useful preview | Local 100 MB PSD with embedded composite | Median ≤ 2 s, cancellation acknowledged within 250 ms |
| Editing | 150-layer poster at 100% | p95 input to paint ≤ 50 ms, pan frame ≤ 20 ms |
| Large artwork | 1,000 visible vector layers | p95 pan frame ≤ 33 ms and no missing hit targets |
| Memory recovery | Open, edit and close the photo fixture five times | Retained decoded asset bytes within 10% of the first settled close |
| Undo and redo | 150-layer poster, 80 steps | p95 ≤ 50 ms |
| Launch | Packaged app, warm start | Usable window ≤ 1.5 s |
| Batch throughput | Identical 120 PNG outputs on both versions, scripted individually on 1.2.0 | At least 25% less elapsed time with equal dimensions and visual quality |

These are targets. Record measured values and revise an unrealistic target with the baseline and reason before implementation. Investigate any repeatable regression over 10% in another workload. Block release on data loss, crashes or unbounded memory growth.

## 2. Build one import and export workflow

- [ ] Add **Open design**, drag and drop, **Place as artwork** and **Export for editing**. Open creates a new local project. Place inserts a group into the current board with one undo step. Saving defaults to a new .calqo file. Never overwrite the source during conversion.
- [ ] Detect the format from content. Show a thumbnail, page or frame picker, dimensions, color profile, estimated memory and missing fonts or links before allocating full-resolution layers. Offer editable and appearance-first modes. On phones, offer a composite preview and explain when a desktop is required.
- [ ] Create format adapters under src/editor/interchange/ with one normalized representation for transforms, clipping, paths, groups, text runs, bitmap references and effects. Map to the existing schema, validate with safeImportProject and apply through projectCommands. Keep disk access and native decoders behind src/lib/adapters/. Add schema migrations and old-project fixtures for any durable changes.
- [ ] Stage blobs with fresh IDs, deduplicate identical content within the import and remap references. Commit only after validation. Cancel, quota errors and partial reads must clean up staged assets. Keep the current project, history and selection intact on failure.
- [ ] Extend preflight with a per-layer report showing **Editable**, **Converted**, **Rasterized** or **Skipped**. Link each warning to its layer and explain the fix. Offer a before/after overlay and a downloadable report. Require acknowledgement for omissions. Export a copy with the target format's actual extension.
- [ ] Bound compressed and expanded bytes, pixel count, nesting, paths, layers, CPU time and worker memory before decoding. Reject unsafe archive paths and unsupported encrypted inputs. Do not execute document scripts, follow external URLs or silently locate files outside the chosen folder. Review codec licenses, bundle size and offline support before adding dependencies.

**Exit test** — Import a document with a missing font, absent linked photo, nested mask and unsupported effect. Resolve the photo, substitute the font and inspect the fallback. Cancel halfway, retry, undo placement, reopen offline and verify that no asset or identifier leaked between projects.

## 3. Deliver format support in independent slices

### Photoshop · PSD in and out

- [ ] Use the [Adobe file specification](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) to compare candidate codecs on a small fixture corpus. Start with 8-bit RGB/RGBA, transparency, ordered pixel layers, names, visibility, opacity, groups, masks and common blend modes. Show the composite early and decode selected layers on demand.
- [ ] Map supported text runs and vector shapes to editable objects. Verify text actually remains editable in Photoshop before enabling text export. Preserve the rendered appearance of smart objects, adjustment layers and unsupported effects using scoped raster fallbacks. If a blend depends on its backdrop, flatten the smallest correct group and list every affected layer.
- [ ] Write a layered PSD with a merged preview, resolution and color metadata. Default to one file per board and locale with deterministic ZIP names. Convert wide-gamut, CMYK or high-bit-depth content only through a verified color path with consent. Otherwise offer an available preview or reject with conversion instructions.

**Exit test** — Photoshop → Calqo → Photoshop and the reverse. Edit a headline, move a masked photo, hide a group and reopen. Check alpha edges on light and dark backgrounds, document dimensions, layer order, text and the composite. Test a second reader independently. Report PSB separately.

### Illustrator, Inkscape and Affinity · AI, PDF and SVG

- [ ] Read the PDF portion of [PDF-compatible Illustrator files](https://helpx.adobe.com/illustrator/using/saving-artwork.html). Detect files without it and explain how to resave in Illustrator. Offer page selection and map points, page boxes, rotation and embedded images consistently. Make the 72-point to pixel scale explicit.
- [ ] Expand SVG into editable groups, fills, strokes, compound paths, gradients, clipping and text where supported. Preserve viewBox transforms and winding rules. Sanitize on import. Export scoped IDs and embedded assets, with a choice between live text and paths where font permissions and outlines allow.
- [ ] Export true SVG and vector PDF for Illustrator, Inkscape and Affinity. Label rasterized effects, unsupported spot colors, overprint and text substitutions. Test opening and editing in each named app before listing it.
- [ ] Prototype an Illustrator companion that reads selected artboards into a local package and recreates editable objects in Illustrator for native Save As AI. Validate installation, supported host versions, offline operation and duplicate-safe updates. Evaluate standalone AI writing separately. Never rename a PDF to AI.

**Exit test** — Exchange a three-artboard identity kit with a compound logo, clipping path, live text and gradient. Compare board bounds, path holes, baseline positions and editable nodes. Exercise both AI save options and verify the unsupported case gives a useful recovery path.

### Figma · bidirectional plugin

- [ ] Use the [Figma Plugin API](https://developers.figma.com/docs/plugins/) to export selected frames, nested groups, vectors, text spans, paints, constraints, images and supported auto layout into a versioned local package. Include a reference render and content hashes. Keep tokens out of files and backups.
- [ ] Import the package into Calqo offline. Reverse the flow with **Send to Figma** exporting a package that the plugin reads to build a new page. Resolve fonts before writing text. Map reusable components and variables where semantics match. Report detached instances, unsupported variants and prototype interactions.
- [ ] Default to creating a copy. For repeat transfers, compare stable source IDs and the last exchanged revision, preview changes and preserve local overrides. If both sides changed a layer, offer keep, replace or duplicate. Cancel without partially replacing the user's page.
- [ ] Investigate direct .fig open and save independently. Require a supported format contract and successful host reopen tests before advertising native file support. The plugin requires Figma. The Calqo side should work without an account or cloud upload.

**Exit test** — Transfer a responsive card with a nested component, image fill and two text styles both ways. Change the translation in Calqo and the logo in Figma. Reconcile once, repeat the import and verify no duplicates or lost overrides.

### Sketch and other formats

- [ ] Follow the [Sketch archive schema](https://developer.sketch.com/file-format/) for pages, artboards, shapes, text, bitmaps and symbol instances. Pin supported schema versions. Write a new archive with preview and assets. Reopen in Sketch and validate its JSON independently.
- [ ] Evaluate OpenRaster for layered painting with Krita and GIMP. Rank additional formats by real user requests, editable coverage, implementation cost and maintenance risk. Keep unsupported proprietary files out of the advertised list.

## 4. Make complex documents responsive

- [ ] Profile before optimizing. Move expensive decode, path parsing, thumbnailing and ZIP work off the UI thread. Transfer buffers once, limit concurrent decodes by estimated pixel cost and discard stale results when switching tabs.
- [ ] Cache scale-appropriate image previews by asset revision and target size. Evict by decoded byte cost, release object URLs on close and retain full resolution for export. Compare exports before and after eviction.
- [ ] Cull offscreen boards and layers with bounds expanded for shadows, masks and rotation. Isolate active transforms and brush drafts from unrelated inspector updates. Cache static geometry and invalidate only affected groups. Preserve snapping, hit testing and pressure accuracy at 25%, 100% and 400%.
- [ ] Measure history and autosave separately (see section 6 for undo). Coalesce continuous gestures, reuse immutable blobs and avoid reserializing unchanged boards. Simulate a crash during autosave and recover the last complete revision.
- [ ] Stream large outputs to disk where supported. On memory-constrained browsers, bound the queue, split batches with clear numbering and offer cancellation between files. Compare export pixels against full-resolution references.

**Exit test** — Repeat the baseline matrix, document absolute measurements and publish before/after traces stripped of project content. Keep a small deterministic regression suite in CI for render counts, cache eviction and queue limits.

## 5. Turn imported work into campaigns

- [ ] **Asset and font manager** — Find missing media, substitute fonts, preview line-break changes and relink a folder by hash or confirmed filename. Show every affected board before applying one undoable change.
- [ ] **Bulk creation** — Complete [phase 6](plan.md#phase-6--campaigns-and-bulk-creation). Map CSV or pasted rows to copy, locale variants and chosen local images. Preview three records, validate every row and highlight missing fields. Treat spreadsheet formulas as text.
- [ ] **Linked variants** — Generate by product, locale and format using Magic Resize. Filter the contact sheet by preflight warnings. Lock intentional crop and layout overrides. Batch-edit shared content and inspect the changes before committing.
- [ ] **Export queue** — Support product, locale, format and board filename tokens. Detect collisions after normalization and case folding. Save a manifest with output status and source revision. Retry failed files only and flag stale results after edits.
- [ ] **Reusable brushes** — Save named brush settings across sessions, preview them at actual size, organize favorites and share versioned preset packs without project artwork. Test pressure and mouse input on the same stroke.

**Exit test** — Generate ten products × four languages × three formats. Relink one product image across 12 variants, preserve a custom story crop, interrupt export and resume to exactly 120 uniquely named files. Restore the template from backup on a second machine and repeat offline.

## 6. Make editing feel instant

These items come from reading the 1.2.1 code. Confirm each with the section 1
baselines before changing it.

- [ ] **Undo without copies** — History keeps up to 80 full copies of the project, made with `structuredClone`. Store references to the immutable state instead and share unchanged boards. Test memory and speed on the 30-board campaign, and check that later edits cannot alter an old undo step.
- [ ] **Redraw less** — All artwork sits on one Konva layer, so moving one object repaints the whole board. Lift the dragged object onto its own surface when nothing above it uses a blend mode or mask that depends on it. Fall back to today's path otherwise.
- [ ] **Render less** — Layer components have no memoization. Skip layers whose data, assets and selection state did not change. Add a render-count test for dragging, typing and slider changes.
- [ ] **Launch fast** — Show the window with the last project's preview, then load editing, AI and export code on demand. Never show a blank window or a control that does nothing.
- [ ] **Acknowledge everything** — Respond to every click within 100 ms. Show progress for work over one second and allow cancellation. Pause thumbnails and checks while the user is dragging or typing.

### Clear out dead code first

- [ ] Search for unused files, exports, dependencies, Rust functions, Tauri commands, translation keys, styles and assets. Compare a tool such as Knip with the bundle report, and check dynamic imports, workers and menu command IDs by hand, since a scanner can miss them.
- [ ] Start with known leftovers: the animation prototype in `src/spike/` appears to be used only by tests. Look for schema branches and older render paths that no saved project needs. Keep every migration that opens an older file.
- [ ] Remove in small, separate commits. Run the full checks on both builds after each group and record the change in bundle size and launch time. Then add an unused-code check to `pnpm release:check`, so it stays clean.

### Shared Rust core, where it wins

Follow the layout that already worked in NotaBene: one core crate with no Tauri or disk access, linked into the Mac app and compiled to WebAssembly for the web view and browser. One implementation serves both builds.

- [ ] **Set up** — Add `src-tauri/core` for the rules and a thin `src-tauri/core-wasm` wrapper. Commit the generated WebAssembly, so web contributors do not need Rust, and add a test that fails when it is older than its source. Only `src/lib/core/` imports it. Pin the toolchain and bindings version.
- [ ] **Choose by measurement** — Rust pays when the work is large and the data crossing over is small. In NotaBene, text matching ran ten times faster, but passing a whole document across cost far more than walking it in TypeScript (9.9 ms against 0.5 ms). Leave selection, layout and ordinary project edits in TypeScript unless a trace says otherwise.
- [ ] **Candidates, in order**

  | Work | Why it may pay | Compare with |
  | --- | --- | --- |
  | PSD and other binary decoding | New code, large files, needs strict limits on hostile input | A TypeScript codec |
  | Heal, clone, color key, mask and whole-image operations | Heavy pixel loops already outside the interface | Today's worker, and the GPU for simple adjustments |
  | GIF palettes, dithering and encoding | Repeated work on every frame | `gifenc` |
  | Boolean paths, stroke outlines and shape morphing | Dense geometry on complex logos | Paper.js and current code |
  | ZIP and PNG output for large batches | Long exports | Current code |

- [ ] **Adopt only if** it is at least twice as fast on the whole task, including data transfer, in both Chrome and the packaged app, and results match on shared fixtures. Record the download size and launch cost. Load the core on demand and stay within the offline cache limit.
- [ ] **Use the right path on the Mac** — Large pixel buffers may cost more to send to native code than to process in the web view. Use WebAssembly in the worker for interactive work, and native code where it already owns the file, such as decoding and export. Both call the same core.
- [ ] **Protect both builds** — Run one fixture set natively, in WebAssembly and against the old TypeScript. Fuzz the file parsers. Keep Zod as the authority for project data. Remove the TypeScript version once its replacement has shipped for one release without a mismatch. List any Mac-only feature in the README with its web equivalent.

**Exit test** — On the 150-layer poster, drag, type, move a photo slider and undo 80 steps while a thumbnail and a review run in the background. Meet the gates in section 1 with exports that match pixel for pixel. Run the same fixtures in Chrome and the packaged app, and confirm that both builds have the same editing features.

## 7. Make Calqo feel at home on the Mac

Everything here must work in the ad-hoc signed, non-notarized app. Keep it behind `src/lib/adapters/` with a sensible browser equivalent.

### Files

- [ ] Register `.calqo` as a document type with its own icon. Open files from Finder, the Dock and **Open With**, both at launch and when the app is already running. If the file is already open, switch to its tab.
- [ ] Add **Open Recent** and restore open tabs, zoom and selection after a restart. Handle files that moved or are on a disconnected drive.
- [ ] Show the unsaved dot in the window's close button. Ask before closing with unsaved changes, using the standard Save, Don't Save and Cancel choices.
- [ ] Drag artwork from Calqo into Finder, Mail or Messages as a PNG. Paste images, SVG and styled text from other apps with predictable results.

### Look and behavior

- [ ] Use the system's glass or sidebar material behind the title bar and side panels, on macOS versions that support it. Keep the current CSS glass as the fallback. Keep the area around the artwork neutral, so the wallpaper never tints color decisions. Test window movement and GPU cost, because the glass background has had update bugs on macOS 26.2.
- [ ] Follow the system accent color, light and dark mode, Reduce Transparency, Increase Contrast and Reduce Motion while the app runs.
- [ ] Review every menu item. Enable it only when it works, use standard names and shortcuts, and make Edit commands act on text while a text field has focus. Support full screen, window tiling and standard title bar double-click.
- [ ] Simplify the interface. Show the controls that matter for the current selection, group the rest under one disclosure and remember its state. Review the inspector and title bar with five real tasks and remove duplicated controls.
- [ ] Show export progress in the Dock. Use the system share sheet, and reveal finished files in Finder.
- [ ] Make first launch honest and easy. Detect when the app runs from the disk image or a temporary location, offer to move it to Applications, and show the current **Open Anyway** steps on the download page.

### On-device photo tools

- [ ] Add Apple's Vision framework as a cutout engine on macOS 14 or later, with no download. Let users click a person or object to pick it when a photo has several. Compare edges and speed with the current local model and keep that model elsewhere.
- [ ] Find faces and the main subject to set the focal point for new photos. Use it in Magic Resize and bulk campaigns. Never move a focal point that the user set.

**Exit test** — On a second Mac, download the DMG, follow the first-launch steps, double-click a `.calqo` file, cut out one of two people, drag the PNG into Mail, quit with unsaved work and reopen. Repeat in English and French with Reduce Transparency and Increase Contrast on.

## 8. Themes, templates and everyday shortcuts

### Design themes

- [ ] Add **design themes**: named sets of colors, type styles, spacing, corners, strokes, effects and background treatment. Build them on 1.2.0 brand variables and typography styles, so results stay linked and editable. Calqo has none today; its built-in content is 56 starter templates.
- [ ] Ship 16 themes with light and dark variants: Minimal, Editorial, Bold, Pastel, Neon, Retro print, Brutalist, Luxe, Organic, Tech, Playful, Institutional, Sport, Food, Festival and Handmade. Use fonts that work offline and check contrast in every variant.
- [ ] Preview a theme on the current design, apply it to a board or the whole project with one undo, and shuffle colors within it. Leave photos, logos and locked layers alone. A brand always wins over a theme.
- [ ] Let users save, edit and share themes through the library.

### Templates

- [ ] Grow the library from 56 to 90 templates, chosen by gaps in purpose and format: carousels, stories, launches, quotes, events, recruitment and seasonal posts. Tag layers by role, so themes and bulk creation work on all of them.
- [ ] Only two current templates include animation. Add motion to at least 30, and show a moving preview on hover and keyboard focus.
- [ ] Refresh the picker with search, purpose, format, theme and motion filters. Show templates in the user's brand colors on request.

### First animation themes

- [ ] Ship **Calm**, **Snap**, **Bounce** and **Editorial** using today's presets, stagger and transitions, with no schema change. Assign motion by layer role, preview on the user's design and apply with one undo. The [1.4.0 plan](plan.md#3-animation-themes--core) expands the set to 12.

### Shortcuts

- [ ] **Command palette** — <kbd>⌘K</kbd> finds commands, templates, layers, boards and settings in English and French. Show each command's shortcut and explain why one is unavailable.
- [ ] **Copy and paste style** — Copy fill, stroke, effects, type or photo adjustments to other layers, with a choice of what to paste.
- [ ] **QR codes** — Add an editable QR layer for links, text and contact details. Keep the quiet zone and check contrast. Allow a campaign column to set the link.

**Exit test** — Restyle a finished three-board campaign with four design themes and four animation themes. Verify contrast, French copy, brand links, reading time and one undo for each. Scan the QR code from the exported PNG and MP4 with two phones.

## 9. Release decision

- [ ] Maintain fixtures for every advertised import and export direction, including malformed, oversized and older files. Record producer and consumer versions, expected editable objects, intentional fallbacks and reference PNGs. Use exact structural assertions and visual diffs with documented antialiasing tolerances. Manually review every changed reference.
- [ ] Verify keyboard navigation, screen-reader labels, English and French copy, light and dark themes, solid transparency, offline operation and cancellation. Exercise Chrome, Safari, packaged Apple Silicon builds and mobile quick edit.
- [ ] Open 1.2.0 projects, restore backups, check relinked assets and verify static and animated exports. Exchange formats carry a still frame unless explicitly supported. Explain the chosen frame and preserve motion in the source project.
- [ ] Publish a compatibility matrix, performance results, known limits, plugin installation instructions and recovery steps. Defer any format direction that silently drops content. Run the release checks, build signed artifacts and verify an update from 1.2.0 before publication.
