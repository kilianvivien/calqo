# Calqo 1.3.0 release checklist

> **[Released](https://github.com/kilianvivien/calqo/releases/tag/v1.3.0) on 2026-12-24,
> before the checks in part 1.** Everything that can be checked in Chromium on Linux is done.
> The checks below are still open. They need a Mac, a phone or another design app. Results so far are at the
> [end of this page](#checked-on-linux).

Work from top to bottom, starting with the update from 1.2.1. Fix what part 1 finds in a
1.3.x release. Record app versions and results here.

## 1 · Before publishing

### Performance on the reference Mac

- [ ] Run the [benchmark](performance/README.md#record-the-official-baseline) for 1.2.1 and
      1.3.0, in Chrome and in the packaged app. Launch time needs the packaged app.
- [ ] Compare with the [budgets](plan.md#performance-budgets). A missed one needs a fix or
      a written decision.
- [ ] Press **Compare core** in the packaged benchmark app. If a Rust candidate is twice as
      fast there, note it for a later release.

### The packaged app

Build a draft with the [Release workflow](releasing.md#cutting-a-release) and use its DMG.

- [ ] **Update from 1.2.1.** Back up the library first. Install 1.2.1, make a project with
      a photo and an animation, then update through a test feed. Everything opens and
      exports.
- [ ] **First launch.** Download the DMG in a browser and follow the README steps. Start
      from the disk image, and accept the offer to move to Applications.
- [ ] **Files.** Double-click a `.calqo` file with Calqo closed and open. Use Open Recent.
      Close with <kbd>⌘W</kbd>, the red button and Quit, with unsaved work.
- [ ] **Drag and paste.** Drop an image at the pointer. Drag a board to Finder, Mail and
      Messages. Paste from Pages and Figma.
- [ ] **Appearance.** With Calqo open, change light and dark, the accent color, Reduce
      Transparency, Increase Contrast and Reduce Motion. Look for stale or slow glass.
- [ ] **Windows and menus.** Full screen, tiling and title bar double-click. Editing
      commands act on a focused text field.
- [ ] **Export.** Dock progress, share sheet, Show in Finder, one MP4 with VideoToolbox and
      a batch of 120 files while editing another board.
- [ ] **Photos.** Cut out one of two people with Apple Vision and compare the edges with
      U²-Netp. Import a portrait and check that its face stays in frame.

### Safari and a phone

- [ ] Open a 1.2.1 project, edit it, restyle it with a theme and export PNG and MP4.
- [ ] Open an SVG, a PDF and a PSD. Export a batch large enough to split into several ZIP
      files.
- [ ] On the phone, change a headline and export. Scan a Calqo QR code from a PNG and from
      an MP4, with two phones.

### Formats that 1.3.0 advertises

Use the [sample files](../src/tests/fixtures/interchange/). `kit.png` shows how they
must look.

- [ ] **Photoshop** opens `kit.psd`: layers, groups, mask, merged preview. Save it and open
      it in Calqo.
- [ ] **Figma** with [the plugin](../plugins/figma/README.md) opens `kit.calqo-figma.zip`.
      Check text position, auto layout and components. Send it back, change both sides and
      update the artboard.
- [ ] **Illustrator, Inkscape and Affinity** open `kit.svg` and `kit.pdf`.
- [ ] Calqo opens an `.ai` file that Illustrator saved, with and without PDF content.

### Words

- [ ] A second reader checks the French interface and README.

## 2 · Can follow in 1.3.x

- [ ] **Sketch.** Follow [these steps](spikes/design-formats.md#before-a-format-is-offered),
      then set `SKETCH_CHECKED`.
- [ ] **Illustrator script.** Run it in Illustrator and go through
      [its list](../plugins/illustrator/README.md#to-check-in-illustrator).
- [ ] **Editable text in PSD.** Try it in a development build, then set `PSD_TEXT_CHECKED`.
- [ ] **Brushes** with a pen.
- [ ] Watch five people do a real task and note duplicated controls.

## 3 · Ship

The version is already 1.3.0 in all three files.

1. Run `pnpm verify` on the final commit, then merge it to `main`.
2. Tag `v1.3.0` and run the Release workflow, as in [releasing.md](releasing.md).
3. Verify `SHA256SUMS`, paste the notes below and publish the draft. **Publishing starts the
   update for everyone.**
4. Update the status in [plan.md](plan.md) and [plan-1.3.0.md](plan-1.3.0.md).

## Release notes

> Calqo 1.3.0 for macOS on Apple Silicon is faster, feels more like a Mac app and opens
> files from other design apps.
>
> - **Speed** — Dragging, undo and zoom redraw only what changed. Large photos and exports
>   no longer block the editor.
> - **Design files** — Open SVG, PDF, Photoshop and PDF-compatible Illustrator files as
>   editable layers, see what survived, and send SVG, PDF or PSD back. Frames travel to and
>   from Figma with a plugin.
> - **Themes** — Give a design a new look or coordinated motion in one click. Start from 90
>   templates.
> - **Campaigns** — Turn one design and a spreadsheet into every post, language and format.
> - **At home on the Mac** — Double-click `.calqo` files, reopen recent ones, drag artwork
>   to other apps and cut out photos with Apple Vision.
> - **Everyday tools** — <kbd>⌘K</kbd> finds any command. Add QR codes, save your brushes,
>   relink files and replace fonts everywhere.
>
> **Back up before updating** with **Settings → Backup**. Once 1.3.0 saves a project,
> 1.2.1 can no longer open the copy in its library. Files saved as `.calqo` keep working in
> 1.3.0.
>
> **Install or update** — Download **Calqo_1.3.0_aarch64.dmg** or use **Settings →
> Updates** in Calqo 0.6.4 or later. This build is ad-hoc signed and unnotarized. On first
> launch, macOS may ask for approval in **System Settings → Privacy & Security**.

## Checked on the Mac

macOS 27.3 on Apple Silicon, Chrome 159, 2026-12-24, commit `c28acc4`.

| Check              | Result                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Release files      | DMG intact, same app in the DMG and the update, AVFoundation linked, update signature valid. The app was not opened |
| Automated tests    | 1,298 unit and 127 browser tests pass, 5 skipped, 6 fail                                                            |
| Project from 1.2.1 | Same content. Four pictures drawn by 1.2.1 and 1.3.0 on this Mac differ by at most 0.006 of 255 on average          |

**After the release** — Fixing the tests turned up two faults in the app. Both are fixed on
`main` for the next 1.3.x, and are still in 1.3.0:

- Pressing Enter within about 0.1 seconds of adding text did not open the text editor. A second
  Enter did not help.
- Typing in the first 0.6 seconds after launch was undone together with the edit before it.

The other failures came from the tests: pictures made on Linux, edges that move by part of a
pixel, and steps that ran before the app was ready. The `pan` redraw count that failed on GitHub
took a slow machine for a pause. `pdf-paths` loses nothing: its clipped circle comes back sharper.

## Checked on Linux

Chromium 159 in a container, 2026-12-24. The version under test is the last commit that
changes this page.

| Check                                | Result                                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Automated tests                      | 1,298 unit and 133 browser tests pass. 5 more were skipped: they need a model download or run only on request          |
| Library from 1.2.1                   | 60 projects open with the same content. In 101 pictures the average difference is at most 0.1 of 255, on letter edges  |
| Backup from 1.2.1                    | 60 of 60 projects restored                                                                                             |
| GIF and MP4 of a 1.2.1 project       | Same size, frame rate and frame count. GIF frames are identical                                                        |
| Web app update from 1.2.1            | Active after the second reload, opens offline, library upgraded                                                        |
| Still exports after the speed work   | 323 of 323 files identical to the previous exporter                                                                    |
| Sample files                         | Exact objects and picture in five formats. 225 damaged copies opened or were refused cleanly                           |
| Accessibility (axe, WCAG 2 A and AA) | 28 screens, light, dark and solid, both languages. Three mistakes fixed                                                |
| Interface sweep                      | Desktop and phone sizes, light and dark, both languages. The layout and wording mistakes that got in the way are fixed |
| Speed against 1.2.1                  | [Results](performance/README.md#all-of-130-phase-11). Exporting very large photos is about 6% slower                   |

**Left as designed** — White 11.5 px text on the system blue has a contrast of 4.01:1, or
3.64:1 in dark mode, below the 4.5:1 of WCAG AA. It matches macOS. Page zoom is off,
because pinching zooms the canvas.
