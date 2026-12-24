# Calqo plugin for Figma

Moves frames between Figma and Calqo as files. It needs no account or token and
has no network access.

## Install

You need the Figma desktop app, because only it can load a plugin from your disk.

1. In the Calqo repository, run `pnpm install`, then `pnpm figma:build`.
2. In Figma, open a design file and choose **Plugins → Development → Import plugin
   from manifest…**
3. Pick `plugins/figma/manifest.json`.

Run the build again after an update. Figma then uses the new version.

## Use

- **Figma to Calqo:** select frames, run the plugin and choose **Save for Calqo**.
  In Calqo, open the file with **File → Open design file**.
- **Calqo to Figma:** choose **File → Export for editing → Figma**. In the plugin,
  choose **Open a file from Calqo**. The design appears on a new page.
- **Again:** save the frames once more and open the file in the same Calqo project.
  Choose **Update the artboard** to bring over only what changed.

[What survives, and the limits](../../docs/interchange.md#figma)

## Code

| File                       | Runs in             | Does                       |
| -------------------------- | ------------------- | -------------------------- |
| `src/main.ts`              | Figma's sandbox     | Talks to the window        |
| `src/read.ts`              | Figma's sandbox     | Figma nodes to the package |
| `src/build.ts`             | Figma's sandbox     | The package to a new page  |
| `src/ui.ts`, `src/pack.ts` | The plugin's window | Files, checks and hashes   |

The package format is in `src/editor/figma/format.ts`. The sandbox has no DOM, so
`read.ts` and `build.ts` import only types from it.
