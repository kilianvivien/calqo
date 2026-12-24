import { PDFDocument, PDFName, rgb } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assetStorage } from '@/lib/adapters';
import { projectStore } from '@/lib/state/projectStore';
import { detectDesign } from '@/editor/interchange/detect';
import { fontFace } from '@/editor/interchange/fonts';
import {
  asRect,
  decompose,
  DesignReadError,
  linearFill,
  mergeClips,
  multiply,
  normalColor,
  rectPath,
  scalePage,
  walkNodes,
  type DesignNode,
  type Matrix,
} from '@/editor/interchange/model';
import { inspectPdf } from '@/editor/interchange/pdfInspect';
import { prepareDesign, readPages } from '@/editor/interchange/session';
import { openSvg } from '@/editor/interchange/svgRead';
import {
  fitBox,
  inlineStyles,
  parseTransform,
} from '@/editor/interchange/svgStyle';
import { AssetStage, convertPages } from '@/editor/interchange/toLayers';
import { fitContour } from '@/editor/paths/outline';

const signal = new AbortController().signal;
const svg = (
  body: string,
  attributes = 'viewBox="0 0 100 100" width="200" height="200"',
) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}>${body}</svg>`;
async function read(markup: string) {
  const source = await openSvg(markup, 'test.svg');
  return source.read(0, { appearance: false, scale: 1, signal });
}
const kinds = (nodes: DesignNode[]) =>
  [...walkNodes(nodes)].map((node) => node.kind);
const code = (task: Promise<unknown>) =>
  task.then(
    () => 'ok',
    (error) => (error instanceof DesignReadError ? error.code : String(error)),
  );

describe('design file detection', () => {
  const file = (content: string | Uint8Array<ArrayBuffer>, name: string) =>
    new File([content], name);
  it.each([
    ['%!PS-Adobe-3.0 EPSF-3.0', 'a.eps', 'eps'],
    ['%!PS-Adobe-3.0\n%%Creator: Adobe Illustrator', 'a.ai', 'aiWithoutPdf'],
    ['fig-kiwi', 'a.fig', 'figmaFile'],
    ['PK\x03\x04', 'a.fig', 'figmaFile'],
    ['SQLite format 3\0', 'old.sketch', 'sketchVersion'],
    ['{"schemaVersion": 3}', 'a.svg', 'calqo'],
    ['hello', 'a.svg', 'unknown'],
    ['', 'a.svg', 'empty'],
  ])('explains %j', async (content, name, expected) => {
    expect(await code(detectDesign(file(content, name), 1e6))).toBe(expected);
  });
  it('goes by content, not by name', async () => {
    expect((await detectDesign(file(svg(''), 'photo.png'), 1e6)).format).toBe(
      'svg',
    );
    expect((await detectDesign(file('%PDF-1.7', 'logo.ai'), 1e6)).format).toBe(
      'ai',
    );
    expect((await detectDesign(file('%PDF-1.7', 'logo.svg'), 1e6)).format).toBe(
      'pdf',
    );
  });
  it('says when a phone cannot open a file', async () => {
    expect(
      await code(detectDesign(file(svg(' '.repeat(500)), 'a.svg'), 100)),
    ).toBe('needsDesktop');
  });
});

describe('geometry', () => {
  it('reads transforms in order', () => {
    expect(parseTransform('translate(10 20) scale(2)')).toEqual([
      2, 0, 0, 2, 10, 20,
    ]);
    const turned = decompose(parseTransform('rotate(30 5 5)'))!;
    expect(turned.rotation).toBeCloseTo(30);
    expect(decompose(parseTransform('scale(-1 1)'))).toBeNull();
    expect(decompose(parseTransform('skewX(20)'))).toBeNull();
  });
  it('fits a view box', () => {
    const box = { x: 0, y: 0, width: 10, height: 20 };
    expect(fitBox(box, 100, 100, null).matrix).toEqual([5, 0, 0, 5, 25, 0]);
    expect(fitBox(box, 100, 100, 'xMinYMin slice').matrix).toEqual([
      10, 0, 0, 10, 0, 0,
    ]);
    expect(fitBox(box, 100, 100, 'none').matrix).toEqual([10, 0, 0, 5, 0, 0]);
  });
  it('combines clips, and keeps nothing where they do not meet', () => {
    const clip = (x: number, y: number, w: number, h: number) => ({
      nodes: rectPath(x, y, w, h),
      rule: 'nonzero' as const,
    });
    expect(
      asRect(mergeClips([clip(0, 0, 10, 10), clip(5, 5, 10, 10)])!.nodes),
    ).toEqual({
      x: 5,
      y: 5,
      w: 5,
      h: 5,
    });
    expect(mergeClips([clip(0, 0, 10, 10), clip(20, 0, 5, 5)])).toBeNull();
  });
  it('keeps a gradient in place when it is shorter than the shape', () => {
    const fill = linearFill(
      { x: 25, y: 0 },
      { x: 75, y: 0 },
      [1, 0, 0, 1, 0, 0],
      [
        { offset: 0, color: '#000000' },
        { offset: 1, color: '#ffffff' },
      ],
      { x: 0, y: 0, w: 100, h: 100 },
    );
    expect(fill).toMatchObject({ type: 'linear', angle: 0 });
    const offsets =
      fill && 'stops' in fill && fill.stops.map((stop) => stop.offset);
    expect(offsets).toEqual([0, 0.25, 0.75, 1]);
  });
  it('normalizes colors', () => {
    expect(normalColor('#abc')).toBe('#aabbcc');
    expect(normalColor('rgb(1, 2, 3)', 0.5)).toBe('rgba(1, 2, 3, 0.5)');
    expect(normalColor('url(evil)')).toBeNull();
  });
  it('scales strokes and boxes with a page', () => {
    const page = scalePage(
      {
        name: '',
        width: 100,
        height: 50,
        notes: [],
        nodes: [
          {
            kind: 'path',
            name: '',
            nodes: rectPath(0, 0, 10, 10),
            rule: 'nonzero',
            fill: null,
            stroke: { color: '#000000', width: 4, dash: [2, 4] },
          },
        ],
      },
      0.5,
    );
    expect(page).toMatchObject({
      width: 50,
      height: 25,
      nodes: [{ stroke: { width: 2, dash: [1, 2] } }],
    });
  });
  it('keeps the corners of a traced contour sharp', () => {
    const points = [];
    for (let i = 0; i < 40; i++) points.push({ x: i, y: 0 });
    for (let i = 0; i < 40; i++) points.push({ x: 40, y: i });
    for (let i = 0; i < 40; i++) points.push({ x: 40 - i, y: 40 });
    for (let i = 0; i < 40; i++) points.push({ x: 0, y: 40 - i });
    const nodes = fitContour(points);
    expect(nodes.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [40, 0],
      [40, 40],
      [0, 40],
    ]);
    expect(nodes.some((node) => node.outX || node.outY)).toBe(false);
  });
});

describe('fonts', () => {
  it.each([
    [
      'ABCDEF+Lato-SemiBoldItalic',
      { family: 'Lato', weight: 600, italic: true },
    ],
    ['ArialMT', { family: 'Arial', weight: 400, italic: false }],
    ['OpenSans-Light', { family: 'Open Sans', weight: 300, italic: false }],
  ])('reads %s', (raw, expected) => expect(fontFace(raw)).toEqual(expected));
});

describe('SVG reader', () => {
  it('applies style sheets by specificity', () => {
    const root = new DOMParser().parseFromString(
      svg(
        '<style>rect{fill:red} .a{fill:blue} #b{fill:green} @media print{rect{fill:pink}}</style><rect/><rect class="a"/><rect class="a" id="b"/><rect class="a" style="fill:#123456"/>',
      ),
      'image/svg+xml',
    ).documentElement;
    inlineStyles(root);
    const fills = [...root.querySelectorAll('rect')].map((r) =>
      r.getAttribute('fill'),
    );
    expect(fills).toEqual(['red', 'blue', 'green', '#123456']);
  });

  it('turns shapes into page pixels and keeps winding rules', async () => {
    const page = await read(
      svg(
        '<g id="Logo"><path fill="#ff0000" fill-rule="evenodd" d="M10 10H50V50H10ZM20 20H40V40H20Z"/></g>',
      ),
    );
    const [group] = page.nodes;
    expect(group).toMatchObject({ kind: 'group', name: 'Logo' });
    const path = group.kind === 'group' && group.children[0];
    expect(path).toMatchObject({
      kind: 'path',
      rule: 'evenodd',
      fill: { type: 'solid', color: '#ff0000' },
    });
    expect(path && path.kind === 'path' && path.nodes[0]).toMatchObject({
      x: 20,
      y: 20,
    });
    expect(
      path && path.kind === 'path' && path.nodes.filter((n) => n.move),
    ).toHaveLength(2);
  });

  it('survives IDs that match names on the page', async () => {
    const page = await read(
      svg(
        '<defs><filter id="blur"><feGaussianBlur stdDeviation="2"/></filter></defs><rect width="9" height="9" filter="url(#blur)"/>',
      ),
    );
    const [node] = page.nodes;
    const picture = node.kind === 'picture' ? await node.load(signal) : null;
    expect(await picture!.blob.text()).toMatch(
      /<filter id="[^"]+"[\s\S]*filter="url\(#/,
    );
  });

  it('follows symbols without looping', async () => {
    const page = await read(
      svg(
        '<symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10"/><use xlink:href="#s"/></symbol><use xlink:href="#s" x="10" y="10" width="20" height="20"/>',
      ),
    );
    expect(kinds(page.nodes)).toEqual(['group', 'path']);
  });

  it('keeps nested clips, and names what is missing', async () => {
    const page = await read(
      svg(
        '<clipPath id="a"><rect width="50" height="50"/></clipPath><clipPath id="b"><circle cx="25" cy="25" r="20"/></clipPath><g clip-path="url(#a)"><rect clip-path="url(#b)" width="90" height="90"/></g><image xlink:href="../photos/my%20photo.jpg" width="10" height="10"/><foreignObject><p>hi</p></foreignObject>',
      ),
    );
    expect(page.nodes[0].clips).toHaveLength(1);
    expect(page.nodes[1]).toMatchObject({
      kind: 'image',
      load: null,
      link: 'my photo.jpg',
    });
    expect(page.notes).toEqual([{ code: 'embeddedHtml', outcome: 'skipped' }]);
  });

  it('keeps text runs together and separates distant text', async () => {
    const page = await read(
      svg(
        '<text x="0" y="20" font-size="10">One <tspan font-weight="bold">two</tspan><tspan x="0" dy="12">three</tspan><tspan x="60" y="90">far</tspan></text>',
      ),
    );
    const texts = [...walkNodes(page.nodes)].filter(
      (node) => node.kind === 'text',
    );
    expect(texts).toHaveLength(2);
    expect(
      texts[0].lines.map((line) => line.runs.map((run) => run.text).join('')),
    ).toEqual(['One two', 'three']);
  });

  it('refuses entities', async () => {
    const markup = `<!DOCTYPE svg [<!ENTITY a "b">]>${svg('<rect/>')}`;
    expect(await code(openSvg(markup, 'a.svg'))).not.toBe('ok');
  });
});

describe('layers', () => {
  const convert = async (markup: string, links = new Map<string, File>()) => {
    const stage = new AssetStage('p');
    const result = await convertPages([await read(markup)], {
      stage,
      locale: 'en',
      fonts: new Map(),
      links,
      signal,
      file: 'test',
    });
    return { ...result, stage };
  };

  it('writes a clip as a mask that works', async () => {
    const { pages } = await convert(
      svg(
        '<clipPath id="b"><circle cx="25" cy="25" r="20"/></clipPath><rect clip-path="url(#b)" width="90" height="90"/>',
      ),
    );
    const [target, source] = pages[0].layers;
    expect(target.layerMask).toEqual({ kind: 'clip', sourceId: source.id });
    expect(source.layerMask).toBeUndefined();
  });

  it('leaves out a clip that cuts nothing', async () => {
    const { pages } = await convert(
      svg(
        '<clipPath id="b"><rect width="100" height="100"/></clipPath><rect clip-path="url(#b)" x="5" y="5" width="50" height="50"/>',
      ),
    );
    expect(pages[0].layers).toHaveLength(1);
  });

  it('places group children relative to the group', async () => {
    const { pages } = await convert(
      svg(
        '<g id="G"><rect x="10" y="10" width="10" height="10"/><rect x="30" y="20" width="10" height="10"/></g>',
      ),
    );
    expect(pages[0].layers[0]).toMatchObject({
      type: 'group',
      x: 20,
      y: 20,
      w: 60,
      h: 40,
      children: [
        { x: 0, y: 0 },
        { x: 40, y: 20 },
      ],
    });
  });

  it('reports a replaced font and a missing picture', async () => {
    const { pages, report, stage } = await convert(
      svg(
        '<text y="20" font-family="Nowhere Sans">Hi</text><image href="a.jpg" width="10" height="10"/><image href="a.jpg" width="10" height="10"/>',
      ),
    );
    expect(report.entries.map((entry) => entry.outcome)).toEqual([
      'converted',
      'skipped',
      'skipped',
    ]);
    expect(pages[0].layers[0]).toMatchObject({
      style: { fontFamily: 'Inter' },
    });
    // One reference for one link, so it is relinked once.
    expect(stage.assets).toHaveLength(1);
  });
});

describe('a failed import', () => {
  afterEach(() => vi.restoreAllMocks());

  it('removes what it stored when space runs out', async () => {
    const markup = svg(
      '<filter id="f"><feGaussianBlur stdDeviation="2"/></filter><rect width="9" height="9" filter="url(#f)"/><rect width="20" height="9" filter="url(#f)"/>',
    );
    const save = vi.spyOn(assetStorage, 'saveAsset');
    save.mockResolvedValueOnce({ id: 'first', kind: 'svg' } as never);
    save.mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'));
    const remove = vi.spyOn(assetStorage, 'deleteAsset').mockResolvedValue();
    const projects = projectStore.getState().projects;
    const source = await openSvg(markup, 'test.svg');
    const facts = await readPages(
      source,
      [0],
      { appearance: false, scale: 1 },
      signal,
    );
    await expect(
      prepareDesign(facts, {
        name: 'test',
        target: { kind: 'open' },
        fonts: new Map(),
        links: new Map(),
        locale: 'en',
        signal,
      }),
    ).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(remove.mock.calls).toEqual([['first']]);
    expect(projectStore.getState().projects).toBe(projects);
  });
});

describe('PDF facts', () => {
  it('finds spot colors and overprint', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([10, 10]);
    page.drawRectangle({ width: 5, height: 5, color: rgb(1, 0, 0) });
    const { context } = doc;
    context.register(
      context.obj(['Separation', 'PANTONE 123 C', 'DeviceCMYK', {}]),
    );
    context.register(
      context.obj({ Type: 'ExtGState', [PDFName.of('OP').decodeText()]: true }),
    );
    const facts = await inspectPdf(await doc.save());
    expect(facts.encrypted).toBe(false);
    expect(facts.notes.map((note) => [note.code, note.detail])).toEqual([
      ['spotColor', 'PANTONE 123 C'],
      ['overprint', undefined],
      ['colorProfile', 'CMYK'],
    ]);
  });
});

it('multiplies matrices in drawing order', () => {
  const move: Matrix = [1, 0, 0, 1, 10, 0];
  const double: Matrix = [2, 0, 0, 2, 0, 0];
  expect(multiply(move, double)).toEqual([2, 0, 0, 2, 10, 0]);
});
