/** Generous social-design limits, shared by disk/AI imports and raster exports.
 * Check raw input iteratively before migration, cloning, or recursive Zod parsing. */
export const DOCUMENT_LIMITS = {
  /** One `.calqo` or backup file. The whole file is held in memory as text, so
   * raising this needs a memory check (docs/performance/README.md). */
  fileBytes: 256 * 1024 * 1024,
  assetBytes: 32 * 1024 * 1024,
  assets: 512,
  artboards: 100,
  layers: 5_000,
  depth: 64,
  nodes: 250_000,
  stringLength: 1_000_000,
  dimension: 16_384,
  rasterPixels: 32_000_000,
} as const;

/** Limits for artwork from other apps. It is untrusted and can expand a lot,
 * so it is held to less than a project file. Placed assets must also fit the
 * project limits above. */
export const INTERCHANGE_LIMITS = {
  fileBytes: 128 * 1024 * 1024,
  phoneFileBytes: 24 * 1024 * 1024,
  /** Text of an SVG after unpacking, including its embedded images. */
  expandedBytes: 128 * 1024 * 1024,
  pages: 500,
  /** Pages converted in one import. */
  selectedPages: 50,
  /** Decoded pixels of one image, and of all images in one import. */
  imagePixels: 64_000_000,
  totalPixels: 192_000_000,
  nesting: 48,
  /** Objects read from one page. */
  nodes: 5_000,
  /** Anchors read from one page. */
  segments: 400_000,
  /** Drawing instructions on one PDF page. */
  operations: 1_000_000,
  milliseconds: 60_000,
} as const;

/** The file limit as shown in error messages. */
export const FILE_LIMIT_LABEL = `${DOCUMENT_LIMITS.fileBytes / 1024 ** 2} MB`;

/** Caps for per-layer collections, keyed by the field name that holds the
 * array. The raw pre-parse walk below enforces them without knowing the schema,
 * so a 1.0 batch that adds an array field must use one of these names or add
 * its own entry (roadmap-1.0 §4.6, §6 per-feature checklist). */
export const COLLECTION_LIMITS = {
  /** Background-removal colour passes (0.9). */
  passes: 256,
  /** Fixed color bands and curve handles. */
  hsl: 8,
  rgb: 5,
  r: 5,
  g: 5,
  b: 5,
  /** Non-destructive raster edit ops replayed into a derivative (§4.1). */
  rasterEdits: 256,
  coordinates: 8192,
  strokes: 128,
  /** Stacked shadows/glows in the effects stack (B2). */
  shadows: 16,
  stack: 16,
  /** Brush strokes in a painted layer mask (B3). */
  maskStrokes: 2_000,
  /** Cubic Bézier segments in one path layer (B6). */
  pathSegments: 20_000,
  /** Stacked outer outlines on one text layer (B7). */
  outlines: 4,
  /** Path baseline copied into a text layer (B7), as `pathSegments`. */
  segments: 20_000,
  /** Per-pair kerning adjustments on one text style (1.2). */
  kerningPairs: 256,
  /** Project typography styles that text layers can link to (1.2). */
  typographyStyles: 100,
  /** Project colour and spacing variables (1.2). */
  colors: 200,
  spacing: 100,
  /** Project components (1.2). */
  components: 200,
  /** Campaigns and their tables (1.3). */
  campaigns: 20,
  columns: 60,
  records: 100,
  fields: 200,
  formats: 20,
  made: 2_000,
} as const;

/** Styled ranges per locale on one text layer (1.2). They sit under locale
 * keys, so the raw walk above cannot see them; the schema enforces this. */
export const TEXT_RUN_LIMIT = 500;

const COLLECTION_LIMIT_ENTRIES = Object.entries(COLLECTION_LIMITS) as [
  keyof typeof COLLECTION_LIMITS,
  number,
][];

export function documentBudgetError(raw: unknown): string | null {
  const stack = [{ value: raw, depth: 0 }];
  let nodes = 0;
  let layers = 0;
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (++nodes > DOCUMENT_LIMITS.nodes || depth > DOCUMENT_LIMITS.depth)
      return 'Project is too complex or nested too deeply.';
    if (
      typeof value === 'string' &&
      value.length > DOCUMENT_LIMITS.stringLength
    )
      return 'Project contains text exceeding the supported size.';
    if (typeof value === 'number' && !Number.isFinite(value))
      return 'Project contains an unsupported numeric value.';
    if (!value || typeof value !== 'object') continue;
    if (Array.isArray(value)) {
      if (value.length > DOCUMENT_LIMITS.nodes)
        return 'Project contains an oversized collection.';
      for (const child of value) stack.push({ value: child, depth: depth + 1 });
      continue;
    }
    const record = value as Record<string, unknown>;
    for (const [key, limit] of COLLECTION_LIMIT_ENTRIES) {
      const collection = record[key];
      if (Array.isArray(collection) && collection.length > limit)
        return `Project contains a layer with too many ${key} (maximum ${limit.toLocaleString('en-US')}).`;
    }
    if (
      Array.isArray(record.artboards) &&
      record.artboards.length > DOCUMENT_LIMITS.artboards
    )
      return 'Project contains too many artboards (maximum 100).';
    if (
      Array.isArray(record.assets) &&
      record.assets.length > DOCUMENT_LIMITS.assets
    )
      return 'Project contains too many assets (maximum 512).';
    if (
      typeof record.type === 'string' &&
      'w' in record &&
      'h' in record &&
      ++layers > DOCUMENT_LIMITS.layers
    )
      return 'Project contains too many layers (maximum 5,000).';
    const width = record.w ?? record.width;
    const height = record.h ?? record.height;
    if (
      ('w' in record || Array.isArray(record.layers)) &&
      typeof width === 'number' &&
      typeof height === 'number' &&
      (Math.abs(width) > DOCUMENT_LIMITS.dimension ||
        Math.abs(height) > DOCUMENT_LIMITS.dimension ||
        Math.abs(width * height) > DOCUMENT_LIMITS.rasterPixels)
    ) {
      return 'Project dimensions exceed the supported canvas budget.';
    }
    const entries = Object.values(record);
    if (entries.length > DOCUMENT_LIMITS.nodes)
      return 'Project contains an oversized object.';
    for (const child of entries) stack.push({ value: child, depth: depth + 1 });
  }
  return null;
}

export function rasterBudgetError(
  width: number,
  height: number,
  scale: number,
): boolean {
  const w = Math.ceil(width * scale);
  const h = Math.ceil(height * scale);
  return (
    ![width, height, scale, w, h].every((n) => Number.isFinite(n) && n > 0) ||
    w > DOCUMENT_LIMITS.dimension ||
    h > DOCUMENT_LIMITS.dimension ||
    w * h > DOCUMENT_LIMITS.rasterPixels
  );
}

export function assertRasterBudget(
  width: number,
  height: number,
  scale: number,
): void {
  if (rasterBudgetError(width, height, scale)) {
    throw new Error(
      'Export exceeds the canvas budget. Choose a lower scale or smaller artboard.',
    );
  }
}

export const RETOUCH_LIMITS = {
  tile: 512,
  patch: 1024,
  preview: 1600,
  diameter: 256,
  coordinates: COLLECTION_LIMITS.coordinates,
  strokes: COLLECTION_LIMITS.strokes,
  prompt: 2000,
} as const;
