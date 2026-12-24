# Design files

How Calqo opens, places and writes files for other design apps. The code is in
`src/editor/interchange/`.

| Format | Open and place | Export for editing |
| --- | --- | --- |
| SVG, SVGZ | Yes | Yes, one file per artboard |
| PDF | Yes, up to 50 pages at a time | Yes, one page per artboard |
| Illustrator (`.ai`) | Only with PDF content | Use SVG or PDF, or try the [script](../plugins/illustrator/README.md) (prototype) |
| Photoshop (`.psd`, `.psb`) | Yes, artboards become pages | Yes, one PSD per artboard and language |
| Figma | Frames saved with the [Calqo plugin](../plugins/figma/README.md) | Yes, a file that the plugin opens |
| Sketch | [Development builds only](#sketch) | Development builds only |
| EPS, `.fig` | No | No |

The format comes from the file's content, not its name. The original is only read.

**Animation stays in Calqo.** Files for other apps show the design as it stands in Design
mode, with every layer in its final place, not a frame of the animation.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| An `.ai` file has no PDF content | In Illustrator, save it again with **Create PDF Compatible File** |
| A `.fig` file is refused | Use the [Calqo plugin](../plugins/figma/README.md) in Figma |
| A Sketch file is refused | In Sketch, export the artboards as SVG or PDF |
| The PDF is protected | Remove the password in the app that made it |
| Photoshop colors are not supported | In Photoshop, convert the file to RGB with 8 bits per channel |
| Fonts are missing | Install them, or choose a replacement before you continue |
| Linked images are missing | Choose the files, or keep the placeholders and relink later under **File → Media and fonts** |
| The file is too large or complex | Open fewer pages, or choose **Same appearance** |
| The result looks wrong | Choose **Same appearance**, and save the report to see what changed |

Cancelling or an error leaves your project as it was.

## What survives an import

| In the file | In Calqo |
| --- | --- |
| Shapes, compound paths, winding rules, dashes | Editable paths |
| Linear and radial gradients | Editable. Off-center and stretched radial gradients are approximated and reported. |
| Hard clips, also nested | Clip masks |
| Groups, opacity, blend modes | Groups and layer settings |
| Text with weights, italics and colors | One text layer per block. Several sizes in one block become one size. |
| Missing fonts | Your chosen replacement |
| Linked images | A placeholder, unless you find the file. Calqo never opens the link itself. |
| Filters, soft masks, patterns, meshes, text on a path | A picture of that object |
| CMYK, spot colors, ICC profiles | sRGB |
| Overprint, scripts, web content | Left out |

**Same appearance** keeps each page as one picture.

## What survives an export

SVG and PDF keep shapes, holes, gradients, opaque clips, groups and embedded
images. SVG keeps all text live, and the other app needs the same fonts. PDF
keeps text live only in Inter, which Calqo can embed. Other plain text becomes
outlines. Text with several styles becomes a picture when outlines are chosen,
and so do layer effects and soft masks. Colors are RGB.

Outlines are traced from the drawn letters at up to eight times their size.
They are close to the font's own curves, not identical.

## Photoshop files

| In the file | In Calqo |
| --- | --- |
| Pixel layers, names, order, visibility, opacity, groups | The same |
| Pixel and vector masks, clipping masks | Clip masks. A clipping run becomes a group. |
| Shape layers with solid or gradient fills and one outline | Editable paths. Outlines run along the middle of the edge. |
| Text, with weights, sizes and colors | Editable text |
| Shadows, glows, color and gradient overlays, outside strokes | Editable effects |
| Smart objects | A picture |
| Adjustment layers | Merged with the layers below them in the smallest group |
| Other styles, such as bevels and patterns | Left out and reported |
| Blend modes that Calqo lacks | The closest one, reported |
| Pass-through groups with less than full opacity and blended layers | Close, not exact |

RGB files with 8 bits per channel open directly. Wide-gamut profiles and 16 bits
are converted to sRGB after you agree. CMYK, grayscale and profiles built on
lookup tables open only as one picture with approximate colors. Lab, 32-bit and
other modes are refused with instructions.

Export writes layers, groups, masks, blend modes, a merged preview, 72 ppi and
an sRGB profile. Solid and simple gradient shapes are also Photoshop shape
layers, and shadows, glows and overlays are layer styles. Everything else keeps
its look as pixels, text included. **Development builds offer editable text for
testing.** Photoshop lays text out again, so the option stays hidden in released
builds until the result has been checked there. A see-through group whose layers
overlap gives its opacity to each layer, because Photoshop would fade the group
as a whole.

### The Photoshop codec

[ag-psd](https://github.com/Agamnentzar/ag-psd) 34.2.8 (MIT) runs in a worker
and unpacks a layer only when it is needed. It uses pako and base64-js.

| Candidate | 46 files saved by Photoshop | Writes | Verdict |
| --- | --- | --- | --- |
| ag-psd 34.2.8 | Opens 45 | Yes | Chosen |
| @webtoon/psd | Opens 40 | No | Read-only |
| `psd` for JavaScript | Not measured | No | Read-only |
| `psd` for the Rust core | Not measured | No | No text or writing |
| psd-tools 1.28 (Python) | Opens 45 | Yes | Used as the second reader |

The remaining file is cut short, and no reader opens it. ag-psd and psd-tools
returned the same pixels for 43 of the 45. The others use 16 bits or CMYK.

## Figma

A design travels as a `.calqo-figma.zip` file, which the
[plugin](../plugins/figma/README.md) reads and writes. It holds the layers as JSON,
the pictures, one reference picture per frame, and the name and ID of the project or
Figma file. It never holds a token or the address of an account.

| In Figma | In Calqo |
| --- | --- |
| Frames, groups, vectors, boolean shapes | Groups and editable paths |
| Text with mixed styles, text styles | Editable text, linked typography styles. Several sizes in one block become one size. |
| Solid, linear, radial and image fills | The same. Angular and diamond gradients are approximated and reported. |
| Constraints, horizontal and vertical auto layout | Resize behavior and auto layout |
| Wrapping and grid layouts, uneven alignment | Layers keep their places |
| Components, color and number variables | Components and variables, when Calqo can rebuild the instance exactly |
| Variants, library components, detached instances, prototype links, layout grids | Reported |
| Objects that Calqo lacks | A picture |

Going back, the plugin builds a new page and leaves the others alone. It loads fonts
first and removes the page if a step fails. Warped text, charts, lists, filters and
other looks of Calqo's own become pictures. A copy of a component becomes a plain
frame when Figma would draw it differently. Animation and other languages stay in
Calqo.

### Repeat transfers

Calqo opens a copy unless you choose **Update the artboard**. Both apps remember a
hash of each layer from the last transfer, one each for its place, content, look and
order. A change on one side is taken over. A change to the same thing on both sides is
yours to decide: keep, replace or have both. An update is one undo step, and
cancelling changes nothing. Sending to Figma always makes a new page.

## Sketch

> **Hidden in released builds** until the result has been checked in Sketch. A Sketch
> file then gets instructions to export SVG or PDF. The switch is `SKETCH_CHECKED` in
> `src/editor/sketch/version.ts`.

Calqo reads file versions 91 to 196 and refuses others. It writes version 146, the newest
one with a public schema. Both directions share the path of the Figma package.

| In Sketch | In Calqo |
| --- | --- |
| Artboards, frames, or a page without either | Artboards |
| Shapes, bitmaps, text, groups, masks | Editable. Joined or cut shapes become one path. |
| Symbols with changed text, pictures, nested symbols or text styles | Components, when Calqo can rebuild the instance exactly |
| Color variables, text styles | Color variables, typography styles |
| Several outlines, tints, arrowheads, color adjustments, Plus Darker | Approximated or left out, and reported |
| Prototype links, layout grids | Left out and reported |
| Display P3 | sRGB |

Going back, artboards sit side by side on one page and components on another. Changed text
and pictures stay changes to a symbol. An instance with other changes becomes a group.
Layouts keep their places but not their rules. A file always opens as a copy.

## Illustrator script

The [script](../plugins/illustrator/README.md) reads and builds the Figma package inside
Illustrator. It is a prototype that has not run in the real app.

## Limits

`INTERCHANGE_LIMITS` in `src/lib/schema/budgets.ts` caps file size, unpacked
size, pages, pixels, nesting, objects, anchors, PDF instructions and time. The
schema's own limits apply afterwards. Pictures are stored under new IDs and
removed if the import is cancelled or fails. The project changes only after
`safeImportProject` accepts the result.

- SVG is sanitized first. Entities are refused, and scripts, event handlers and
  external references are not followed.
- PDF.js runs in a worker, with scripting, forms and annotations off. Protected
  files are refused.
- PDF.js follows its time limit only between steps, so one very slow step can run
  longer.

## The PDF reader

| Part | License | Size |
| --- | --- | --- |
| PDF.js 6.5.438 | Apache 2.0 | 0.6 MB, plus a 1.3 MB worker |
| Character maps for Asian text | BSD 3-Clause | 1.2 MB |
| Replacement serif, fixed-width and symbol fonts by Foxit | BSD 3-Clause | 0.2 MB |
| OpenJPEG, JBIG2 and qcms | BSD 2-Clause, Apache 2.0 and BSD 3-Clause, MIT | 0.9 MB |

PDF.js also ships Liberation Sans under the GPL. Calqo leaves it out, so
Helvetica and Arial that a PDF does not embed use the system's own version.

Sizes are before compression. The reader loads on first use. The web app also
stores it for offline use. Notices are in
`public/THIRD-PARTY-NOTICES.txt`. PDF export uses pdf-lib, which Calqo already had.

## Sample files

[`src/tests/fixtures/interchange/`](../src/tests/fixtures/interchange/) holds one design in
every format, as written by Calqo 1.3.0, and `kit.png`, which shows how it should look.
It has a compound logo, a clipped photo, live text, gradients and two components.

`e2e/samples.spec.ts` opens each file and compares the objects exactly. The picture may
differ from `kit.png` by a small mean amount, set for each format in that test. The same
test damages every file in 45 ways and checks that Calqo stops cleanly.

## Checked with

| App or reader | Version | Reads Calqo's files | Calqo reads its files |
| --- | --- | --- | --- |
| Chromium | 159 | SVG | PDF |
| Poppler | 24.02.0 | PDF | — |
| psd-tools | 1.28 | PSD | — |
| Photoshop | Not recorded in the files | Not checked | 59 small PSD files |
| Sketch | File versions 91–112 | Not checked | 262 files |
| Figma, Illustrator, Inkscape, Affinity | — | Not checked | Not checked |


Chromium on Linux: SVG written by hand, PDFs from Chromium, ReportLab,
Matplotlib and pdf-lib, and Calqo's own exports read back by Calqo and Poppler.
`e2e/interchange.spec.ts` covers the main scenarios.

Photoshop: 59 small files from the test suites of the `psd` packages for Rust
and Ruby, most of them saved by Photoshop. Calqo's result closely matches
the picture that Photoshop stored, except where a font is replaced, and for the _subtract_
and _linear burn_ blend modes, which Calqo lacks. Conversion from RGB profiles
is within one level of LittleCMS. psd-tools rebuilds the same picture from the
layers that Calqo writes, apart from inner shadows and glows, which it draws
differently or not at all. `e2e/photoshop.spec.ts` covers both round trips.

Figma: a stand-in for its plugin API (`src/tests/fixtures/fakeFigma.ts`), which
enforces some of Figma's rules but lays nothing out. `e2e/figma.spec.ts` sends a design
there and back with the plugin's own code. **The plugin has not run in Figma yet.**

Sketch: 262 files saved by Sketch, compared with the preview in each. The largest
difference is 0.3% of the drawn area. They are icons with little text and few symbols.
Exports are checked against Sketch's public schema and read back by Calqo in
`e2e/sketch.spec.ts`. **No export has been opened in Sketch yet.**

Illustrator: `e2e/illustrator.spec.ts` opens files with and without PDF content, and sends
a design through the script in a stand-in for the app. The PDF content was made by
pdf-lib, not by Illustrator.

[Results for more formats](spikes/design-formats.md)

**Not checked yet:** Photoshop, Sketch, Figma, Illustrator, Inkscape, Affinity, Safari, phones and the
packaged Mac app.
