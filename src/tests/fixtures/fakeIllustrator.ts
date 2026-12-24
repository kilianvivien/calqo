/**
 * A small stand-in for Illustrator's scripting objects. It keeps the tree,
 * applies matrices, and enforces what a script trips over: names of constants
 * exist, locked and hidden items cannot be changed, an embedded picture is a new
 * object, and a gradient starts where Illustrator puts it, not where the script
 * says. It draws nothing. How the real app behaves is an assumption here.
 */

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Matrix = [number, number, number, number, number, number];
type Bounds = [number, number, number, number];

const CONSTANTS: Record<string, string> = {
  BlendModes:
    'COLORBLEND COLORBURN COLORDODGE DARKEN DIFFERENCE EXCLUSION HARDLIGHT HUE LIGHTEN LUMINOSITY MULTIPLY NORMAL OVERLAY SATURATIONBLEND SCREEN SOFTLIGHT',
  ColorConvertPurpose: 'defaultpurpose',
  CoordinateSystem: 'ARTBOARDCOORDINATESYSTEM DOCUMENTCOORDINATESYSTEM',
  DocumentColorSpace: 'CMYK RGB',
  ElementPlacement: 'INSIDE PLACEAFTER PLACEATBEGINNING PLACEATEND PLACEBEFORE',
  FirstBaselineType: 'BASELINEASCENT BASELINELEADING',
  FontCapsOption: 'ALLCAPS ALLSMALLCAPS NORMALCAPS SMALLCAPS',
  GradientType: 'LINEAR RADIAL',
  ImageColorSpace: 'CMYK LAB RGB',
  Justification:
    'CENTER FULLJUSTIFY FULLJUSTIFYLASTLINECENTER FULLJUSTIFYLASTLINELEFT FULLJUSTIFYLASTLINERIGHT LEFT RIGHT',
  PointType: 'CORNER SMOOTH',
  SaveOptions: 'DONOTSAVECHANGES PROMPTTOSAVECHANGES SAVECHANGES',
  StrokeCap: 'BUTTENDCAP PROJECTINGENDCAP ROUNDENDCAP',
  StrokeJoin: 'BEVELENDJOIN MITERENDJOIN ROUNDENDJOIN',
  TextOrientation: 'HORIZONTAL VERTICAL',
  TextType: 'AREATEXT PATHTEXT POINTTEXT',
  Transformation: 'DOCUMENTORIGIN CENTER',
};
const constants = Object.fromEntries(
  Object.entries(CONSTANTS).map(([name, values]) => [
    name,
    new Proxy(
      Object.fromEntries(values.split(' ').map((v) => [v, `${name}.${v}`])),
      {
        get(target, key) {
          if (typeof key === 'string' && !(key in target))
            throw new Error(`${name}.${key} does not exist`);
          return target[key as string];
        },
      },
    ),
  ]),
) as Record<string, Any>;

const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
const apply = (m: Matrix, [x, y]: number[]) => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];
class AiMatrix {
  mValueA = 1;
  mValueB = 0;
  mValueC = 0;
  mValueD = 1;
  mValueTX = 0;
  mValueTY = 0;
}
const plain = (m: AiMatrix): Matrix => [
  m.mValueA,
  m.mValueB,
  m.mValueC,
  m.mValueD,
  m.mValueTX,
  m.mValueTY,
];
const wrap = (m: Matrix): AiMatrix =>
  Object.assign(new AiMatrix(), {
    mValueA: m[0],
    mValueB: m[1],
    mValueC: m[2],
    mValueD: m[3],
    mValueTX: m[4],
    mValueTY: m[5],
  });
/** Left, top, right, bottom, where up is positive. */
const around = (points: number[][]): Bounds => [
  Math.min(...points.map((p) => p[0])),
  Math.max(...points.map((p) => p[1])),
  Math.max(...points.map((p) => p[0])),
  Math.min(...points.map((p) => p[1])),
];
const union = (all: Bounds[]): Bounds =>
  around(
    all.flatMap(([l, t, r, b]) => [
      [l, t],
      [r, b],
    ]),
  );

