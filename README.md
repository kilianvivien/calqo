<p align="center">
  <img src="public/calqo-icon.png" alt="" width="96" />
</p>

<h1 align="center">Calqo</h1>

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
  &nbsp; · &nbsp; <a href="docs/roadmap-1.0.md">Roadmap</a>
</p>

<p align="center">
  <img src="public/screen.png" alt="Calqo editor showing a social graphic on the canvas alongside its layers and editing controls" width="100%" />
</p>

## One project, a whole campaign

Make a square event announcement, adapt it to a story, then switch between
English and French to check the headline. Keep the layouts and translations
together in one editable `.calqo` file. Export a ZIP with a folder for each language.

| | What you can do |
| --- | --- |
| **Design** | Start with one of 42 templates or a blank canvas. Bring your own fonts, logos, palettes, photos and SVGs. |
| **Edit photos** | Remove a background, heal a blemish, adjust curves and color, or apply one of 20 looks. The original stays intact. |
| **Draw and style type** | Use a Bézier pen, combine shapes, curve text, and fill a headline with a photo or gradient. |
| **Resize** | Turn one post into several formats at once. Review the copies, or undo the batch in one step. |
| **Localize** | Write several versions of each text layer. Change the content language independently of the editor interface. |
| **Animate** | Reveal a headline word by word, add a transition between artboards and preview the result on the canvas. |
| **Export** | Save PNG, JPEG, WebP, SVG, PDF, editable HTML, MP4 or GIF. Group artboards into a carousel and export one PDF per language. [Compare export formats →](docs/export-fidelity.md) |
| **Keep your work** | Store projects on your device, move them as open JSON files with embedded assets, or back up your whole library. |

## Starter gallery

<p align="center">
  <a href="public/starters/weekly-mood.calqo"><img width="32%" src="public/starters/thumbnails/weekly-mood.svg" alt="Weekly mood poll in lime, purple and pink" /></a>
  <a href="public/starters/music-release.calqo"><img width="32%" src="public/starters/thumbnails/music-release.svg" alt="Neon River single announcement with a vinyl record" /></a>
  <a href="public/starters/reading-list.calqo"><img width="32%" src="public/starters/thumbnails/reading-list.svg" alt="Cream and navy editorial reading list" /></a>
</p>

Pick a preview to inspect its project file, or [browse all 42 starters](public/starters/).
In Calqo, open a starter and replace the sample copy, colors and images with your own.

## Download

