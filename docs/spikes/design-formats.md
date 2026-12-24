# Spike: more design formats

**Status:** Decided 2026-12-24, checks in the real apps open · **Feeds:** 1.3.0
phase 10 · **Plan:** [phase 10](../plan-1.3.0.md#phase-10--illustrator-sketch-and-research)

## Question

Which formats should Calqo read or write next, beyond SVG, PDF, Photoshop and the
Figma package? A format is offered only after a real round trip in its own app.

## Result

| Rank | Format | Verdict | Why |
| --- | --- | --- | --- |
| 1 | Sketch | Written, hidden until checked in Sketch | Published schema, everything stays editable |
| 2 | Illustrator, through a script | Prototype, to be tried in Illustrator | Illustrator itself writes the AI file |
| 3 | PSB | Reading works. Do not write it. | Same reader as PSD. Calqo's canvas is far below the size that needs PSB. |
| 4 | OpenRaster | Feasible, wait for requests | Small and open, but holds only pixels. Krita reads PSD too. |
| 5 | Print PDF | Separate project | Needs CMYK color management, not another file writer |
| — | Standalone AI | No | No public format. Never rename a PDF to `.ai`. |
| — | Standalone FIG | No | No supported format contract |

There is **no count of user requests**: Calqo collects no usage data and has no request
list. The order follows editable coverage, cost and maintenance risk only.

| Format | Stays editable | Cost | Maintenance risk |
| --- | --- | --- | --- |
| Sketch | Shapes, text, symbols, colors, masks | Done | Medium. The schema trails the app. |
| Illustrator script | Shapes, text, gradients, clips | Prototype done | Medium. Adobe is moving extensions to UXP. |
| OpenRaster | Nothing. Pixel layers only. | Small | Low |
| Print PDF | As today's PDF | Large | High. Profiles, proofing and printer rules. |

## Sketch

- The [public schema](https://developer.sketch.com/file-format/) 6.5.0 covers file
  versions 121 to 146. Sketch's own [converter](https://github.com/sketch-hq/fig2sketch)
  0.8.0 writes 196. Calqo reads **91 to 196** and writes **146**, the newest that can be
  checked against a schema.
- Artboards became [frames](https://developer.sketch.com/plugins/updates/new-in-sketch-20251)
  in Sketch 2025.1. Calqo reads both and writes artboards, which newer versions convert.
- **Measured:** 262 files (versions 91 to 112) from public npm packages, drawn by Calqo
  and compared with the preview that Sketch stored in each. None failed. The median
  difference is under 0.01% of the drawn area and the largest is 0.3%. These are icons:
  paths, holes and boolean shapes. They have almost no text, gradients, symbols or masks.
- Those, and versions from 113, are tested only with files made by hand and Calqo's own
  exports.

## Illustrator

- An `.ai` file with **Create PDF Compatible File** holds a PDF, which Calqo opens.
  Without it there is no public description of the content. Calqo then explains which
  option to turn on.
- The [companion](../../plugins/illustrator/README.md) is an ExtendScript file, so it
  needs no installation. It uses the package of the Figma plugin.
- Reports say that a UXP beta for Illustrator is due in 2027 and that CEP panels end in
  2029, while scripts continue
  ([1](https://mapsoft.com/posts/illustrator-uxp-status.html),
  [2](https://note.com/ds_scripts_lab/n/nd6a27f0b887e)). Neither source is Adobe, so
  check again before building a panel.

## FIG

Figma documents no format for `.fig` files. Independent write-ups describe it as an
internal format that changes without notice
([1](https://madebyevan.com/figma/fig-file-parser/),
[2](https://grida.co/docs/wg/feat-fig/)). The two conditions are a supported contract and
a file that Figma opens again. The first is not met. The plugin stays the way in and out.

## PSB

PSB is PSD with larger length fields, up to
[300,000 pixels](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) on a side.
A unit test reads the same layers from both. Calqo's limits for file size and pixels
still apply. GIMP 2.10.36 refuses the file ("Unsupported file format version: 2"), so a
PSB from Calqo would open in fewer apps than a PSD.

## OpenRaster

The [format](https://www.openraster.org/baseline/file-layout-spec.html) is a ZIP file with
PNG layers and an XML list, so Calqo's ZIP writer and layer pictures would do.

**Measured** on Ubuntu 24.04 with a file made by hand: a group, half-transparent layers,
multiply, offsets, a hidden layer and accented names.

| App | Result |
| --- | --- |
| Krita 5.2.2, from Ubuntu's packages | Opened it and saved it again. Names, order, places, group, blend mode and visibility were the same. Opacity is rounded to 1/255. The six colors compared matched. |
| GIMP 2.10.36, from Ubuntu's packages | "Unknown file type". This package lacks the Python add-on that reads OpenRaster. |
| Newer GIMP | Not checked |

It would carry pixels only. The layered PSD already does, and keeps shapes and effects
too.

## Print production

Calqo's PDF is RGB. [PDF/X-4](https://pdfa.org/technical-side-and-requirements-of-pdfx)
also needs an embedded output profile, trim and bleed boxes, embedded fonts and tagged
colors. The work is mostly elsewhere: choosing a print profile, converting to CMYK, a
proof on screen, bleed on the canvas and checks for ink and resolution. Without those, a
PDF/X label would promise more than the file holds. A possible first step is bleed and
crop marks in the current PDF.

## Before a format is offered

1. Open the identity kit from `e2e/helpers/identityKit.ts` in the real app. It has a
   compound logo, a clipping path, live text and gradients.
2. Edit it there, save it, and open the result in Calqo.
3. Record the app version here. For Sketch, then set `SKETCH_CHECKED` in
   `src/editor/sketch/version.ts` to `true`.