class RGBColor {
  typename = 'RGBColor';
  red = 0;
  green = 0;
  blue = 0;
}
class GradientColor {
  typename = 'GradientColor';
  gradient: Any = null;
  angle = 0;
  length = 0;
  origin = [0, 0];
  matrix = new AiMatrix();
}

export function fakeIllustrator({
  picture,
  fonts = [],
  locale = 'en_US',
}: {
  /** What a screenshot of something other than one picture looks like. */
  picture: string;
  fonts?: { family: string; style: string }[];
  locale?: string;
}) {
  const disk = new Map<string, string>();
  const messages: string[] = [];
  /** What the user does in windows, in order. */
  const answers: Any[] = [];

  class File {
    encoding = '';
    private mode = '';
    readonly path: string;
    constructor(path: string) {
      this.path = path;
    }
    open(mode: string) {
      if (this.encoding !== 'BINARY') throw new Error('not binary');
      if (mode === 'r' && !disk.has(this.path)) return false;
      this.mode = mode;
      return true;
    }
    read() {
      if (this.mode !== 'r') throw new Error('not open');
      return disk.get(this.path)!;
    }
    write(text: string) {
      if (this.mode !== 'w') throw new Error('not open');
      for (let i = 0; i < text.length; i++)
        if (text.charCodeAt(i) > 255) throw new Error('not a byte');
      disk.set(this.path, text);
      return true;
    }
    close() {
      this.mode = '';
      return true;
    }
    remove() {
      return disk.delete(this.path);
    }
    saveDlg() {
      return new File(answers.shift());
    }
    static openDialog() {
      return new File(answers.shift());
    }
  }

  const free = (item: Item) => {
    for (let at: Any = item; at instanceof Item; at = at.parent)
      if (at.locked || at.hidden) throw new Error(`${at.name} is locked`);
  };
  abstract class Item {
    abstract typename: string;
    parent: Any;
    name = '';
    opacity = 100;
    blendingMode = constants.BlendModes.NORMAL;
    locked = false;
    hidden = false;
    tags: Any = Object.assign([] as Any[], {
      add: () => {
        const tag = { name: '', value: '' };
        this.tags.push(tag);
        return tag;
      },
    });
    abstract get geometricBounds(): Bounds;
    get visibleBounds(): Bounds {
      return this.geometricBounds;
    }
    abstract map(m: Matrix, gradients: boolean, moves: boolean): void;
    transform(
      m: AiMatrix,
      positions = true,
      _patterns = true,
      gradients = true,
      _strokes = true,
      width = 100,
      about = constants.Transformation.CENTER,
    ) {
      free(this);
      if (about !== constants.Transformation.DOCUMENTORIGIN)
        throw new Error('only from the origin');
      this.map(plain(m), gradients, positions);
      if (this instanceof PathItem && positions)
        this.strokeWidth *= width / 100;
    }
    remove() {
      free(this);
      const list: Item[] = this.parent.pageItems;
      list.splice(list.indexOf(this), 1);
      this.parent = null;
    }
    move(other: Item, where: string) {
      this.remove();
      if (where !== constants.ElementPlacement.PLACEBEFORE)
        throw new Error('not here');
      other.parent.pageItems.splice(
        other.parent.pageItems.indexOf(other),
        0,
        this,
      );
      this.parent = other.parent;
    }
    duplicate(layer: Layer, _where: string) {
      // Only pictures are drawn, so the copy may share its parts.
      const copy = Object.assign(
        Object.create(Object.getPrototypeOf(this)),
        this,
      );
      copy.parent = layer;
      layer.pageItems.unshift(copy);
      return copy;
    }
  }

  class PathPoint {
    anchor = [0, 0];
    leftDirection = [0, 0];
    rightDirection = [0, 0];
    pointType = '';
  }
  class PathItem extends Item {
    typename = 'PathItem';
    closed = false;
    filled = true;
    stroked = false;
    guides = false;
    evenodd = false;
    clipping = false;
    strokeWidth = 1;
    strokeColor: Any = new RGBColor();
    strokeDashes: number[] = [];
    strokeCap = constants.StrokeCap.BUTTENDCAP;
    strokeJoin = constants.StrokeJoin.MITERENDJOIN;
    pathPoints: Any = Object.assign([] as PathPoint[], {
      add: () => {
        const point = new PathPoint();
        this.pathPoints.push(point);
        return point;
      },
    });
    private paint: Any = new RGBColor();
    get fillColor() {
      return this.paint;
    }
    set fillColor(color: Any) {
      if (color.typename !== 'GradientColor') {
        this.paint = color;
        return;
      }
      const owner = this.parent instanceof CompoundPathItem;
      const [l, t, r, b] = (owner ? this.parent : this).geometricBounds;
      const radial = color.gradient.type === constants.GradientType.RADIAL;
      // It is laid out again, whatever the script asked for.
      this.paint = Object.assign(new GradientColor(), {
        gradient: color.gradient,
        origin: [radial ? (l + r) / 2 : l, (t + b) / 2],
        length: radial ? (r - l) / 2 : r - l,
      });
    }
    get geometricBounds(): Bounds {
      // Close enough: curves in the tests touch their box at a point.
      return around(this.pathPoints.map((p: PathPoint) => p.anchor));
    }
    map(m: Matrix, gradients: boolean, moves: boolean) {
      if (moves)
        for (const point of this.pathPoints)
          for (const key of ['anchor', 'leftDirection', 'rightDirection'])
            point[key] = apply(m, point[key]);
      if (gradients && this.paint.typename === 'GradientColor')
        this.paint.matrix = wrap(multiply(m, plain(this.paint.matrix)));
    }
  }

  /** Lists by kind that share one stack. The first item is on top. */
  abstract class Holder extends Item {
    pageItems: Any[] = [];
    private made(Kind: Any, more: object = {}): Any {
      return Object.assign(
        this.pageItems.filter((item) => item instanceof Kind),
        { add: () => this.put(new Kind()), ...more },
      );
    }
    put<T extends Item>(item: T): T {
      free(this);
      item.parent = this;
      this.pageItems.unshift(item);
      return item;
    }
    get pathItems() {
      return this.made(PathItem, {
        rectangle: (top: number, left: number, w: number, h: number) => {
          const path = this.put(new PathItem());
          for (const p of [
            [left, top],
            [left + w, top],
            [left + w, top - h],
            [left, top - h],
          ])
            Object.assign(path.pathPoints.add(), {
              anchor: p,
              leftDirection: p,
              rightDirection: p,
            });
          path.closed = true;
          return path;
        },
      });
    }
    get compoundPathItems() {
      return this.made(CompoundPathItem);
    }
    get groupItems() {
      return this.made(GroupItem);
    }
    get placedItems() {
      return this.made(PlacedItem);
    }
    get rasterItems() {
      return this.made(RasterItem);
    }
    get textFrames() {
      return this.made(TextFrame, {
        pointText: (at: number[]) => {
          const frame = this.put(new TextFrame());
          frame.kind = constants.TextType.POINTTEXT;
          frame.anchor = at;
          return frame;
        },
        areaText: (path: PathItem) => {
          path.remove();
          const frame = this.put(new TextFrame());
          frame.kind = constants.TextType.AREATEXT;
          frame.textPath = path;
          return frame;
        },
      });
    }
    get geometricBounds(): Bounds {
      return union(this.pageItems.map((item) => item.geometricBounds));
    }
    map(...change: [Matrix, boolean, boolean]) {
      for (const item of this.pageItems) item.map(...change);
    }
  }
  class CompoundPathItem extends Item {
    typename = 'CompoundPathItem';
    pathItems: Any = Object.assign([] as PathItem[], {
      add: () => {
        const path = new PathItem();
        path.parent = this;
        this.pathItems.push(path);
        return path;
      },
    });
    get geometricBounds(): Bounds {
      return union(this.pathItems.map((p: PathItem) => p.geometricBounds));
    }
    map(...change: [Matrix, boolean, boolean]) {
      for (const path of this.pathItems) path.map(...change);
    }
  }
  class GroupItem extends Holder {
    typename = 'GroupItem';
    private cut = false;
    get clipped() {
      return this.cut;
    }
    set clipped(value: boolean) {
      const [top] = this.pageItems;
      const path = top?.pathItems && !top.pageItems ? top.pathItems[0] : top;
      if (value && !path?.clipping) throw new Error('nothing cuts');
      this.cut = value;
    }
  }

  class RasterItem extends Item {
    typename = 'RasterItem';
    bytes = '';
    /** From the unit square, top left first, to the document. */
    place: Matrix = [1, 0, 0, 1, 0, 0];
    get geometricBounds(): Bounds {
      return around(
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ].map((p) => apply(this.place, p)),
      );
    }
    map(m: Matrix, _: boolean, moves: boolean) {
      if (moves) this.place = multiply(m, this.place);
    }
  }
  class PlacedItem extends RasterItem {
    typename = 'PlacedItem';
    set file(file: File) {
      this.bytes = disk.get(file.path)!;
      if (!this.bytes) throw new Error('no such file');
      this.place = [100, 0, 0, -100, 0, 0];
    }
    set position([x, y]: number[]) {
      this.place[4] = x;
      this.place[5] = y;
    }
    set width(w: number) {
      this.place[0] = w;
    }
    set height(h: number) {
      this.place[3] = -h;
    }
    embed() {
      const raster = new RasterItem();
      raster.bytes = this.bytes;
      raster.place = this.place;
      raster.parent = this.parent;
      const list = this.parent.pageItems;
      list[list.indexOf(this)] = raster;
      this.parent = null;
      for (const key of ['opacity', 'name', 'transform'])
        Object.defineProperty(this, key, {
          set() {
            throw new Error('this picture is gone');
          },
          get() {
            throw new Error('this picture is gone');
          },
        });
    }
  }

  const textFonts = fonts.map((font) => ({
    ...font,
    name: `${font.family}-${font.style}`.replace(/ /g, ''),
  }));
  const letters = () => ({
    textFont: textFonts[0],
    size: 12,
    leading: 14.4,
    autoLeading: true,
    tracking: 0,
    fillColor: new RGBColor(),
    strokeColor: null,
    strokeWeight: 0,
    underline: false,
    strikeThrough: false,
    capitalization: constants.FontCapsOption.NORMALCAPS,
  });
  class TextFrame extends Item {
    typename = 'TextFrame';
    kind = '';
    orientation = constants.TextOrientation.HORIZONTAL;
    firstBaseline = constants.FirstBaselineType.BASELINEASCENT;
    anchor = [0, 0];
    textPath: Any = null;
    matrix = new AiMatrix();
    characters: Any[] = [];
    private lines = {
      justification: constants.Justification.LEFT,
      spaceAfter: 0,
      hyphenation: true,
    };
    get contents() {
      return this.characters.map((c) => c.contents).join('');
    }
    set contents(text: string) {
      this.characters = text.split('').map((contents) => ({
        contents,
        characterAttributes: letters(),
      }));
    }
    get textRange(): Any {
      const { characters } = this;
      return {
        paragraphAttributes: this.lines,
        // Setting something sets it for every letter.
        characterAttributes: new Proxy(letters(), {
          set(target, key, value) {
            if (!(key in target)) throw new Error(`no ${String(key)}`);
            for (const c of characters) c.characterAttributes[key] = value;
            return true;
          },
        }),
      };
    }
    get geometricBounds(): Bounds {
      if (this.textPath) return this.textPath.geometricBounds;
      const rows = this.contents.split('\r');
      const { size, leading } = this.characters[0].characterAttributes;
      const w = Math.max(...rows.map((row) => row.length)) * size * 0.6;
      const h = rows.length * leading;
      const m = plain(this.matrix);
      const at = [m[0], m[1], m[2], m[3], ...this.anchor] as Matrix;
      return around(
        [
          [0, size],
          [w, size],
          [w, size - h],
          [0, size - h],
        ].map((p) => apply(at, p)),
      );
    }
    map(m: Matrix, _: boolean, moves: boolean) {
      if (!moves) return;
      this.anchor = apply(m, this.anchor);
      this.textPath?.map(m, false, true);
      const [a, b, c, d] = multiply(m, plain(this.matrix));
      this.matrix = wrap([a, b, c, d, 0, 0]);
    }
  }

  class Layer extends Holder {
    typename = 'Layer';
    visible = true;
    layers: Layer[] = [];
    remove() {
      this.parent.layers.splice(this.parent.layers.indexOf(this), 1);
    }
  }
  class Document {
    name = 'Untitled-1';
    layers: Any = Object.assign([] as Layer[], {
      add: () => {
        const layer = new Layer();
        layer.parent = this;
        this.layers.unshift(layer);
        return layer;
      },
    });
    artboards: Any;
    gradients = {
      add: () => {
        const stop = () => ({
          rampPoint: 0,
          midPoint: 50,
          opacity: 100,
          color: new RGBColor(),
        });
        const gradientStops: Any = Object.assign([stop(), stop()], {
          add: () => gradientStops.push(stop()),
        });
        return { type: constants.GradientType.LINEAR, gradientStops };
      },
    };
    constructor(w: number, h: number) {
      this.layers.add();
      this.artboards = Object.assign(
        [{ name: 'Artboard 1', artboardRect: [20, h, 20 + w, 0] }],
        {
          getActiveArtboardIndex: () => 0,
          add: (artboardRect: Bounds) => {
            const board = { name: '', artboardRect };
            this.artboards.push(board);
            return board;
          },
        },
      );
    }
    /** Every group, however deep. */
    get groupItems(): Any[] {
      const inside = (items: Any[]): Any[] =>
        items
          .filter((item) => item instanceof GroupItem)
          .flatMap((group) => [group, ...inside(group.pageItems)]);
      return this.layers.flatMap((layer: Layer) => inside(layer.pageItems));
    }
    imageCapture(file: File, bounds: Bounds, _options: Any) {
      if (!(bounds[2] > bounds[0] && bounds[1] > bounds[3]))
        throw new Error('nothing to capture');
      const all = this.layers.flatMap((layer: Layer) => layer.pageItems);
      const [one] = all;
      const whole = all.length === 1 && one instanceof RasterItem;
      disk.set(file.path, whole ? one.bytes : picture);
    }
    close() {
      documents.splice(documents.indexOf(this), 1);
    }
  }
  const documents: Any = Object.assign([] as Document[], {
    add: (_space: string, w: number, h: number) => {
      const doc = new Document(w, h);
      documents.push(doc);
      app.activeDocument = doc;
      return doc;
    },
  });
  const app: Any = {
    locale,
    documents,
    activeDocument: null,
    textFonts,
    coordinateSystem: constants.CoordinateSystem.ARTBOARDCOORDINATESYSTEM,
    getIdentityMatrix: () => new AiMatrix(),
    convertSampleColor: (_: string, [c, m, y, k]: number[]) =>
      [c, m, y].map((v) => 255 * (1 - v / 100) * (1 - k / 100)),
  };

  /** Presses the button that the next answer names. */
  class Window {
    private result = 2;
    private readonly parts: Any[] = [];
    add(type: string, _bounds?: Any, label?: Any) {
      const items: Any[] = [];
      const part: Any = {
        type,
        label,
        add: (_kind: string, _where: Any, name: string) => {
          this.parts.push({ label: name });
          items.push(name);
        },
        set selection(value: number[]) {
          part.chosen = value.map((index) => ({ index }));
        },
        get selection() {
          return part.chosen;
        },
      };
      this.parts.push(part);
      return part;
    }
    close(result: number) {
      this.result = result;
    }
    show() {
      const name = answers.shift();
      const part = this.parts.find(({ label }) => label === name);
      if (!part) throw new Error(`no button ${name}`);
      if (part.onClick) part.onClick();
      else this.result = 1;
      return this.result;
    }
  }

  const world: Record<string, unknown> = {
    ...constants,
    app,
    File,
    Folder: { temp: '/tmp', desktop: '/desktop' },
    Window,
    RGBColor,
    GradientColor,
    ImageCaptureOptions: class {},
    alert: (text: string) => messages.push(text),
    confirm: (text: string) => {
      messages.push(text);
      return answers.shift();
    },
  };
  /** Runs the companion and hands out its parts. */
  const load = (source: string): Any => {
    const calqoTest: Any = {};
    const names = Object.keys(world);
    new Function('calqoTest', ...names, source)(
      calqoTest,
      ...names.map((name) => world[name]),
    );
    return calqoTest;
  };
  return { load, app, documents, disk, messages, answers, constants };
}

export const toBinary = (bytes: Uint8Array): string => {
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
};
export const fromBinary = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(text, (letter) => letter.charCodeAt(0));
