<p align="center">
  <img src="public/calqo-icon.png" alt="Calqo app icon" width="128" height="128" />
</p>

<h1 align="center">Calqo</h1>

<p align="center">
  <strong>Make polished social graphics. Keep every layer editable.</strong>
</p>

<p align="center">
  The open-source, local-first visual maker for social content —<br />
  the focused 20% of Canva, without the cloud-suite weight.
</p>

<p align="center">
  <a href="https://github.com/kilianvivien/calqo/releases/latest"><strong>Download Calqo for macOS</strong></a>
  ·
  <a href="#animate-mode">Animate mode</a>
  ·
  <a href="#run-from-source">Run from source</a>
  ·
  <a href="#agent-drawing">Connect an AI agent</a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/kilianvivien/calqo?display_name=tag&style=flat-square" alt="Latest release" />
  <img src="https://img.shields.io/badge/platform-macOS%20Apple%20Silicon-111827?style=flat-square" alt="macOS Apple Silicon" />
  <img src="https://img.shields.io/github/license/kilianvivien/calqo?style=flat-square" alt="MIT license" />
</p>

<p align="center">
  <img src="public/screen.png" alt="Calqo editor with a social graphic open" width="1392" height="952" />
</p>

## Design fast. Own the result.

Calqo is built for the graphics people make every week: Instagram posts and
stories, YouTube thumbnails, LinkedIn banners, event cards, announcements,
quote cards, campaign variants, and multilingual public information.

- **A real canvas, not a form.** Arrange text, images, shapes, SVGs, lists, and
  freehand marks with layers, snapping, transforms, grouping, and undo/redo.
- **Editable all the way down.** AI templates and agent-made designs remain
  normal Calqo layers. Text stays text. Images stay replaceable. Nothing is
  flattened unless you export it that way.
- **Local by default.** Projects live on your device. The `.calqo` format is
  open JSON, validated by a versioned schema, and easy to back up or move.
- **One design, many outputs.** Keep multiple artboards and content languages
  in one project, then export individual files or organized ZIP bundles.
- **Now it moves.** Switch a finished design into Animate mode, apply
  enter/emphasis/exit presets, and export MP4, GIF, or animated HTML — rendered
  locally, no cloud renderer.
- **Focused on social work.** No publishing calendar, stock-media upsell, or
  enterprise suite to navigate around.

## What Calqo can do

| Area                 | Capabilities                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Canvas**           | Multi-select, resize, rotate, snap, align, distribute, stack, group, lock, hide, reorder, crop, and undo/redo                                    |
| **Content**          | Text, images, rectangles, ellipses, lines, arrows, polygons, pressure-sensitive brushes, lists, emoji, and reusable SVGs                         |
| **Styling**          | Gradients, patterns, masks, filters, image frames, typography presets, shadows, blend modes, stroke looks, and sticker outlines                  |
| **Formats**          | Square and portrait posts, stories, thumbnails, banners, custom sizes, and multi-artboard projects                                               |
| **Starters & brand** | 42 categorized starter models, saved personal models, palettes, fonts, logos, and glossary-aware brand profiles                                  |
| **Languages**        | Per-locale text variants inside one design, in-place AI translation, and locale-grouped exports                                                  |
| **Animation**        | Animate mode with effects or simple transform keyframes, text reveals, multi-scene clips, transitions, and live playback                         |
| **Export**           | PNG, JPEG, WebP, SVG, editable HTML, raster fallback, clipboard/share paths, batch export, and ZIP bundles                                       |
| **Video export**     | Local MP4 (H.264/H.265) and capped GIF, hardware-encoded on Apple Silicon, plus self-contained animated HTML                                     |
| **Asset safety**     | Missing-asset detection and repair, oversized-image notices, one-step downscale/relink, project backup and restore                               |
| **AI templates**     | Prompt-to-template generation that produces validated, editable Calqo project JSON instead of a flat picture                                     |
| **Agent drawing**    | A local MCP server lets Codex, Claude Code, Antigravity, OpenCode, and other agents draw directly in the live desktop app                        |
| **Touch & stylus**   | Responsive phone quick-edit UI, tablet gestures, coarse-pointer controls, long-press menus, and pressure-aware brush strokes                     |
| **Desktop**          | Native macOS menus, `.calqo` open/save, image drop and clipboard support, local font discovery, secure AI-key storage, and signed in-app updates |

## Trying the 1.0.0 candidate

Start from a template or blank artboard and drop in a photo. To fill a
headline with the photo, put the photo immediately above the text, select
the photo and choose **Clip to layer below**. Switch content languages to
check the fit. Use **P** to draw a path, drag for curves and press Enter to
finish. **Layers → Resize to…** creates several sizes in one undo step.
On a phone, find Resize in Workspace.

**Settings → Labs** still offers pro adjustments, blend modes and effects,
smart cutout, retouch, text effects, carousels and PDF. Saved edits render
with their switches off. For offline cutout and erase, install U²-Netp and
MI-GAN under **Settings → AI → Image models** before disconnecting.
Generation, generative fill, expansion and upscale require your own provider
key and send the indicated content when you submit. Review the
[AI and privacy guide](docs/ai-providers.md) and
[third-party notices](public/THIRD-PARTY-NOTICES.txt).

