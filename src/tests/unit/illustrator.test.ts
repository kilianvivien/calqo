import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readPackage, writePackage } from '@/editor/figma/archive';
import {
  childrenOf,
  type FigManifest,
  type FigNode,
  type FigShape,
  type FigText,
} from '@/editor/figma/format';
import { sha256 } from '@/editor/figma/hash';
import { apply } from '@/editor/interchange/model';
import { openDesign } from '@/editor/interchange/session';
import {
  fakeIllustrator,
  fromBinary,
  toBinary,
} from '../fixtures/fakeIllustrator';

const SOURCE = readFileSync('plugins/illustrator/Calqo.jsx', 'utf8');
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ),
  (letter) => letter.charCodeAt(0),
);
const start = (locale?: string) => {
  const fake = fakeIllustrator({
    picture: toBinary(PNG),
    locale,
    fonts: [
      { family: 'Inter', style: 'Regular' },
      { family: 'Inter', style: 'Bold' },
      { family: 'Lora', style: 'Bold Italic' },
    ],
  });
  return { ...fake, script: fake.load(SOURCE) };
};

const solid = (color: string) => ({
  type: 'solid' as const,
  color,
  opacity: 1,
});
const at = (x: number, y: number) => [1, 0, 0, 1, x, y] as const;
const turned = (degrees: number, x: number, y: number) => {
  const [c, s] = [Math.cos, Math.sin].map((f) => f((degrees * Math.PI) / 180));
  return [c, s, -s, c, x, y] as const;
};
const digest = sha256(PNG);

const LOGO: FigShape = {
  id: 'logo',
  name: 'Logo',
  type: 'shape',
  matrix: turned(30, 200, 40),
  w: 100,
  h: 100,
  geometry: {
    kind: 'path',
    paths: [
      {
        rule: 'evenodd',
        data: 'M0 0L100 0L100 100L0 100ZM25 50C25 30 75 30 75 50C75 70 25 70 25 50Z',
      },
    ],
  },
  fills: [
    {
      type: 'gradient',
      shape: 'linear',
      transform: [0.5, -0.5, 0.5, 0.5, 0, 0.5],
      stops: [
        { offset: 0, color: '#ff0000', opacity: 1 },
        { offset: 0.4, color: '#00ff00', opacity: 0.5 },
        { offset: 1, color: '#0000ff', opacity: 1 },
      ],
      opacity: 1,
    },
  ],
};
const segment = (text: string, more: object = {}) => ({
  text,
  family: 'Inter',
  weight: 400,
  size: 20,
  leading: 30,
  fills: [solid('#112233')],
  ...more,
});
const TITLE: FigText = {
  id: 'title',
  name: 'Title',
  type: 'text',
  matrix: turned(-10, 20, 200),
  w: 300,
  h: 90,
  segments: [
    segment('Été "à"\n'),
    segment('la mer', {
      family: 'Lora',
      weight: 700,
      italic: true,
      spacing: 2,
    }),
  ],
  align: 'center',
  resize: 'none',
};
const photo = (more: object = {}): FigShape => ({
  id: 'photo',
  name: 'Photo',
  type: 'shape',
  matrix: at(10, 10),
  w: 200,
  h: 100,
  geometry: { kind: 'rect' },
  fills: [{ type: 'image', image: digest, fit: 'fill', opacity: 1 }],
  ...more,
});
const CUT: FigNode = {
  id: 'cut',
  name: 'Cut',
  type: 'group',
  matrix: at(50, 300),
  w: 200,
  h: 100,
  children: [
    {
      ...photo(),
      id: 'mask',
      name: 'Mask',
      geometry: { kind: 'ellipse' },
      fills: [solid('#000000')],
      mask: 'vector',
    },
    photo(),
  ],
};

const pack = (children: FigNode[], more: Partial<FigManifest> = {}) => {
  const manifest = {
    format: 'calqo-figma',
    version: 1,
    from: 'calqo',
    created: '',
    file: { id: 'project', name: 'Kit' },
    pages: [
      {
        node: {
          id: 'board',
          name: 'Kit é',
          type: 'frame',
          matrix: at(700, 0),
          w: 600,
          h: 500,
          clip: true,
          fills: [solid('#f1faee')],
          children,
        },
        width: 600,
        height: 500,
      },
    ],
    components: [],
    variables: [],
    images: { [digest]: { type: 'image/png', width: 400, height: 400 } },
    ...more,
  } as FigManifest;
  return toBinary(
    writePackage({ manifest, images: new Map([[digest, PNG]]), renders: [] }),
  );
};
/** Through the document and back into a package. */
const back = ({ script, app }: ReturnType<typeof start>) => {
  const { manifest } = readPackage(
    fromBinary(script.save(app.activeDocument, [0])),
  );
  return { manifest, nodes: childrenOf(manifest.pages[0].node) };
};
const near = (a: readonly number[], b: readonly number[]) =>
  a.forEach((value, i) => expect(value, `${i}`).toBeCloseTo(b[i], 2));

