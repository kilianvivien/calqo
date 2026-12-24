/**
 * A small stand-in for the document that Figma gives to plugins. It keeps the
 * tree, copies components, and enforces the rules that a plugin trips over:
 * fonts are loaded before text is changed, sizes go through `resize`, sizing is
 * only for nodes in an auto layout frame. It lays nothing out.
 */

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Transform = [[number, number, number], [number, number, number]];

const HOLDERS = ['PAGE', 'FRAME', 'GROUP', 'COMPONENT', 'INSTANCE'];
const LAYOUTS = ['FRAME', 'COMPONENT', 'INSTANCE'];

export function fakeFigma() {
  let count = 0;
  const loaded = new Set<string>();
  const images = new Map<string, Uint8Array>();
  const variables: Any[] = [];
  const collections: Any[] = [];
  const styles: Any[] = [];
  const nextId = () => `${1 + Math.floor(count / 100)}:${++count}`;
  const face = ({ family, style }: Any) => `${family}/${style}`;

  class Item {
    data = new Map<string, string>();
    constructor(public id: string) {}
    getPluginData(name: string) {
      return this.data.get(name) ?? '';
    }
    setPluginData(name: string, value: string) {
      this.data.set(name, value);
    }
  }

  class Node extends Item {
    name = '';
    parent: Node | null = null;
    children?: Node[];
    visible = true;
    locked = false;
    opacity = 1;
    blendMode = 'PASS_THROUGH';
    isMask = false;
    maskType = 'ALPHA';
    effects: Any[] = [];
    fills: Any[] = [];
    strokes: Any[] = [];
    strokeWeight = 1;
    strokeAlign = 'INSIDE';
    strokeJoin = 'MITER';
    strokeCap = 'NONE';
    dashPattern: number[] = [];
    reactions: Any[] = [];
    constraints: Any = { horizontal: 'MIN', vertical: 'MIN' };
    topLeftRadius = 0;
    topRightRadius = 0;
    bottomLeftRadius = 0;
    bottomRightRadius = 0;
    layoutPositioning = 'AUTO';
    boundVariables: Any = {};
    // Frames
    layoutGrids: Any[] = [];
    clipsContent = true;
    _layoutMode = 'NONE';
    layoutWrap = 'NO_WRAP';
    itemSpacing = 0;
    paddingTop = 0;
    paddingRight = 0;
    paddingBottom = 0;
    paddingLeft = 0;
    counterAxisAlignItems = 'MIN';
    primaryAxisAlignItems = 'MIN';
    detachedInfo: Any = null;
    main: Node | null = null;
    remote = false;
    sizing = ['FIXED', 'FIXED'];
    matrix: Transform = [
      [1, 0, 0],
      [0, 1, 0],
    ];
    size = [100, 100];
    // Shapes
    arcData = { startingAngle: 0, endingAngle: 2 * Math.PI, innerRadius: 0 };
    vectorPaths: Any[] = [];
    // Text
    runs: Any[] = [];
    textAutoResize = 'WIDTH_AND_HEIGHT';
    textTruncation = 'DISABLED';
    textAlignHorizontal = 'LEFT';
    textAlignVertical = 'TOP';
    paragraphSpacing = 0;

    constructor(
      public type: string,
      id = nextId(),
    ) {
      super(id);
      if (HOLDERS.includes(type)) this.children = [];
      else delete this.children;
      if (type === 'TEXT') {
        this.name = 'Text';
        this.runs = [
          {
            characters: '',
            fontName: { family: 'Inter', style: 'Regular' },
            fontSize: 12,
            letterSpacing: { unit: 'PERCENT', value: 0 },
            lineHeight: { unit: 'AUTO' },
            textDecoration: 'NONE',
            textCase: 'ORIGINAL',
            fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }],
            listOptions: { type: 'NONE' },
            textStyleId: '',
          },
        ];
        // The text's fills are those of its runs.
        delete (this as Any).fills;
        Object.defineProperty(this, 'fills', {
          get: () => this.runs[0].fills,
          set: (fills) => this.runs.forEach((run) => (run.fills = fills)),
        });
      }
      if (type === 'RECTANGLE' || type === 'ELLIPSE' || type === 'VECTOR') {
        this.fills = [{ type: 'SOLID', color: { r: 0.8, g: 0.8, b: 0.8 } }];
        this.blendMode = 'NORMAL';
      }
      if (type === 'FRAME')
        this.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
      if (!LAYOUTS.includes(type)) delete (this as Any).detachedInfo;
      if (type === 'PAGE') this.matrix = this.matrix.slice() as Transform;
    }

    // --- Tree

    drop() {
      if (this.parent)
        this.parent.children = this.parent.children!.filter((n) => n !== this);
      this.parent = null;
    }
    appendChild(node: Node) {
      if (this.type === 'INSTANCE') throw new Error('Cannot change instances');
      node.drop();
      node.parent = this;
      this.children!.push(node);
    }
    remove() {
      this.drop();
    }

    // --- Box

    get width(): number {
      if (this.type === 'GROUP') return this.span()[2];
      if (this.type === 'VECTOR') return this.outline()[0];
      return this.size[0];
    }
    get height(): number {
      if (this.type === 'GROUP') return this.span()[3];
      if (this.type === 'VECTOR') return this.outline()[1];
      return this.size[1];
    }
    private outline() {
      const all = this.vectorPaths
        .flatMap(({ data }) => data.match(/-?[\d.]+(e-?\d+)?/g) ?? [])
        .map(Number);
      const axis = (k: number) => all.filter((_, i) => i % 2 === k);
      return [Math.max(0, ...axis(0)), Math.max(0, ...axis(1))];
    }
    /** What is inside a group, measured from the frame around it. */
    private span() {
      const boxes = this.children!.map((node) => {
        const [[a, c, e], [b, d, f]] = node.relativeTransform;
        const [w, h] = [node.width, node.height];
        const xs = [e, e + a * w, e + c * h, e + a * w + c * h];
        const ys = [f, f + b * w, f + d * h, f + b * w + d * h];
        return [
          Math.min(...xs),
          Math.min(...ys),
          Math.max(...xs),
          Math.max(...ys),
        ];
      });
      const x = Math.min(...boxes.map((b) => b[0]));
      const y = Math.min(...boxes.map((b) => b[1]));
      return [
        x,
        y,
        Math.max(...boxes.map((b) => b[2])) - x,
        Math.max(...boxes.map((b) => b[3])) - y,
      ];
    }
    get relativeTransform(): Transform {
      if (this.type !== 'GROUP') return this.matrix;
      const [x, y] = this.span();
      return [
        [1, 0, x],
        [0, 1, y],
      ];
    }
    set relativeTransform(to: Transform) {
      if (this.type === 'GROUP') {
        const [x, y] = this.span();
        const [dx, dy] = [to[0][2] - x, to[1][2] - y];
        for (const node of this.children!) {
          const [[a, c, e], [b, d, f]] = node.relativeTransform;
          node.relativeTransform = [
            [a, c, e + dx],
            [b, d, f + dy],
          ];
        }
        return;
      }
      if (Math.abs(Math.hypot(to[0][0], to[1][0]) - 1) > 1e-6)
        throw new Error('A transform cannot scale');
      this.matrix = to;
    }
    get x() {
      return this.relativeTransform[0][2];
    }
    set x(x: number) {
      this.matrix = [[this.matrix[0][0], this.matrix[0][1], x], this.matrix[1]];
    }
    get y() {
      return this.relativeTransform[1][2];
    }
    set y(y: number) {
      this.matrix = [this.matrix[0], [this.matrix[1][0], this.matrix[1][1], y]];
    }
    get rotation() {
      return 0;
    }
    get absoluteTransform(): Transform {
      return this.relativeTransform;
    }
    get absoluteBoundingBox() {
      const { x, y, width, height } = this;
      return { x, y, width, height };
    }
    resize(width: number, height: number) {
      if (width < 0.01 || height < 0.01) throw new Error('Too small');
      this.size = [width, height];
    }

    // --- Auto layout

    get layoutMode() {
      return this._layoutMode;
    }
    set layoutMode(mode: string) {
      this._layoutMode = mode;
      this.sizing = ['HUG', 'HUG'];
    }
    private size_(axis: number, value: string) {
      const inside = this.parent && this.parent._layoutMode !== 'NONE';
      if (value === 'FILL' && !inside)
        throw new Error('FILL needs an auto layout parent');
      if (
        value === 'HUG' &&
        this.type !== 'TEXT' &&
        this._layoutMode === 'NONE'
      )
        throw new Error('HUG needs auto layout');
      this.sizing[axis] = value;
    }
    get layoutSizingHorizontal() {
      return this.sizing[0];
    }
    set layoutSizingHorizontal(value: string) {
      this.size_(0, value);
    }
    get layoutSizingVertical() {
      return this.sizing[1];
    }
    set layoutSizingVertical(value: string) {
      this.size_(1, value);
    }
    setBoundVariable(field: string, variable: Any) {
      this.boundVariables = {
        ...this.boundVariables,
        [field]: { type: 'VARIABLE_ALIAS', id: variable.id },
      };
    }

    // --- Text

    private touch(...fonts: Any[]) {
      for (const font of [...this.runs.map((run) => run.fontName), ...fonts])
        if (!loaded.has(face(font)))
          throw new Error(`Font not loaded: ${face(font)}`);
    }
    get characters() {
      return this.runs.map((run) => run.characters).join('');
    }
    set characters(text: string) {
      this.touch();
      this.runs = [{ ...this.runs[0], characters: text }];
    }
    get fontName() {
      return this.runs[0].fontName;
    }
    set fontName(font: Any) {
      if (!loaded.has(face(font))) throw new Error('Font not loaded');
      this.runs.forEach((run) => (run.fontName = font));
    }
    private range(start: number, end: number, change: Any) {
      this.touch();
      let at = 0;
      this.runs = this.runs.flatMap((run) => {
        const { characters: text } = run;
        const from = Math.max(0, start - at);
        const to = Math.min(text.length, end - at);
        at += text.length;
        if (from >= to) return [run];
        return [
          { ...run, characters: text.slice(0, from) },
          { ...run, ...change, characters: text.slice(from, to) },
          { ...run, characters: text.slice(to) },
        ].filter(({ characters }) => characters);
      });
    }
    getStyledTextSegments() {
      return this.runs
        .filter((run) => run.characters)
        .map((run) => ({
          ...run,
          fontWeight: /bold/i.test(run.fontName.style) ? 700 : 400,
        }));
    }
    async setTextStyleIdAsync(id: string) {
      this.runs.forEach((run) => (run.textStyleId = id));
    }

    // --- Components

    async getMainComponentAsync() {
      return this.main;
    }
    createInstance() {
      const id = nextId();
      const copy = (from: Node, to: Node) => {
        for (const name of Object.keys(from) as (keyof Node)[]) {
          if (['id', 'type', 'parent', 'children', 'fills'].includes(name))
            continue;
          const value = from[name] as Any;
          (to as Any)[name] =
            name === 'data' || name === 'main'
              ? value instanceof Map
                ? new Map(value)
                : value
              : structuredClone(value);
        }
        to.fills = structuredClone(from.fills);
        if (from.children)
          to.children = from.children.map((child) => {
            const inner = child.id.startsWith('I')
              ? child.id.slice(1)
              : child.id;
            const made = new Node(child.type, `I${id};${inner}`);
            copy(child, made);
            made.parent = to;
            return made;
          });
      };
      const instance = new Node('INSTANCE', id);
      copy(this, instance);
      instance.data = new Map();
      instance.main = this;
      page.appendChild(instance);
      return instance;
    }
    async exportAsync() {
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...utf8(this.id)]);
    }
  }

  // Setters of a text range or all of it, which only differ by name.
  for (const [name, field] of [
    ['FontName', 'fontName'],
    ['FontSize', 'fontSize'],
    ['LineHeight', 'lineHeight'],
    ['LetterSpacing', 'letterSpacing'],
    ['TextDecoration', 'textDecoration'],
    ['Fills', 'fills'],
  ]) {
    (Node.prototype as Any)[`setRange${name}`] = function (
      start: number,
      end: number,
      value: Any,
    ) {
      this.range(start, end, { [field]: value });
    };
    if (field !== 'fills' && field !== 'fontName')
      Object.defineProperty(Node.prototype, field, {
        configurable: true,
        get(this: Node) {
          return this.runs[0]?.[field];
        },
        set(this: Node, value) {
          this.runs.forEach((run) => (run[field] = value));
        },
      });
  }
  (Node.prototype as Any).setRangeTextStyleIdAsync = async function (
    start: number,
    end: number,
    id: string,
  ) {
    this.range(start, end, { textStyleId: id });
  };

  const utf8 = (text: string) => [...text].map((char) => char.charCodeAt(0));
  const root = new Item('0:0') as Any;
  root.name = 'Brand file';
  root.children = [] as Node[];
  let page: Node;
  const addPage = () => {
    const made = new Node('PAGE');
    made.name = 'Page';
    (made as Any).selection = [];
    made.remove = () => {
      root.children = root.children.filter((n: Node) => n !== made);
    };
    root.children.push(made);
    return made;
  };
  page = addPage();
  const create = (type: string) => () => {
    const node = new Node(type);
    page.appendChild(node);
    return node;
  };

  const figma = {
    root,
    get currentPage() {
      return page;
    },
    async setCurrentPageAsync(next: Node) {
      page = next;
    },
    viewport: { scrollAndZoomIntoView() {} },
    createPage: addPage,
    createFrame: create('FRAME'),
    createComponent: () => {
      const node = create('COMPONENT')();
      node.fills = [];
      return node;
    },
    createRectangle: create('RECTANGLE'),
    createEllipse: create('ELLIPSE'),
    createVector: create('VECTOR'),
    createText: create('TEXT'),
    group(nodes: Node[], parent: Node) {
      if (!nodes.length) throw new Error('A group cannot be empty');
      const group = new Node('GROUP');
      parent.appendChild(group);
      nodes.forEach((node) => group.appendChild(node));
      return group;
    },
    createImage(bytes: Uint8Array) {
      let hash = 5381;
      for (const byte of bytes) hash = ((hash * 33) ^ byte) >>> 0;
      const name = `img${hash.toString(16)}`;
      images.set(name, bytes);
      return { hash: name };
    },
    getImageByHash(hash: string) {
      const bytes = images.get(hash);
      return bytes ? { hash, getBytesAsync: async () => bytes } : null;
    },
    async listAvailableFontsAsync() {
      return ['Inter', 'Lora'].flatMap((family) =>
        ['Regular', 'Bold', 'Italic', 'Bold Italic'].map((style) => ({
          fontName: { family, style },
        })),
      );
    },
    async loadFontAsync(font: Any) {
      if (!['Inter', 'Lora'].includes(font.family))
        throw new Error(`Unknown font ${font.family}`);
      loaded.add(face(font));
    },
    createTextStyle() {
      const style = new Item(`S:${++count}`) as Any;
      style.remove = () => styles.splice(styles.indexOf(style), 1);
      styles.push(style);
      return style;
    },
    getLocalTextStylesAsync: async () => [...styles],
    getStyleByIdAsync: async (id: string) =>
      styles.find((style) => style.id === id) ?? null,
    variables: {
      createVariableCollection(name: string) {
        const made = new Item(`C:${++count}`) as Any;
        made.name = name;
        made.defaultModeId = `${made.id}/0`;
        made.remove = () => collections.splice(collections.indexOf(made), 1);
        collections.push(made);
        return made;
      },
      createVariable(name: string, collection: Any, resolvedType: string) {
        const made = new Item(`V:${++count}`) as Any;
        Object.assign(made, {
          name,
          resolvedType,
          variableCollectionId: collection.id,
          valuesByMode: {},
          setValueForMode(mode: string, value: Any) {
            made.valuesByMode[mode] = value;
          },
          resolveForConsumer: () => ({
            value: Object.values(made.valuesByMode)[0],
            resolvedType,
          }),
          remove: () => variables.splice(variables.indexOf(made), 1),
        });
        variables.push(made);
        return made;
      },
      setBoundVariableForPaint: (paint: Any, field: string, variable: Any) => ({
        ...paint,
        boundVariables: {
          [field]: { type: 'VARIABLE_ALIAS', id: variable.id },
        },
      }),
      getVariableByIdAsync: async (id: string) =>
        variables.find((entry) => entry.id === id) ?? null,
      getLocalVariablesAsync: async () => [...variables],
      getLocalVariableCollectionsAsync: async () => [...collections],
    },
  };

  const walk = (node: Any): Any[] => [
    node,
    ...(node.children ?? []).flatMap(walk),
  ];
  return {
    figma,
    variables,
    collections,
    styles,
    images,
    /** The first node with this name on the page that is open. */
    find: (name: string) => walk(page).find((node) => node.name === name),
    all: () => walk(page),
  };
}
