<p align="center">
  <img src="public/calqo-icon.png" alt="" width="96" />
</p>

<h1 align="center">Calqo</h1>

<p align="center">
  <strong>English</strong> · <a href="README.fr.md">Français</a>
</p>

<p align="center">
  <strong>Design once. Publish in every size and language.</strong><br />
  An open-source editor for social graphics and short animations.<br />
  Work offline in your browser or on macOS. No account required.
</p>

<p align="center">
  <a href="https://github.com/kilianvivien/calqo/releases/latest"><img src="https://img.shields.io/github/v/release/kilianvivien/calqo?display_name=tag&amp;style=flat-square&amp;color=007AFF" alt="Latest release" /></a>
  <a href="#download"><img src="https://img.shields.io/badge/macOS-Apple%20Silicon-24262F?style=flat-square&amp;logo=apple" alt="macOS for Apple Silicon" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/kilianvivien/calqo?style=flat-square&amp;color=16835D" alt="MIT license" /></a>
</p>

<p align="center">
  <a href="https://github.com/kilianvivien/calqo/releases/latest"><strong>Download for Mac ↓</strong></a>
  &nbsp; · &nbsp; <a href="#run-from-source">Run in your browser</a>
  &nbsp; · &nbsp; <a href="#starter-gallery">Explore templates</a>
  &nbsp; · &nbsp; <a href="docs/plan.md">Roadmap</a>
</p>

<p align="center">
  <img src="public/screen-1.1.png" alt="Calqo editor with a Christmas poster of a cartoon hamster on the canvas and the Agent tab open, where Codex has just added an editable message below the hamster" width="100%" />
</p>

## One project, a whole campaign

Make a square event announcement, adapt it to a story, then switch between
English and French to check the headline. Keep the layouts and translations
together in one editable `.calqo` file. Export a ZIP with a folder for each language.

| | What you can do |
| --- | --- |
| **Design** | Start with one of 90 templates or a blank canvas. Restyle or animate a design with one theme. Bring your own fonts, logos, palettes, photos and SVGs. |
| **Edit photos** | Remove a background, heal a blemish, adjust curves and color, or apply one of 20 looks. The original stays intact. |
| **Draw and style type** | Use a Bézier pen, combine shapes, curve text, and fill a headline with a photo or gradient. |
| **Resize** | Turn one post into several formats at once. Review the copies, or undo the batch in one step. |
| **Localize** | Write several versions of each text layer. Change the content language independently of the editor interface. |
| **Animate** | Reveal a headline word by word, add a transition between artboards and preview the result on the canvas. |
| **Export** | Save PNG, JPEG, WebP, SVG, PDF, editable HTML, MP4, GIF, animated WebP or animated PNG. Group artboards into a carousel and export one PDF per language. [Compare export formats →](docs/export-fidelity.md) |
| **Keep your work** | Store projects on your device, move them as open JSON files with embedded assets, or back up your whole library. |

## Starter gallery

<p align="center">
  <a href="public/starters/weekly-mood.calqo"><img width="32%" src="public/starters/thumbnails/weekly-mood.webp" alt="Weekly mood poll in lime, purple and pink" /></a>
  <a href="public/starters/music-release.calqo"><img width="32%" src="public/starters/thumbnails/music-release.webp" alt="Neon River single announcement with a vinyl record" /></a>
  <a href="public/starters/reading-list.calqo"><img width="32%" src="public/starters/thumbnails/reading-list.webp" alt="Cream and navy editorial reading list" /></a>
</p>

Pick a preview to inspect its project file, or [browse all 90 templates](public/starters/).
In Calqo, open a template and replace the sample copy, colors and images with your own.

## What's new in 1.4.0

- **3D and depth** — Tilt and flip layers, move a camera, extrude text, give photos depth and place a design in a phone or poster.
- **Animation** — Draw your own curves and springs, animate each property on its own track and restyle motion with themes, pace and intensity.
- **Scenes and data** — Match layers between boards, make seamless loops and turn a pasted table or CSV file into an animated chart.
- **Exports** — Queue exports and resume them after an interruption, with more motion formats.
- **Windows and versions** — Work in several windows, show a design in a playback window and return to named versions. The Mac app remembers the size and position of its windows.

