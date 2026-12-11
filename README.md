<p align="center">
  <img src="public/calqo-icon.png" alt="Calqo app icon" width="128" height="128" />
</p>

<h1 align="center">Calqo</h1>

<p align="center">
  <strong>Make polished social graphics. Keep every layer editable.</strong>
</p>

<p align="center">
  The open-source, local-first visual maker for social content.<br />
  Canva's speed, your files on your own disk, no account and no subscription.
</p>

<p align="center">
  <a href="https://github.com/kilianvivien/calqo/releases/latest"><strong>Download for macOS</strong></a>
  ·
  <a href="#key-features">Features</a>
  ·
  <a href="#road-to-10">Road to 1.0</a>
  ·
  <a href="#run-from-source">Run from source</a>
</p>

<p align="center">
  <img src="https://img.shields.io/github/v/release/kilianvivien/calqo?display_name=tag&style=flat-square" alt="Latest release" />
  <img src="https://img.shields.io/badge/platform-macOS%20Apple%20Silicon%20%7C%20Browser-111827?style=flat-square" alt="macOS Apple Silicon and browser" />
  <img src="https://img.shields.io/badge/status-public%20alpha-f59e0b?style=flat-square" alt="Public alpha" />
  <img src="https://img.shields.io/github/license/kilianvivien/calqo?style=flat-square" alt="MIT license" />
</p>

<p align="center">
  <img src="public/screen.png" alt="Calqo editor with a social graphic open" width="1392" height="952" />
</p>

Calqo is built for the graphics people make every week: Instagram posts and
stories, YouTube thumbnails, LinkedIn banners, event cards, quote cards,
campaign variants and multilingual public information. It is the focused 20%
of Canva, without the cloud-suite weight.

## Key features

### Editable all the way down

AI templates, agent-made designs and imported SVGs all become normal Calqo
layers. Text stays text, images stay replaceable, and nothing is flattened
unless you export it that way.

### Local by default

Projects live on your device. The `.calqo` format is open JSON, validated by a
versioned schema, and easy to back up, move or diff. AI is off until you turn
it on, and API keys never enter project files or backups.

### One design, many languages

Keep per-locale text variants inside a single design. Translate in place, with
a second pass that shortens text that no longer fits, then export
locale-grouped ZIP bundles.

### AI that edits, not just drafts

- **Prompt to template:** the model returns Calqo project JSON, validated
  before it reaches the canvas.
- **Edit with AI:** describe a change; it lands as one undo step or not at all.
- **Rewrite copy:** shorten, rephrase, change tone or proofread a text layer.

It works with Apple Intelligence on device, Ollama, Gemini, Claude, OpenAI,
Mistral, OpenRouter, or any OpenAI-compatible endpoint.
[What each feature sends, and where](docs/ai-providers.md).

### Your design, in motion

Switch any artboard to **Animate**: enter, emphasis and exit presets,
typewriter and word-rise text reveals, a compact keyframe lane and multi-scene
clips. Export MP4, GIF or animated HTML, rendered locally with hardware
encoding on Apple Silicon.

### Bring your own agent

An opt-in local MCP server lets Codex, Claude Code, Antigravity, OpenCode and
other agents draw in the live desktop app. Every agent change goes through the
same validated, undoable command path as your own edits.

## Everything in the box

| Area                 | Capabilities                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| **Canvas**           | Multi-select, resize, rotate, snap, align, distribute, group, lock, hide, reorder, crop, undo/redo            |
| **Content**          | Text, images, shapes, lines, arrows, polygons, pressure-sensitive brushes, lists, emoji, layered SVG import   |
| **Styling**          | Gradients, patterns, masks, filters, image frames, typography presets, shadows, blend modes, sticker outlines |
| **Formats**          | Posts, stories, thumbnails, banners, custom sizes and multi-artboard projects                                 |
| **Starters & brand** | 42 starter models, your own saved models, palettes, fonts, logos and glossary-aware brand profiles            |
| **Export**           | PNG, JPEG, WebP, SVG, editable HTML, MP4, GIF, animated HTML, batch and ZIP bundles                           |
| **Reliability**      | Safe save recovery, missing-asset repair, portable imports, project backup and restore                        |
| **Touch & stylus**   | Phone quick-edit UI, tablet gestures, long-press menus, pressure-aware strokes                                |
| **Desktop**          | Native macOS menus, `.calqo` open/save, local font discovery, Keychain-stored keys, signed in-app updates     |

## Road to 1.0

