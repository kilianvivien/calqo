# Calqo companion for Illustrator

> **Prototype.** Tested only with a stand-in for Illustrator, never in the real
> app. Try it on a copy of your file.

One script that moves artboards between Illustrator and Calqo as files. It needs
no installation, account or network, and never saves your Illustrator document.

## Use

In Illustrator, choose **File → Scripts → Other Script…** and pick
[`Calqo.jsx`](Calqo.jsx).

- **Illustrator to Calqo:** choose **Save for Calqo…** and select artboards. In
  Calqo, open the file with **File → Open design file**. It always opens as a copy.
- **Calqo to Illustrator:** in Calqo, choose **File → Export for editing → Figma**.
  Both apps use the same package. In the script, choose **Open a file from Calqo…**,
  then save with Illustrator's own **File → Save As**.
- **Again:** export the design once more and open it while its Illustrator document
  is in front. The script replaces the artboard it made before. It asks first if you
  changed that artboard in Illustrator.

To keep the script in the menu, put it in Illustrator's `Presets/<language>/Scripts`
folder and restart. To update, replace the file.

## What survives

| | To Illustrator | To Calqo |
| --- | --- | --- |
| Paths, compound paths, winding rules | Editable | Editable |
| Fills, outlines, dashes | Editable. Outlines run along the middle of the edge. | Editable, in sRGB |
| Linear and radial gradients | Editable | Editable |
| Text with mixed styles | Live. Lines may sit slightly higher or lower. | Live. Gradient letters become one color. |
| Clipping paths | Clip groups | Clip masks |
| Pictures | Embedded PNG and JPEG | Drawn at twice their size |
| Groups, names, opacity, blend modes | The same | The same |
| Shadows, blurs | Left out and listed | Not visible to scripts, so compare with the original |
| Meshes, symbols, charts, patterns, text on a path | — | A picture |
| Components and variables | Plain groups and colors | — |

## To check in Illustrator

The script assumes these, and only the real app can confirm them:

1. Where Illustrator first puts a gradient, and how that follows a transform.
2. The height of the first line of text.
3. Transparent captures of single objects.
4. Time for large pictures, because the script computes a checksum of each.
5. The oldest version that runs it. It uses only ECMAScript 3 and calls listed in the
   type definitions for Illustrator 2022.

## Code

The package format is in `src/editor/figma/format.ts`. Tests are in
`src/tests/unit/illustrator.test.ts` and `e2e/illustrator.spec.ts`, with the
stand-in in `src/tests/fixtures/fakeIllustrator.ts`. Lint keeps the script to
ECMAScript 3 and refuses chained `? :`, which Illustrator evaluates in the wrong
order.
