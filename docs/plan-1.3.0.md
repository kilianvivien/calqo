# Calqo 1.3.0 · Design file exchange and faster editing

> Proposed 2026-12-21. No 1.3.0 feature has shipped. See the [active roadmap](plan.md) for 1.2.0 and the original campaign brief.

## What success looks like

A designer hands a social team a layered Photoshop poster, a Figma frame or an Illustrator logo. The team opens it in Calqo, checks what survived, changes a headline in four languages, resizes the layout and sends editable artwork back. The original stays intact. A teammate can finish the job offline using only the saved Calqo project.

Prioritize the following in order. Each milestone has its own acceptance test. Publish a support table with exact app versions and sample files before announcing compatibility.

1. **Release requirements** — performance baselines, safe import and export, layered PSD, editable SVG, PDF exchange, a Figma plugin and clear warnings about lost editability.
2. **Next priorities** — Illustrator companion workflow, Sketch documents, asset relinking and bulk creation. Ship a direction only after it passes its own tests.
3. **Research** — standalone native AI and FIG readers and writers, PSB, OpenRaster and print production. Publish feasibility results for each direction. Keep unverified formats out of the file picker.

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
- [ ] Measure history and autosave separately. Coalesce continuous gestures, reuse immutable blobs and avoid reserializing unchanged boards. Simulate a crash during autosave and recover the last complete revision.
- [ ] Stream large outputs to disk where supported. On memory-constrained browsers, bound the queue, split batches with clear numbering and offer cancellation between files. Compare export pixels against full-resolution references.

**Exit test** — Repeat the baseline matrix, document absolute measurements and publish before/after traces stripped of project content. Keep a small deterministic regression suite in CI for render counts, cache eviction and queue limits.

## 5. Turn imported work into campaigns

- [ ] **Asset and font manager** — Find missing media, substitute fonts, preview line-break changes and relink a folder by hash or confirmed filename. Show every affected board before applying one undoable change.
- [ ] **Bulk creation** — Complete [phase 6](plan.md#phase-6--campaigns-and-bulk-creation). Map CSV or pasted rows to copy, locale variants and chosen local images. Preview three records, validate every row and highlight missing fields. Treat spreadsheet formulas as text.
- [ ] **Linked variants** — Generate by product, locale and format using Magic Resize. Filter the contact sheet by preflight warnings. Lock intentional crop and layout overrides. Batch-edit shared content and inspect the changes before committing.
- [ ] **Export queue** — Support product, locale, format and board filename tokens. Detect collisions after normalization and case folding. Save a manifest with output status and source revision. Retry failed files only and flag stale results after edits.
- [ ] **Reusable brushes** — Save named brush settings across sessions, preview them at actual size, organize favorites and share versioned preset packs without project artwork. Test pressure and mouse input on the same stroke.

**Exit test** — Generate ten products × four languages × three formats. Relink one product image across 12 variants, preserve a custom story crop, interrupt export and resume to exactly 120 uniquely named files. Restore the template from backup on a second machine and repeat offline.

## 6. Release decision

- [ ] Maintain fixtures for every advertised import and export direction, including malformed, oversized and older files. Record producer and consumer versions, expected editable objects, intentional fallbacks and reference PNGs. Use exact structural assertions and visual diffs with documented antialiasing tolerances. Manually review every changed reference.
- [ ] Verify keyboard navigation, screen-reader labels, English and French copy, light and dark themes, solid transparency, offline operation and cancellation. Exercise Chrome, Safari, packaged Apple Silicon builds and mobile quick edit.
- [ ] Open 1.2.0 projects, restore backups, check relinked assets and verify static and animated exports. Exchange formats carry a still frame unless explicitly supported. Explain the chosen frame and preserve motion in the source project.
- [ ] Publish a compatibility matrix, performance results, known limits, plugin installation instructions and recovery steps. Defer any format direction that silently drops content. Run the release checks, build signed artifacts and verify an update from 1.2.0 before publication.