Calqo 1.0 grows from a social-post maker into an **open, local-first Canva
alternative with real photo and vector tools**. It will ship as one release.
Development happens on the
[`roadmap-1.0.0`](https://github.com/kilianvivien/calqo/tree/roadmap-1.0.0)
branch, where each feature sits behind a **Settings ▸ Labs** switch while it is
tested.

| Canva has                        | Calqo 1.0 goes further with                                                       |
| -------------------------------- | --------------------------------------------------------------------------------- |
| Background remover, Magic Eraser | Open-source models you download only if you want them, then run offline on device |
| Photo filters                    | Curves, HSL, LUTs and non-destructive layer masks                                 |
| Text effects, curved text        | Real Bézier paths, boolean operations, text on any path                           |
| Magic Resize                     | Resize that reflows multilingual content per locale                               |
| Carousels, PDF download          | A portable `.calqo` file and editable SVG/HTML export                             |

| Feature                   | What it brings                                                                  | Status        |
| ------------------------- | ------------------------------------------------------------------------------- | ------------- |
| **Pro adjustments**       | Exposure, temperature, curves, HSL, vignette, grain, 20 looks, LUT import       | 🧪 In testing |
| **Blend modes & effects** | All 16 blend modes, stacked shadows and glows, overlays, reusable styles        | 🧪 In testing |
| **Masks & clipping**      | Gradient, shape and brush masks on any layer; photo inside headline text        | 🧪 In testing |
| **Smart cutout**          | On-device background removal with a refine brush, or your own API key           | 🧪 In testing |
| **Retouch & erase**       | Spot heal, clone stamp, object erase; generative fill through your API key      | 🧪 In testing |
| **Pen & paths**           | Bézier pen, node editing, boolean operations, text and shapes to paths          | 🧪 In testing |
| **Text effects**          | Curved and warped text, gradient and image fills, multiple strokes, highlights  | Planned       |
| **Magic resize**          | One design into many formats, with per-locale fit checks and a review grid      | Planned       |
| **Carousels & PDF**       | Ordered pages, continuous backgrounds, multi-page PDF per locale                | Planned       |
| **AI imaging**            | Image generation, canvas expansion, upscale; AI and agents learn every new tool | Planned       |
| **Release candidate**     | Labs switches removed, schema v3 frozen, performance and accessibility passes   | Planned       |

Every edit stays non-destructive: originals are never overwritten, and older
projects open unchanged. Manual tools never need a model. Local models are
small, permissively licensed (Apache-2.0, MIT or BSD) and never bundled.

**Done means**, offline and without an account, you can remove a photo's
background, erase a distraction, put the photo inside headline text, draw a
logo with the pen, resize the post to every format in two languages, and
export it as a 10-page carousel PDF.

The full plan, decisions and open questions live in
[the 1.0 roadmap](https://github.com/kilianvivien/calqo/blob/roadmap-1.0.0/docs/roadmap-1.0.md). Release notes for each version are
on the [Releases page](https://github.com/kilianvivien/calqo/releases).

## Download

Get **Calqo for macOS on Apple Silicon** from the
[latest release](https://github.com/kilianvivien/calqo/releases/latest). The
app checks for signed updates in the background and installs them only when
you confirm.

The build is ad-hoc signed and not notarized. On first launch, open
**System Settings ▸ Privacy & Security** and choose **Open Anyway**.

Calqo is a public alpha. It is useful today, but project compatibility and
experimental features may still change before 1.0.

## Agent drawing

Enable **Settings ▸ Agent drawing** to expose an MCP server on loopback. Calqo
offers one-click setup for Codex, Claude Code, Antigravity and OpenCode, plus
connection details for any Streamable HTTP MCP client.

An agent can inspect the open project, add and edit layers, manage content
locales, animate, insert images, and apply each batch as one undo step with a
fresh preview.

The server is off by default, bound to `127.0.0.1`, protected by a pairing
token and gated by in-app write approval. Treat the token as a local secret and
regenerate it if it is ever exposed.

## Run from source

Calqo uses Node.js, Rust and `pnpm`.

```bash
pnpm install
pnpm dev         # browser app at http://localhost:5173
pnpm tauri:dev   # macOS desktop shell
```

```bash
pnpm typecheck
pnpm test
pnpm lint
pnpm e2e             # needs stable Google Chrome 156.0.8078.73 or later
pnpm build
pnpm tauri:build     # macOS .app and .dmg with the native VideoToolbox encoder
pnpm release:check   # version + typecheck + lint + test, before tagging
```

Browser tests run on the installed stable Chrome rather than Playwright's
bundled Chromium. Install it with `pnpm exec playwright install chrome`.

Releases are built and signed on Apple Silicon; see
[docs/releasing.md](docs/releasing.md).

## Architecture

React 19 and TypeScript, rendered with Konva and packaged with Tauri. Zustand
and Immer hold editor state, Dexie stores browser projects, Zod defines the
project contract, Tailwind v4 drives the Liquid Glass UI, and react-i18next
localizes the app in English and French.

| Path                    | Role                                                                |
| ----------------------- | ------------------------------------------------------------------- |
| `src/lib/schema/`       | The project contract for persistence, imports and AI                |
| `src/editor/commands/`  | Every project mutation, history and autosave                        |
| `src/lib/adapters/`     | Browser and native implementations behind one API                   |
| `src/editor/mcp/`       | Agent operations, validated and run through the command path        |
| `src/editor/export/`    | Raster, SVG, HTML, video, ZIP and multi-locale export               |
| `src/editor/animation/` | Animation presets compiled to the keyframe IR every exporter shares |

## Scope

Calqo focuses on RGB graphics for screens. It does not aim to be a print/CMYK
tool, a realtime collaboration platform, a publishing calendar, a template
marketplace or a video editor. Animation is motion applied to a design, capped
at 60 seconds, with no audio or imported footage.

## Contributing

Issues and pull requests are welcome. Run `pnpm typecheck` and `pnpm test`
before committing. Product direction and implementation status live under
[`docs/`](docs/).

## License

[MIT](LICENSE) © Kilian Vivien