describe('Illustrator companion', () => {
  it('reads and writes the package like Calqo does', () => {
    const { script } = start();
    for (const size of [0, 1, 55, 56, 63, 64, 65, 1000]) {
      const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 7) & 255);
      expect(script.sha256(toBinary(bytes)), `${size}`).toBe(
        createHash('sha256').update(bytes).digest('hex'),
      );
    }
    const value = { a: [1, -2.5e-3, true, null, {}], 'b\n"': 'é\\/\u2028 😀' };
    expect(script.fromJson(JSON.stringify(value))).toEqual(value);
    for (const bad of ['', '{', '[1,]', '{"a"1}', '"\\x"', 'alert(1)', '1 2'])
      expect(() => script.fromJson(bad), bad).toThrow();
  });

  it('refuses damaged and foreign files without a trace', () => {
    const { script, documents } = start();
    const good = pack([]);
    for (const bytes of [
      'hello',
      good.slice(0, 200),
      good.replace('project', 'projekt'),
      pack([], { format: 'other' as never }),
      pack([], { version: 2 as never }),
    ])
      expect(() => script.open(bytes, () => true)).toThrow();
    expect(documents).toHaveLength(0);
  });

  it('builds objects to edit', () => {
    const fake = start();
    const result = fake.script.open(pack([LOGO, TITLE, CUT]), () => true);
    expect(result).toMatchObject({ made: 1, kept: 0, updated: 0, notes: [] });
    const doc = fake.app.activeDocument;
    expect(doc.artboards[0]).toMatchObject({
      name: 'Kit é',
      artboardRect: [20, 500, 620, 0],
    });
    const [root] = doc.layers[0].pageItems;
    expect(root.pageItems.map((item: { name: string }) => item.name)).toEqual([
      'Cut',
      'Title',
      'Logo',
      'Background',
    ]);
    const [cut, title, logo] = root.pageItems;
    expect(logo.typename).toBe('CompoundPathItem');
    expect(logo.pathItems).toHaveLength(2);
    expect(logo.pathItems[0].evenodd).toBe(true);
    expect(cut.clipped).toBe(true);
    expect(title.contents).toBe('Été "à"\rla mer');
    expect(title.characters[8].characterAttributes).toMatchObject({
      textFont: { name: 'Lora-BoldItalic' },
      tracking: 100,
      leading: 30,
    });
    // No picture stays behind on the disk.
    expect(fake.disk.size).toBe(0);
  });

  it('brings the same design back', () => {
    const fake = start();
    fake.script.open(pack([LOGO, TITLE, CUT]), () => true);
    const { manifest, nodes } = back(fake);
    expect(manifest).toMatchObject({ app: 'illustrator', from: 'figma' });
    expect(manifest.pages[0]).toMatchObject({ width: 600, height: 500 });
    const [paper, logo, title, cut] = nodes as [
      FigShape,
      FigShape,
      FigText,
      FigNode,
    ];
    expect(paper).toMatchObject({
      geometry: { kind: 'rect' },
      fills: [{ color: '#f1faee' }],
    });

    // The turn is part of the points now.
    const { geometry } = logo;
    if (geometry.kind !== 'path') throw new Error('not a path');
    expect(geometry.paths[0].rule).toBe('evenodd');
    expect(geometry.paths[0].data.match(/M/g)).toHaveLength(2);
    // Colors are where they were.
    const color = (node: FigShape, x: number, y: number) => {
      const [fill] = node.fills;
      if (fill.type !== 'gradient') throw new Error('not a gradient');
      const m = node.matrix;
      const det = m[0] * m[3] - m[1] * m[2];
      const [dx, dy] = [x - m[4], y - m[5]];
      return apply(
        fill.transform,
        (m[3] * dx - m[2] * dy) / det / node.w,
        (m[0] * dy - m[1] * dx) / det / node.h,
      ).x;
    };
    for (const [x, y] of [
      [200, 40],
      [240, 90],
      [180, 160],
    ])
      expect(color(logo, x, y)).toBeCloseTo(color(LOGO, x, y), 3);
    expect(logo.fills[0]).toMatchObject({
      stops: [{}, { offset: 0.4, color: '#00ff00', opacity: 0.5 }, {}],
    });

    near(title.matrix, TITLE.matrix);
    near([title.w, title.h], [300, 90]);
    expect(title.align).toBe('center');
    expect(title.segments).toEqual(TITLE.segments);

    const [mask, picture] = childrenOf(cut);
    expect(mask).toMatchObject({ mask: 'vector' });
    expect(picture.type).toBe('group');
    expect(manifest.images[digest]).toMatchObject({ width: 1, height: 1 });
  });

  it('keeps point text where it is, also when it is turned', () => {
    for (const degrees of [0, 25, 80, -120])
      for (const align of ['left', 'center', 'right'] as const) {
        const fake = start();
        const node: FigText = {
          ...TITLE,
          matrix: turned(degrees, 250, 200),
          segments: [segment('Hello')],
          align,
          resize: 'both',
          // As wide as the stand-in makes it.
          w: 60,
          h: 30,
        };
        fake.script.open(pack([node]), () => true);
        const text = back(fake).nodes[1];
        near(text.matrix, node.matrix);
        expect(text).toMatchObject({ align, resize: 'both' });
      }
  });

  it('replaces an artboard instead of adding it again', () => {
    const fake = start();
    const asked: string[] = [];
    const open = (nodes: FigNode[], answer = true) =>
      fake.script.open(pack(nodes), (name: string) => {
        asked.push(name);
        return answer;
      });
    open([LOGO, TITLE]);
    const doc = fake.app.activeDocument;
    // Moved with its artboard, which is not a change to the design.
    const [layer] = doc.layers;
    const move = Object.assign(fake.app.getIdentityMatrix(), {
      mValueTX: 1000,
    });
    layer.pageItems[0].transform(
      move,
      true,
      true,
      true,
      true,
      100,
      fake.constants.Transformation.DOCUMENTORIGIN,
    );
    doc.artboards[0].artboardRect = [1020, 500, 1620, 0];
    expect(open([LOGO])).toMatchObject({ made: 1, updated: 1 });
    expect(asked).toEqual([]);
    expect(fake.documents).toHaveLength(1);
    expect(doc.artboards).toHaveLength(1);
    expect(layer.pageItems).toHaveLength(1);
    expect(layer.pageItems[0].pageItems).toHaveLength(2);
    expect(layer.pageItems[0].geometricBounds[0]).toBeCloseTo(1020);

    // A change made here is asked about, and stays with a no.
    layer.pageItems[0].pageItems[0].opacity = 50;
    expect(open([TITLE], false)).toMatchObject({ made: 0, kept: 1 });
    expect(asked).toEqual(['Kit é']);
    expect(layer.pageItems[0].pageItems[0].opacity).toBe(50);
    expect(open([TITLE])).toMatchObject({ made: 1 });
    expect(layer.pageItems[0].pageItems[0].name).toBe('Title');
  });

  it('keeps the old artboard when a new one fails', () => {
    const fake = start();
    fake.script.open(pack([LOGO]), () => true);
    const [layer] = fake.app.activeDocument.layers;
    const [before] = layer.pageItems;
    const broken: FigShape = {
      ...LOGO,
      geometry: { kind: 'path', paths: [{ rule: 'nonzero', data: 'L1 1' }] },
    };
    expect(() => fake.script.open(pack([TITLE, broken]), () => true)).toThrow();
    expect(layer.pageItems).toEqual([before]);
  });

  it('locks and hides last, and says what was lost', () => {
    const fake = start();
    const { notes } = fake.script.open(
      pack([
        {
          ...CUT,
          locked: true,
          effects: [{ type: 'layer-blur', blur: 4 }],
        },
        { ...LOGO, hidden: true },
        { ...TITLE, segments: [segment('x', { family: 'Missing' })] },
      ]),
      () => true,
    );
    expect(notes).toEqual([
      'Cut: shadow or blur was left out',
      'Title: font missing: Missing',
    ]);
    const { nodes } = back(fake);
    expect(nodes.map(({ name, locked }) => [name, !!locked])).toEqual([
      ['Background', false],
      ['Cut', true],
      ['Title', false],
    ]);
  });

  it('draws what Calqo has no object for', () => {
    const fake = start();
    fake.script.open(pack([LOGO]), () => true);
    const doc = fake.app.activeDocument;
    const [root] = doc.layers[0].pageItems;
    root.pageItems[0].typename = 'MeshItem';
    root.pageItems[0].opacity = 40;
    const { nodes } = back(fake);
    expect(nodes[1]).toMatchObject({
      type: 'picture',
      opacity: 0.4,
      image: digest,
      notes: [{ code: 'unsupported', detail: 'MeshItem' }],
    });
    // The sheet it was drawn on is closed.
    expect(fake.documents).toHaveLength(1);
    expect(fake.app.activeDocument).toBe(doc);
  });

  it('works from its window, in French too', async () => {
    const fake = start('fr_FR');
    fake.disk.set('/in.zip', pack([LOGO]));
    fake.answers.push('Ouvrir un fichier de Calqo…', '/in.zip');
    fake.script.run();
    expect(fake.messages[0]).toMatch(/^Plans de travail : 1\n/);
    fake.answers.push('Enregistrer pour Calqo…', 'Enregistrer…', '/out.zip');
    fake.script.run();
    expect(fake.messages[1]).toMatch(/^Enregistré/);
    // The setting of the user is back.
    expect(fake.app.coordinateSystem).toMatch(/ARTBOARD/);
    fake.disk.set('/bad.zip', 'no');
    fake.answers.push('Ouvrir un fichier de Calqo…', '/bad.zip');
    fake.script.run();
    expect(fake.messages[2]).toMatch(/^Ce fichier est endommagé/);

    // Calqo opens it as a copy, and never offers an update.
    const source = await openDesign(
      new File(
        [fromBinary(fake.disk.get('/out.zip')!)],
        'Logo.calqo-figma.zip',
      ),
      new AbortController().signal,
    );
    expect(source.linked).toBeUndefined();
    expect(source.figma?.copies).toBe(true);
    expect(source.pages).toEqual([{ name: 'Kit é', width: 600, height: 500 }]);
  });
});
