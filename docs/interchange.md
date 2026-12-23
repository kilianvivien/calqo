# Design files

How Calqo opens, places and writes files for other design apps. The code is in
`src/editor/interchange/`.

| Format | Open and place | Export for editing |
| --- | --- | --- |
| SVG, SVGZ | Yes | Yes, one file per artboard |
| PDF | Yes, up to 50 pages at a time | Yes, one page per artboard |
| Illustrator (`.ai`) | Only with PDF content | Use SVG or PDF |
| EPS, PSD, Sketch, Figma | No | No |

The format comes from the file's content, not its name. The original is only read.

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

Both formats keep shapes, holes, gradients, opaque clips, groups and embedded
images. SVG keeps all text live, and the other app needs the same fonts. PDF
keeps text live only in Inter, which Calqo can embed. Other plain text becomes
outlines. Text with several styles becomes a picture when outlines are chosen,
and so do layer effects and soft masks. Colors are RGB.

Outlines are traced from the drawn letters at up to eight times their size.
They are close to the font's own curves, not identical.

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

## Checked with

Chromium on Linux: SVG written by hand, PDFs from Chromium, ReportLab,
Matplotlib and pdf-lib, and Calqo's own exports read back by Calqo and Poppler.
`e2e/interchange.spec.ts` covers the main scenarios.

**Not checked yet:** Illustrator, Inkscape, Affinity, Safari, phones and the
packaged Mac app.