**Back up before you update** under **Settings → Backup**. Version 1.3 cannot open projects saved by 1.4.0.

### Try 3D and depth

Select a layer and open **3D** in Properties. On text, turn on **Extrude text**
to set the depth, angle and side color. On a photo, remove the background first,
then choose **Add photo depth** to create two layers with editable motion.
Choose a **Surface** effect and press Play in Animate to see it loop.
Surface effects need WebGL 2 and appear as still images in HTML.

With two boards, open **Artboard settings → Board mockup** to put a snapshot
of one design inside a phone or poster on the other. See the
[1.4.0 notes](docs/plan-1.4.0.md) for export limits and outstanding Mac checks.

## What's new in 1.3.1

- Drag a text box by its side to wrap the lines as you resize. Drag a corner to scale the text.
- Create and edit designs in one AI window. Generate pictures from the Image tool.
- Find common settings together in the inspector and PDF alongside the other export formats. Use Export to save a PNG now that the drag-out button is gone.

## What's new in 1.3.0

- **Speed** — Dragging, undo and zoom redraw only what changed. Large photos and exports no longer block the editor.
- **Design files** — Open SVG, PDF, Photoshop and PDF-compatible Illustrator files as editable layers, and send SVG, PDF or PSD back. A plugin connects Figma. [More →](#work-with-other-design-apps)
- **Themes and templates** — Restyle or animate a design in one click, or start from 90 templates. [More →](#themes-and-templates)
- **Campaigns** — Turn one design and a spreadsheet into every post, language and format. [More →](#campaigns)
- **On the Mac** — Double-click `.calqo` files, reopen recent ones, drag artwork to other apps and cut out photos with Apple Vision.
- **Everyday tools** — Find any command with <kbd>⌘K</kbd>, add QR codes, save brushes and relink files. [More →](#everyday-shortcuts)

**Back up before you update** under **Settings → Backup**. After 1.3.0 saves a project, 1.2.1 can no longer open the copy in its library.

## What's new in 1.2.1

- The shorter canvas menu opens at the pointer. Scroll through commands without moving the canvas, and find secondary commands under **More actions**.
- Verification reports fewer false warnings for text shadows, closely spaced titles and illustrations.

## What's new in 1.2.0

- **Animation** — Stagger layers, move timing together, edit motion paths and reuse motion presets in the expanded timeline.
- **Drawing** — Preview 18 brushes in the inspector. Tune size, flow, dynamics and stabilization per brush. Refine paths and shapes directly on the canvas.
- **Editing** — Right-click a layer to arrange, align, group or lock it. Open the browser's main menu or the macOS menu bar for drawing and review commands.
- **Layout and reuse** — Style text ranges, adapt layouts to translated copy and reuse components and brand variables across projects.
- **Review** — Check formats and languages for issues before exporting. Platform guides stay out of the artwork.

## What's new in 1.1.1

Improvements to agent drawing, based on feedback from Codex after it worked
in Calqo:

- **SVG artwork.** Agents can pass SVG markup to Calqo and get one editable SVG
  layer, with the same cleanup as an uploaded file.
- **Generated images.** In the agent chat, Codex and Antigravity can insert the
  images they generate straight from their own image folders. They no longer
  have to send them as base64.
- **Ready-made examples.** The editing tools now include examples of a
  background, text, a shape and an edit, so agents get the format right on the
  first try.
- **Clearer corrections.** When an agent puts a field in the wrong place, Calqo
  says where it belongs, for example that `fontSize` goes in `style`.
  Typography placed outside `style` is now refused instead of silently ignored.

## What's new in 1.1.0

- **Agent chat preview on macOS.** Open the Agent tab in the inspector to
  chat with your installed Mistral Vibe and ask it to edit the canvas.
- **Canvas approvals and activity.** Choose the model, thinking effort and
  approval mode in the inspector. Review grouped activity, see previews of
  applied edits and undo the latest agent edit.
- **Mistral models.** The model picker now suggests Mistral 5 Flash and
  Mistral 5 Nano.

## What's new in 1.0.2

- **Curves:** drag the points on the graph to adjust tones, for all channels
  or for red, green and blue separately.
- **Retouch:** a redesigned window with a tool rail, step-by-step guidance,
  a comparison with the original, and edges you can drag to expand a photo.

## What's new in 1.0.1

- **Canvas navigation:** only the select tool picks and moves layers. The hand
  tool, or holding <kbd>Space</kbd>, moves the canvas exactly with the pointer.
- **Zoom:** use the mouse wheel, a trackpad pinch or a double-click on empty
  canvas. Two fingers pan.
- **Templates:** 14 new starters, refreshed designs and full-page previews.

## What's new in 1.0.0

- **Photos:** curves, color bands, LUTs and 20 looks. Heal, clone, erase
  objects and remove backgrounds, on your device or through your own API key.
- **Masks and effects:** clip a photo to text or a shape, paint layer masks,
  and combine 16 blend modes with shadows, glows and blurs.
- **Vector:** draw with a Bézier pen, edit nodes and combine shapes.
- **Text:** curved and warped text, photo, gradient and pattern fills,
  outlines and highlights.
- **Formats:** resize a design to several formats at once, group artboards into
  a carousel and export multi-page PDFs.
- **AI imaging:** generate, extend, fill and upscale images with OpenAI or
  Gemini, using your own key.
- **Getting started:** a hands-on welcome tour and a clearer format picker.

Projects move to schema v3 when opened. Older versions of Calqo cannot open
them afterwards, so back up your library before updating.

Notes for earlier versions are on the
[Releases page](https://github.com/kilianvivien/calqo/releases).

## Download

**[Get Calqo 1.4.0 for Apple Silicon](https://github.com/kilianvivien/calqo/releases/tag/v1.4.0)** · [All releases](https://github.com/kilianvivien/calqo/releases)

The Mac app is ad-hoc signed and unnotarized. On first launch, macOS may
ask you to approve it under **System Settings → Privacy & Security → Open Anyway**.

1. Open the DMG and drag Calqo to **Applications**.
2. Double-click Calqo. When macOS says it could not verify the app, click **Done**.
3. Open **System Settings → Privacy & Security**, scroll to **Security** and click
   **Open Anyway**, then confirm. macOS asks only once per version.

If you start Calqo from the disk image, it offers to move itself to Applications.
Check for signed updates under **Settings → Updates**.

Every release lists its changes on the [Releases page](https://github.com/kilianvivien/calqo/releases).
To try unreleased changes, [run from source](#run-from-source).

On Mac, double-click a `.calqo` file in Finder to open it.
Use **File → Open Recent** to return to one of the last ten files. Reopening
a linked file switches to its tab. If a file moved, changed outside Calqo or
is offline, the local copy stays open. Use **Open** to locate the file or
**Save As** to choose a new destination.

On Mac, a dot in the red close button means at least one tab has unsaved
changes. Closing a linked file or quitting asks whether to update the file.
**Don’t Save** leaves the file untouched and keeps your local copy in
**Projects**. **Cancel** keeps your tabs open.

In the browser, **File → Open** imports a copy. Both builds remember each
open tab’s artboard, zoom, pan and selected layers across restarts.

### Mac additions and their web equivalents

| On the Mac | On the web |
| --- | --- |
| One-click cutouts with Apple Vision (macOS 14 or later), with nothing to install | The downloadable U²-Netp model |
| New photos are framed around faces or the main subject | New photos are framed around their center |
| System share sheet, export progress in the Dock, Show in Finder | The browser's share sheet or a download |
| System accent color and window material | Calqo's own accent and glass |

## First steps

The welcome tour opens the first time you start Calqo. You build a small poster:
cut out the photo, style the headline, switch language, fit other formats and
export. Open it again from **Settings → General → Welcome tour**.

Then try these on your own design:

1. **Fill a headline with a photo.** Place the photo immediately above a text layer, select the photo and choose **Clip to layer below**. Switch languages to see the mask follow the words.
2. **Draw a custom shape.** Press <kbd>P</kbd> for the pen. Click for corners, drag for curves and press <kbd>Enter</kbd> to finish.
3. **Resize the design.** Open **Layers → Resize to…** and choose several formats. One undo reverses the whole batch. On a phone, find Resize in **Workspace**.
4. **Take it with you.** Choose **Save .calqo file** to keep the original photos, masks and saved edits together.

## Work with other design apps

- **File → Open design file** turns an SVG, a PDF, a Photoshop file or a
  PDF-compatible Illustrator file into a new project. **Add design file to
  artboard** adds it to the current artboard as one group. You can also drop a PDF, Photoshop or
  Illustrator file on the canvas.
- Before anything is added, Calqo compares the result with the original and
  lists what stayed editable, changed, became a picture or was left out.
- **File → Export for editing** writes SVG or vector PDF with live text or
  outlines, or a layered PSD. Text in a PSD is saved as pixels.
- **Figma** works through a [small plugin](plugins/figma/README.md) that you install
  yourself. Frames, components and variables travel both ways as files, and Calqo can
  bring over only what changed since the last time.
- **Illustrator** has a [script](plugins/illustrator/README.md) that rebuilds a design as
  editable objects. It is a prototype and has not been tried in Illustrator yet.

This works on the web, on Mac and offline. [What survives, and the limits
→](docs/interchange.md)

## Themes and templates

- **Object → Design theme**, or the Style tab, gives a finished design a new look:
  16 themes, light and dark, with **Shuffle colors** and a live preview of your own
  design. It never touches photos, logos or locked layers, and colors linked to
  your brand stay.
- **Animation theme** moves each layer by its role: **Calm**, **Snap**, **Bounce**,
  **Editorial**, **Cinematic**, **Cascade**, **Float** or **Crossing**. **Duration**
  makes any of them faster or slower. Scenes last long enough to read, and motion you set by hand stays
  unless you say otherwise.
- Each is one undo. **Edit as my theme** saves your own version to the Library,
  where you can share it as a file. Brand profiles with colors appear as themes too.
- Calqo works out whether a layer is a headline, supporting text, a photo, a logo, a
  button or a background. Correct it under **Role** in the inspector.
- Find a template by purpose, format, style or motion. Hover or focus an animated one
  to see it move, or show them all in your brand colors.

Theme fonts are built in, so this works offline, on the web and on Mac.

## Campaigns

- **File → Campaign** makes many posts from one design. Paste rows from a spreadsheet
  or open a CSV file, choose which column fills which text, image or QR code, and pick
  the formats. A column can hold one language, so each post carries its translations.
- Check three posts and every gap before anything is made. The sheet then shows all
  posts side by side, filtered by warnings, changes made by hand or posts out of date.
- Change the design or the table later and review what that does to each post. Text,
  crops and positions you changed by hand stay, and you can lock them.
- Export with names such as `{locale}/{product}-{format}`. You can stop and carry on
  later: Calqo exports only what is missing, failed or out of date, and adds a list of
  files to each ZIP.

A project holds up to 100 artboards, campaign posts included.

## Everyday shortcuts

- Press <kbd>⌘K</kbd> to find commands, layers, artboards, templates and settings, in
  English or French. When a command is unavailable, it says why.
- **QR code**, in ⌘K or the canvas right-click menu, draws a code for a link, text or
  contact details, offline. The review warns when it is too small, too pale or covered.
- **File → Media and fonts** finds missing files in a folder and replaces an image or
  font everywhere, after showing which artboards and line breaks change.
- **Paste part of style**, in ⌘K, pastes only the fill, stroke, effects, type or photo
  adjustments of a copied layer.
- **My brushes**, in the brush settings, keeps named brushes on this device and shares them as a file.

## Photo tools

Select a photo to adjust exposure, curves, color bands and LUTs, change its blend
mode, or add shadows and glows. **Retouch image** opens the healing and clone brushes.
These tools run on your device and work offline.

Automatic background removal and object erasing need a model. Install the
open-source U²-Netp and MI-GAN packs once under **Settings → AI → Image models**
to use them offline, or choose an API provider with your own key. Manual
background removal needs neither.

> [!NOTE]
> Calqo is tested mainly in desktop Chrome and on Apple Silicon. Installing the
> web app to your home screen is experimental. Phones show every design, but
> some tools, such as the pen and Animate mode, need a larger screen. The
> [roadmap](docs/plan.md) lists open checks.

## Drawing and selection

Set **Stabilization** in the brush settings to smooth shaky strokes; corners
and stroke ends stay where you drew them. Shape tools show the size as you
drag: hold ⇧ to keep proportions, ⌥ to draw from the centre or ⌘ to pause
snapping. Drag the handles on a rectangle, polygon or star to round corners
or change sides and star depth. Hover a boolean button to preview its result.

Hovering outlines what a click would select. ⌥-click cycles through
overlapping layers, and ⌘-click selects a layer inside a group. Drag on
empty canvas to select: ⇧ adds, ⌥ removes, and ⌘ picks only layers fully
inside. Press Escape to cancel a selection drag, a move or a handle drag.

## Typography and layout

Select words in a text layer, on the canvas or in the inspector, and press
⌘B, ⌘I or ⌘U, or use the small toolbar, to bold, italicise, underline,
recolour or track just that range. Each language keeps its own emphasis, and
edits move it along with the text. Under **Spacing and alignment**, set
paragraph spacing, per-pair kerning, **Balanced lines** for headlines and
**Optical alignment** to hang quotes and punctuation.

Select a few layers and choose **More options → Add auto layout** to stack them with a
fixed gap and padding. Text grows with its copy, so a longer translation
pushes the button below it down instead of overlapping it, and Magic Resize
keeps the stack. Save a layer's type as a **Typography style** to link other
layers to it; updating the style previews every affected layer first. Turn on
column and baseline guides under **Guides**, and **Spacing suggestions**
to find lone last words and almost-even gaps.

## Components and brand variables

Select a group, or a few layers, and choose **Create component**. That group
becomes the main: edit it and every copy follows. In a copy you can change
text, images, colours and visibility, so each language keeps its own call to
action. Everything else stays in sync, and **Protect in instances** locks a
part completely. **Reset overrides** and **Detach** are one click away.

The **Library** tab keeps components, images and templates for every project
on this device. Inserting a component copies it into the project, so the file
opens anywhere. When you publish a new version, other projects show an update
and change only if you accept it. Their localized text survives the update.

Under **Style ▸ Variables**, name colours and spacing, link fills, text,
gaps and padding to them, and preview a change on the canvas before it
applies. A brand profile can hold the same variables and text styles, and
projects take them on by name.

## Review before you export

Click **Review** in the status bar to check every format and language at
once. Calqo flags text cut off by its box, missing translations, missing
files, images enlarged past their resolution, overlapping text, low
contrast, text that drifts from its linked style and text under a
platform's interface. For animations it checks that each line stays on
screen long enough to read and that the loop does not jump. **Show layer** opens the right format, language and layer. Overlaps and other
warnings you meant can be marked as intended; things that must be fixed
cannot. The checks run on your device and work offline.

**Platforms** (or **Guides** in the inspector) shows feed crops, interface zones and a safe area for
Instagram, TikTok, YouTube and others. These guides are approximate and stay
in the editor; they never appear in exports. **Formats** encodes the artboard
in several formats so you can compare file size and quality side by side.

**AI critique** is optional. Calqo shows exactly what it would send, a text
description of the artboard and, if you allow it, a small preview image,
before anything leaves your device. You apply suggestions one at a time, and
each can be undone.

## Animate mode

Switch from **Design** to **Animate** and select a layer.
Combine an entrance, an emphasis and an exit, or use pose keyframes for
more control. Scrub the preview, then export locally to MP4, GIF,
animated WebP, animated PNG or self-contained animated HTML. Several boards, languages
and formats go in one queue, which goes on after a restart. On a phone, the timeline is
not available.

Expand the timeline to see every layer on one playhead. Drag or nudge
timing, stagger several layers, loop a range and check the loop seam.
Keyframed layers show their motion path on the canvas, and each segment can
have its own easing. Copy motion between layers or save it as a preset on
this device. Before exporting, Calqo warns you when a format would lose
motion.

<details>
<summary><strong>Motion presets, limits and video encoding</strong></summary>

| Slot | Presets |
| --- | --- |
| Enter | Fade, slide, pop, rise, wipe, blur, typewriter, word rise |
| Emphasis | Pulse, wiggle, float |
| Exit | Fade, slide, pop, wipe, blur |

Adjust timing, direction, distance and easing without changing the static layout.
Clips run up to 60 seconds. Animated images have additional size, duration and
frame-rate limits. The export dialog shows any adjustments.

On Apple Silicon, Calqo uses VideoToolbox for hardware encoding and falls
back to WebCodecs when needed. Choose a preference in **Settings → Video encoder**.

</details>

## Optional AI tools

Start with a prompt, rewrite a caption or translate several languages at once.
Generated templates arrive as validated, editable layers. An AI edit to the
artboard can be undone in one step.

AI is off by default. Choose Apple Intelligence on Mac, Ollama, or a supported
API provider. Image generation, generative fill, expansion and upscaling use
your own API key and send the indicated content when you submit.

The Mac app stores keys in Keychain. Browser storage requires your consent.
Keys stay out of project files and backups. [Read the provider and privacy guide →](docs/Old/ai-providers.md)

## Agent drawing

Connect Codex, Claude Code, Antigravity, OpenCode or another Streamable HTTP
MCP client under **Settings → Agent drawing** in the Mac app. An agent can
inspect the open artboard, arrange editable layers, add SVG artwork, insert
generated or local images and prepare language variants. Each edit is one undo
step and returns a preview of the artboard.

The experimental server is off by default. It listens on `127.0.0.1`, requires
a pairing token and asks for in-app write approval. Keep the token private.
[Review the MCP limitations →](docs/mcp-known-limitations.md)

## Run from source

With Node.js and pnpm installed, clone the repository and start the browser editor.

```bash
git clone https://github.com/kilianvivien/calqo.git
cd calqo
pnpm install
pnpm dev
```

Open [localhost:5173](http://localhost:5173). For the macOS app, install Rust
and the Apple development tools, then run `pnpm tauri:dev`.

<details>
<summary><strong>Testing, builds and release checks</strong></summary>

```bash
pnpm release:check   # Version consistency, typecheck, lint and unit tests
pnpm build           # Production web build
pnpm e2e             # Browser tests
pnpm verify          # All three checks above
pnpm tauri:build     # macOS app and DMG with VideoToolbox
```

Browser tests use stable Google Chrome 156.0.8078.73 or later. If needed,
install it with `pnpm exec playwright install chrome`. Set `CALQO_WEBKIT=1`
to include Playwright WebKit.

The Release workflow builds a draft and checks the native encoder and
signed updater artifacts. See the [release guide](docs/releasing.md).

</details>

<details>
<summary><strong>Architecture and project structure</strong></summary>

Calqo is a React 19 + TypeScript editor rendered with Konva and packaged with
Tauri. Zustand + Immer manage editor state, Dexie stores browser projects and
blobs, Zod defines the project contract, Tailwind v4 provides the UI system,
and react-i18next keeps the app chrome localized in English and French.

The important boundaries are deliberate:

- `src/lib/schema/` is the project contract for persistence, imports, and AI.
- `src/editor/commands/` owns project mutations, history, and autosave behavior.
- `src/lib/adapters/` separates browser storage and APIs from native Tauri
  implementations.
- `src/editor/mcp/` validates and executes agent operations through the same
  command path as manual edits.
- `src/editor/export/` owns raster, SVG, HTML, ZIP, and multi-locale export.
- `src/editor/interchange/` reads and writes design files through one normalized
  representation.
- `src/editor/animation/` compiles animation presets to the keyframe IR that
  live playback and every animated exporter share.

</details>

## Scope

Calqo focuses on RGB graphics for screens. It does not aim to be a print/CMYK
tool, a realtime collaboration platform, a publishing calendar, a template
marketplace or a video editor. Animation is motion applied to a design, capped
at 60 seconds, with no audio or imported footage.

## Contributing

[Issues](https://github.com/kilianvivien/calqo/issues) and pull requests are welcome.
Check the [roadmap](docs/plan.md) for current priorities and run
`pnpm typecheck` and `pnpm test` before committing.

## License

[MIT](LICENSE) © Kilian Vivien · [Third-party notices](public/THIRD-PARTY-NOTICES.txt) · [Starter credits](public/starters/CREDITS.md)