Use **Save .calqo file** to move an editable project. Allow space for the
original photos, masks and saved patches. The [export guide](docs/export-fidelity.md)
covers schema v3 recovery, screen PDFs and phone limits.

Run `pnpm verify` for the Chrome gate. The [1.0 roadmap](docs/roadmap-1.0.md)
tracks Safari, physical devices and the downloaded macOS build. The installed
PWA is experimental. See [GitHub Releases](https://github.com/kilianvivien/calqo/releases/latest)
for the current public version.

## Calqo 0.9.4 — Editable SVG lettering

- Edit live SVG text in the layer inspector or mobile editor. Lettering on a
  curve stays on its original path, with its font settings and spacing intact.

## Calqo 0.9.3 — Layered SVG import

- Import embedded photos and separable vector groups as individual layers,
  preserving placement and stacking. Undo the whole import in one step.
- SVG tints carry through from the canvas to PNG, SVG, and editable HTML
  exports.

## Calqo 0.9.2 — Crisper window controls

- **Traffic lights:** in Light theme on a Mac set to Dark Mode, the window's
  close, minimise and zoom buttons now use their light-mode look instead of
  dark-mode rims that faded into the title bar.

## Calqo 0.9.1 — Newer AI models

- **New default models:** Gemini `gemini-4-hydrogen`, OpenAI `gpt-6.2-sol` and
  Mistral `mistral-large-4`. Settings you never changed move to the new
  defaults, and retired OpenAI models are replaced automatically.
- **Model picker:** each provider now lists built-in suggestions before the
  live model list loads.
- **Claude:** refusal fallbacks cover Fable 5.2 and Mythos 5.2.
- **Dependencies refreshed**, including the Anthropic SDK 1.x and i18next 27.

## Calqo 0.9.0 — AI that edits, not just drafts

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

## Calqo 0.8.0 — Apple Intelligence on device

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

## Calqo 0.7.2 — macOS SDK refresh

- Build with the selected Xcode's macOS SDK, requiring SDK 27 or newer.
- Keep minimum macOS 11.0 and the native window controls.
- Verify the linked SDK and deployment target in release artifacts.

## Calqo 0.7.1 — Titlebar alignment and AI provider cleanup

- Center the macOS window traffic lights with the toolbar icons.
- Remove the offline demo AI provider; saved demo selections fall back to AI off
  without losing other provider settings.

## Calqo 0.7.0 — Safer saves and portable projects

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

## Calqo 0.6.5 — Faster, calmer agent drawing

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

## Calqo 0.6.4 — Updates that come to you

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

## Calqo 0.6.3 — Your own models, findable again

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

## Calqo 0.6.2 — Smoother text reveals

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

## Calqo 0.6.1 — Agents animate too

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

## Calqo 0.6.0 — Simple motion, your way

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

## Calqo 0.5.0 — Calqo moves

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

## Download

Download **Calqo for macOS on Apple Silicon** from the
[latest GitHub release](https://github.com/kilianvivien/calqo/releases/latest).

From 0.6.4 the app updates itself: it checks for a new signed release in the
background and offers it under **Calqo ▸ Check for Updates…** and
**Settings ▸ Updates**. Nothing installs without your confirmation.

The current desktop build is ad-hoc signed, not Developer ID signed or
notarized. On first launch, macOS Gatekeeper may require you to approve Calqo
in **System Settings → Privacy & Security → Open Anyway**.

This source tree contains the 1.0.0 release candidate. The download link
points to the latest published build. Keep a backup before trying the candidate.

## Animate mode

Animation is an extra layer on top of a finished design, not a separate
document. Switch the editor from **Design** to **Animate**, select a layer, and
give it up to three preset slots:

| Slot         | Presets                                                   |
| ------------ | --------------------------------------------------------- |
| **Enter**    | Fade, slide, pop, rise, wipe, blur, typewriter, word rise |
| **Emphasis** | Pulse, wiggle, float                                      |
| **Exit**     | Fade, slide, pop, wipe, blur                              |

Each slot takes a duration, delay, direction, distance, and easing (including
overshoot and bounce). The transport bar plays and scrubs the result on the
real canvas.

A few properties worth knowing:

- **Your design is never rewritten.** Animation runs on a transient wrapper
  node: offsets are additive, scale is multiplicative, and document geometry
  stays exactly as you left it. Turning animation off restores the static
  design bit-for-bit.
- **Presets are the document.** Calqo stores the preset, not baked keyframes,
  and compiles it to a keyframe IR on demand — so files stay small, portable,
  and re-editable.
- **One renderer.** Live playback, MP4, and GIF all render through the same
  Konva path, so the preview matches the export. Animated HTML is a separate
  target and reports its own fidelity limits.

Export from the same dialog as everything else. MP4 and GIF appear once the
active artboard has animation; GIF is capped in duration, size, and frame rate
to keep files and memory sane, and the dialog explains any adjustment it makes.

The macOS app encodes MP4 with a native VideoToolbox (Apple Silicon hardware)
encoder, and falls back to the in-WebView WebCodecs encoder when that is
unavailable. **Settings → Video encoder** lets you pin the choice — _Automatic_
(default), _Hardware_, or _WebCodecs_ — which is useful for comparing output or
working around a driver issue. A preference never causes a failed export; if the
preferred backend can't start, Calqo falls back.

## Agent drawing

Calqo's desktop app can expose an opt-in MCP server on loopback so a coding
agent can work on the document you have open.

An agent can:

- inspect the active project, artboard, layers, palette, selection, and revision;
- add, update, delete, reorder, group, and ungroup editable layers;
- manage content locales and create multi-language variants;
- apply a batch as one undo step and receive a fresh preview immediately;
- generate or download a raster image, save it locally, and insert it with
  `calqo_insert_image` using its absolute file path.

Enable it under **Settings → Agent drawing**. Calqo includes one-click setup for
Codex, Claude Code, Antigravity, and OpenCode, plus connection details for any
Streamable HTTP MCP client.

The server is off by default, bound to `127.0.0.1`, protected by a pairing
token, and gated by in-app write approval. The token grants access to local
processes that possess it, so treat it as a local secret and regenerate it if
it is ever exposed.

## AI without lock-in

Calqo uses AI for jobs where the result stays editable:

1. **Prompt to editable template:** the provider returns Calqo project JSON,
   which is validated before it reaches the editor.
2. **Edit with AI:** describe a change and the model proposes command-level
   operations on the current artboard, applied as one undo step or not at all.
3. **Rewrite copy:** shorten, rephrase or proofread a text layer in place.
4. **Translate content in place:** one or several languages per pass, while
   the design, geometry, and source language remain intact.

AI is off until you configure a provider. Apple Intelligence (macOS app),
Ollama/local models, Google Gemini, Anthropic Claude, OpenAI, Mistral,
OpenRouter, and custom OpenAI-compatible endpoints are supported. The model
field can load the provider's live model list, so newer models work without a
Calqo update, and replies are streamed so slower reasoning models are not cut
off.

Browser keys are persisted only after explicit opt-in. The macOS app stores
provider keys in the Keychain. Keys are never written into `.calqo` projects or
app backups. See [AI providers: setup and privacy](docs/ai-providers.md) for
what each feature sends and where.

## Run from source

Calqo uses Node.js, Rust, and `pnpm`.

```bash
pnpm install
pnpm dev         # browser app at http://localhost:5173
pnpm tauri:dev   # macOS desktop shell
```

Useful checks and builds:

```bash
pnpm typecheck
pnpm test
pnpm lint
pnpm build
pnpm e2e
pnpm tauri:build     # macOS .app and .dmg, with the native VideoToolbox encoder
pnpm tauri:build:mac # alias of the same release build
pnpm version:check   # package.json, tauri.conf.json, and Cargo.toml agree
pnpm release:check   # the pre-tag gate: version + typecheck + lint + test
```

Both build scripts pass `--features video-toolbox`, so a plain `pnpm tauri:build`
now produces a release-quality macOS bundle with the native encoder compiled in.
The Cargo feature itself stays off by default: its AVFoundation FFI is
`#[cfg(target_os = "macos")]` and its dependencies are target-gated, so the crate
still builds on non-macOS hosts, where that FFI cannot compile. Use
`pnpm tauri -- build` if you ever want a bundle without the native encoder.

Releases are cut by the **Release** GitHub Actions workflow on an Apple Silicon
runner: it builds, signs the updater artifacts, publishes a draft release, and
refuses to finish if the native encoder or the update signature is missing. The
test suite deliberately stays out of CI — run `pnpm release:check` before
tagging instead.
`pnpm tauri:build:release` does the same signed build locally (it needs the
signing key in the environment). See
[docs/releasing.md](docs/releasing.md) for the signing-key setup and the
release routine.

## Architecture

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

## Current scope

Calqo deliberately focuses on RGB social graphics. It does not currently offer
print/CMYK production, realtime multiplayer, a hosted publishing calendar, or a
template marketplace.

Animation is motion applied to a static design, not a video editor. Calqo offers
presets and one compact whole-pose keyframe lane for the selected layer; there
is no property timeline or graph editor, audio track, or imported video/GIF
footage. Clips are capped at 60 seconds. Animate mode is desktop-only — the
phone layout stays a static quick-editor.

The packaged release is currently Apple Silicon only. SVG and editable HTML
exports report fidelity limits for effects that cannot be represented exactly;
use raster export when pixel-perfect rendering matters.

## Contributing

Issues and pull requests are welcome. Before committing, run:

```bash
pnpm typecheck
pnpm test
```

Product direction and implementation status live under [`docs/`](docs/).

## License

[MIT](LICENSE) © Kilian Vivien

## Playwright browser requirement

Browser tests use the installed stable Google Chrome (`channel: "chrome"`),
version **156.0.8078.73 or later**, instead of Playwright's older bundled Chromium.
Keep Chrome up to date. On a new machine, install stable Google Chrome before
running the tests. Install command: `pnpm exec playwright install chrome`.