**[Get the latest macOS release for Apple Silicon](https://github.com/kilianvivien/calqo/releases/latest)** · [All releases](https://github.com/kilianvivien/calqo/releases)

The Mac app is ad-hoc signed and unnotarized. On first launch, macOS may
ask you to approve it under **System Settings → Privacy & Security → Open Anyway**.
Check for signed updates under **Settings → Updates**.

Every release lists its changes on the [Releases page](https://github.com/kilianvivien/calqo/releases).
To use the code on this branch before it is released, [run from source](#run-from-source).

## First steps

The welcome tour opens the first time you start Calqo. You build a small poster:
cut out the photo, style the headline, switch language, fit other formats and
export. Open it again from **Settings → General → Welcome tour**.

Then try these on your own design:

1. **Fill a headline with a photo.** Place the photo immediately above a text layer, select the photo and choose **Clip to layer below**. Switch languages to see the mask follow the words.
2. **Draw a custom shape.** Press <kbd>P</kbd> for the pen. Click for corners, drag for curves and press <kbd>Enter</kbd> to finish.
3. **Resize the design.** Open **Layers → Resize to…** and choose several formats. One undo reverses the whole batch. On a phone, find Resize in **Workspace**.
4. **Take it with you.** Choose **Save .calqo file** to keep the original photos, masks and saved edits together.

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
> [roadmap](docs/roadmap-1.0.md) lists open checks.

## Animate mode

On desktop, switch from **Design** to **Animate** and select a layer.
Combine an entrance, an emphasis and an exit, or use pose keyframes for
more control. Scrub the preview, then export locally to MP4, GIF or
self-contained animated HTML.

<details>
<summary><strong>Motion presets, limits and video encoding</strong></summary>

| Slot | Presets |
| --- | --- |
| Enter | Fade, slide, pop, rise, wipe, blur, typewriter, word rise |
| Emphasis | Pulse, wiggle, float |
| Exit | Fade, slide, pop, wipe, blur |

Adjust timing, direction, distance and easing without changing the static layout.
Clips run up to 60 seconds. GIF has additional size, duration and frame-rate
limits. The export dialog shows any adjustments.

On Apple Silicon, Calqo uses VideoToolbox for hardware encoding and falls
back to WebCodecs when needed. Choose a preference in **Settings → Video encoder**.
Phone editing is limited to static designs.

</details>

## Optional AI tools

Start with a prompt, rewrite a caption or translate several languages at once.
Generated templates arrive as validated, editable layers. An AI edit to the
artboard can be undone in one step.

AI is off by default. Choose Apple Intelligence on Mac, Ollama, or a supported
API provider. Image generation, generative fill, expansion and upscaling use
your own API key and send the indicated content when you submit.

The Mac app stores keys in Keychain. Browser storage requires your consent.
Keys stay out of project files and backups. [Read the provider and privacy guide →](docs/ai-providers.md)

## Agent drawing

Connect Codex, Claude Code, Antigravity, OpenCode or another Streamable HTTP
MCP client under **Settings → Agent drawing** in the Mac app. An agent can
inspect the open artboard, arrange editable layers, insert local images and
prepare language variants.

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
- `src/editor/animation/` compiles animation presets to the keyframe IR that
  live playback and every animated exporter share.

</details>

## Contributing

[Issues](https://github.com/kilianvivien/calqo/issues) and pull requests are welcome.
Check the [roadmap](docs/roadmap-1.0.md) for current priorities and run
`pnpm typecheck` and `pnpm test` before committing.

<details>
<summary><strong>Release history · 0.5.0 through 1.0.0</strong></summary>

### Calqo 1.0.0 — Photo, vector and type tools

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

### Calqo 0.9.4 — Editable SVG lettering

- Edit live SVG text in the layer inspector or mobile editor. Lettering on a
  curve stays on its original path, with its font settings and spacing intact.

### Calqo 0.9.3 — Layered SVG import

- Import embedded photos and separable vector groups as individual layers,
  preserving placement and stacking. Undo the whole import in one step.
- SVG tints carry through from the canvas to PNG, SVG, and editable HTML
  exports.

### Calqo 0.9.2 — Crisper window controls

- **Traffic lights:** in Light theme on a Mac set to Dark Mode, the window's
  close, minimise and zoom buttons now use their light-mode look instead of
  dark-mode rims that faded into the title bar.

### Calqo 0.9.1 — Newer AI models

- **New default models:** Gemini `gemini-4-hydrogen`, OpenAI `gpt-6.2-sol` and
  Mistral `mistral-large-4`. Settings you never changed move to the new
  defaults, and retired OpenAI models are replaced automatically.
- **Model picker:** each provider now lists built-in suggestions before the
  live model list loads.
- **Claude:** refusal fallbacks cover Fable 5.2 and Mythos 5.2.
- **Dependencies refreshed**, including the Anthropic SDK 1.x and i18next 27.

### Calqo 0.9.0 — AI that edits, not just drafts

- **Edit with AI:** describe a change and the model adjusts the current
  artboard. The result is one undo step, and nothing is applied if any part of
  the answer is invalid.
- **Copy tools:** shorten, rephrase, change tone or proofread a text layer, per
  language.
- **Translate several languages at once**, with a second pass that shortens
  text that no longer fits its box.
- **More providers and newer models:** Anthropic Claude and OpenAI join Gemini,
  Mistral, OpenRouter, Ollama and Apple Intelligence. The Model field can load
  the provider's live model list.
- **Sturdier requests:** replies are streamed, slow reasoning models are no
  longer cut off at 45 seconds, and any request can be cancelled.
- **Better first drafts:** prompt-a-template sends your style sample as an
  image to models that accept one, and can use gradients, groups and shadows.

See [AI providers: setup and privacy](docs/ai-providers.md).

### Calqo 0.8.0 — Apple Intelligence on device

- Use Apple Intelligence as an AI provider in the macOS app: prompt-a-template,
  translation, and AI graphics run on the local AFM 3 system model, with no API
  key and nothing leaving the Mac.
- Calqo checks eligibility before offering it, manages the `fm serve` process
  for you, talks to it over loopback only, and shuts it down on exit.
- Setup guidance is bilingual and specific: it names the missing requirement —
  macOS 27, an eligible Apple silicon Mac, Apple Intelligence turned on, or the
  one-time `sudo fm license` — instead of failing silently.
- The provider has its own on/off switch that is remembered between launches,
  and requests can be cancelled mid-flight.

Apple Intelligence is macOS-only; the browser build and other providers are
unchanged.

### Calqo 0.7.2 — macOS SDK refresh

- Build with the selected Xcode's macOS SDK, requiring SDK 27 or newer.
- Keep minimum macOS 11.0 and the native window controls.
- Verify the linked SDK and deployment target in release artifacts.

### Calqo 0.7.1 — Titlebar alignment and AI provider cleanup

- Center the macOS window traffic lights with the toolbar icons.
- Remove the offline demo AI provider; saved demo selections fall back to AI off
  without losing other provider settings.

### Calqo 0.7.0 — Safer saves and portable projects

- Serialized browser and native saves protect newer edits; failed saves keep
  the project open with retry and portable-copy recovery.
- Portable imports validate asset types, reject remote references, clone asset
  identities, and enforce document limits. SVG imports share a hardened sanitizer.
- Export checks distinguish clipping from text overflow, inspect content locales,
  link to problem layers, and enforce safe raster dimensions.
- AI setup makes offline demo mode explicit and explains incomplete provider
  configuration. Desktop credentials move to macOS Keychain.
- Starter search, format filters, previews, keyboard navigation, and localized
  mobile controls make existing workflows easier to use.
- Agents can set native artboard backgrounds on their generated projects.

macOS distribution remains Apple Silicon only and ad-hoc signed, without
notarization. Outstanding platform checks and beta gates remain documented in
[the roadmap](docs/plan.md).

### Calqo 0.6.5 — Faster, calmer agent drawing

Agent drawing now gets to the canvas sooner and wraps up more decisively.

- The first status check includes the active canvas context and points directly
  to the next useful action, avoiding routine discovery steps.
- Calqo applies each validated edit batch once and renders previews directly at
  their final bounded size, reducing duplicate work without changing undo,
  autosave, selection, or editability.
- Basic work uses a compact quick start while the complete advanced MCP guide
  remains available for animation, multilingual content, images, and effects.
- Agents are asked to describe visible progress in plain language, keep
  protocol details in the background, and stop when the requested design is
  complete instead of polishing indefinitely.

### Calqo 0.6.4 — Updates that come to you

The desktop app now keeps itself current instead of asking you to notice a new
release on GitHub.

- Calqo checks for a signed release shortly after launch and every few hours,
  and offers the update in a small prompt rather than interrupting your work.
- **Calqo ▸ Check for Updates…** runs the check on demand, and
  **Settings ▸ Updates** shows the running version, the release notes, the last
  check, and a switch for automatic checking.
- Updates download with a progress readout and install on your confirmation —
  nothing is replaced silently, and you choose when to restart.
- Every update is verified against a signing key baked into the app before it is
  installed, so a tampered download is rejected.
- `Skip this version` keeps a release you do not want out of the way without
  turning update checks off.

The browser app is unaffected: it still refreshes through its service worker.

### Calqo 0.6.3 — Your own models, findable again

Models you save from your own projects now have a home of their own instead of
disappearing into local storage.

- Saved models reach the gallery again: the library was read inside the same
  effect that loaded the bundled catalogue, so the catalogue landing cancelled
  the read and your own models never rendered.
- **My starters** is a permanent category in the model gallery, with a count of
  what it holds and guidance on how to fill it while it is still empty.
- Each saved model can be renamed, duplicated, exported as a portable `.calqo`
  file, or deleted from the gallery card.
- Phones list saved models too, alongside the bundled catalogue, with the same
  category filter and a delete action.
- Project backups now carry the saved-model library and restore it additively,
  so moving to another machine keeps your own models.

### Calqo 0.6.2 — Smoother text reveals

Long-form animated text is now practical, and its canvas preview stays stable
from the first character to the last.

- Typewriter and word-rise timing can span the full scene instead of stopping
  at four seconds, with clearer second-based controls for longer animations.
- Typewriter reveals now preserve the cadence of spaces and line breaks and
  land the final glyph exactly at the end of the configured duration.
- Word-rise keeps each word's movement crisp while using longer durations for
  a natural stagger, with smoother fading and a subtle scale lift.
- Animation previews no longer flash fully rendered text between frames.
- Invalid timing edits now surface an error instead of failing silently.

### Calqo 0.6.1 — Agents animate too

The keyframe lane is now a first-class part of the agent surface, so a
connected agent animates the same way you do.

- `setLayerMotionKeyframe` and `deleteLayerMotionKeyframe` write whole transform
  poses onto the same compact lane the Keyframes tab edits, so agent-authored
  motion stays editable by hand afterwards.
- Layer summaries now report existing animation — presets, keyframe poses, or
  raw windows — along with scene duration and clip settings, so an agent can
  refine motion instead of overwriting it blindly.
- Changing a scene's duration over MCP rescales its keyframes and custom
  windows, matching the in-app command.
- Text-reveal presets are documented for agents now that they ship.

### Calqo 0.6.0 — Simple motion, your way

Calqo's Animate mode now includes a deliberately compact keyframe editor. Pick
**Keyframes** for a layer, move the playhead, then drag, resize, or rotate the
object directly on the canvas. Calqo records the whole pose automatically and
shows it as one diamond in the existing transport — no property stack, graph
editor, or second timeline.

- Position, scale, and rotation share one easy-to-read pose.
- Start and end poses are created automatically; add or remove intermediate
  poses from the selected layer's single timeline lane.
- Clicking a diamond seeks to it, and canvas edits at any playhead create or
  update that pose.
- Keyframe edits use the same validated custom-track format as playback, MP4,
  GIF, and animated HTML export, with full undo/redo.
- Effects and keyframes stay explicit alternatives per layer, keeping the UI
  and the saved animation source of truth unambiguous.

### Calqo 0.5.0 — Calqo moves

The biggest release since the editor itself: static designs can now become
short animated clips, without leaving the app or touching a cloud renderer.

- **Animate mode.** Flip any artboard from Design to Animate, then give layers
  `enter`, `emphasis`, and `exit` presets — fade, slide, pop, rise, wipe, blur,
  pulse, wiggle, and float — with per-slot duration, delay, direction,
  distance, and easing.
- **Text reveals.** Typewriter and word-rise presets animate text
  character-by-character or word-by-word, and stay real text throughout.
- **Live playback.** A transport bar plays, pauses, restarts, and scrubs the
  clip on the real Konva canvas, so the preview is the renderer that exports.
- **Multi-scene clips.** Sequence several artboards into one clip joined by
  cut, fade, or slide transitions, up to 60 seconds total.
- **Local video export.** MP4 (H.264, with H.265 where supported) and a capped
  GIF fallback, encoded on your machine with progress, cancellation, and honest
  capability reporting. The macOS build ships a native VideoToolbox encoder and
  falls back to WebCodecs when hardware encoding is unavailable.
- **Animated HTML.** A self-contained animated HTML file, or a neutral handoff
  package a coding agent can take further.
- **Agents can animate.** The MCP surface gained validated animation
  operations — set/clear presets, custom windows, scene duration, frame rate,
  scene order, and transitions — routed through the same undoable command path
  as manual edits.

Static PNG/JPEG/WebP/SVG/HTML export behavior is unchanged, and `.calqo`
projects migrate to schema v2 automatically.

See the complete history on the
[Releases page](https://github.com/kilianvivien/calqo/releases).

</details>

## License

[MIT](LICENSE) © Kilian Vivien · [Third-party notices](public/THIRD-PARTY-NOTICES.txt) · [Starter credits](public/starters/CREDITS.md)
