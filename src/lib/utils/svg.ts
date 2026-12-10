import createDOMPurify from 'dompurify';

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const XLINK_NS = 'http://www.w3.org/1999/xlink';
export const SVG_MIME = 'image/svg+xml';
export const MAX_SVG_MARKUP_LENGTH = 2 * 1024 * 1024;
const SVG_DEFAULT_SIZE = 240;
const PIXELS_PER_UNIT: Record<string, number> = {
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  pt: 96 / 72,
  pc: 16,
};
let purifier: ReturnType<typeof createDOMPurify> | undefined;

export function isSvgFile(file: File): boolean {
  return file.type === SVG_MIME || /\.svg$/i.test(file.name);
}

export function parseSvgRoot(markup: string): Element | null {
  if (/<!DOCTYPE/i.test(markup)) return null;
  const doc = new DOMParser().parseFromString(markup, SVG_MIME);
  const root = doc.documentElement;
  return root.localName === 'svg' &&
    (root.namespaceURI === SVG_NS || root.namespaceURI === null) &&
    !doc.querySelector('parsererror')
    ? root
    : null;
}

export function svgLength(value: string | null, missing = NaN): number {
  if (value === null) return missing;
  const match =
    /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|in|cm|mm|q|pt|pc)?$/i.exec(
      value.trim(),
    );
  if (!match) return NaN;
  return Number(match[1]) * PIXELS_PER_UNIT[match[2]?.toLowerCase() ?? 'px'];
}

/** Intrinsic dimensions from the outer viewport and its aspect ratio. */
export function readSvgViewport(root: Element) {
  const box = root
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const viewBox =
    box?.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0
      ? { x: box[0], y: box[1], width: box[2], height: box[3] }
      : null;
  const width = svgLength(root.getAttribute('width'));
  const height = svgLength(root.getAttribute('height'));
  const hasWidth = Number.isFinite(width) && width > 0;
  const hasHeight = Number.isFinite(height) && height > 0;
  return {
    viewBox,
    frame: {
      x: 0,
      y: 0,
      width: hasWidth
        ? width
        : viewBox
          ? hasHeight
            ? height * (viewBox.width / viewBox.height)
            : viewBox.width
          : SVG_DEFAULT_SIZE,
      height: hasHeight
        ? height
        : viewBox
          ? hasWidth
            ? width * (viewBox.height / viewBox.width)
            : viewBox.height
          : SVG_DEFAULT_SIZE,
    },
  };
}

/** Only local, base64-encoded raster files with a matching signature. */
export function parseEmbeddedRasterHref(value: string) {
  const url = value.trimStart();
  const match = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(url);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const base64 = url.slice(match[0].length).replace(/[\t\n\f\r ]/g, '');
  if (base64.length < 16 || !/^[a-z\d+/]+={0,2}$/i.test(base64)) return null;
  if (
    base64.length % 4 === 1 ||
    (base64.endsWith('=') && base64.length % 4 !== 0)
  )
    return null;
  const header = atob(base64.slice(0, 16));
  const matches =
    (mimeType === 'image/png' && header.startsWith('\x89PNG\r\n\x1a\n')) ||
    (mimeType === 'image/jpeg' && header.startsWith('\xff\xd8\xff')) ||
    (mimeType === 'image/webp' &&
      header.startsWith('RIFF') &&
      header.endsWith('WEBP'));
  return matches ? { mimeType, base64 } : null;
}

/** Parsed SVG sanitation is shared by upload, AI, restored and saved assets.
 * Allow same-document references and embedded raster images, without fetching URLs. */
export function sanitizeSvg(raw: string): string {
  if (raw.length > MAX_SVG_MARKUP_LENGTH || typeof window === 'undefined') return '';
  if (!purifier) {
    purifier = createDOMPurify(window);
    purifier.addHook('uponSanitizeAttribute', (node, data) => {
      const name = data.attrName.toLowerCase();
      const value = data.attrValue.trim();
      if (name === 'href' || name === 'xlink:href') {
        const raster =
          node.namespaceURI === SVG_NS && node.localName === 'image'
            ? parseEmbeddedRasterHref(value)
            : null;
        if (raster)
          data.attrValue = `data:${raster.mimeType};base64,${raster.base64}`;
        else data.keepAttr = /^#[a-zA-Z0-9_.:-]+$/.test(value);
        return;
      }
      // CSS escapes/comments can hide URL tokens. Keep ordinary inline styling,
      // but reject obfuscation and every non-fragment resource reference.
      if (
        /^(style|fill|stroke|filter|clip-path|mask|marker.*|cursor)$/.test(
          name,
        ) ||
        /url\s*\(/i.test(value)
      ) {
        const withoutFragments = value.replace(
          /url\(\s*['"]?#[a-zA-Z0-9_.:-]+['"]?\s*\)/gi,
          '',
        );
        if (
          /[\\@]|\/\*|url\s*\(|expression\s*\(|(?:https?|data|javascript):/i.test(
            withoutFragments,
          )
        )
          data.keepAttr = false;
      }
    });
  }
  const open = raw.search(/<svg[\s>]/i);
  const close = raw.toLowerCase().lastIndexOf('</svg>');
  if (open < 0 || close < open) return '';
  const clean = purifier.sanitize(raw.slice(open, close + 6), {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['use'],
    FORBID_TAGS: [
      'style',
      'foreignObject',
      'script',
      'iframe',
      'animate',
      'animateMotion',
      'animateTransform',
      'set',
    ],
    ALLOW_DATA_ATTR: false,
  });
  const root = parseSvgRoot(clean);
  if (!root) return '';
  root.setAttribute('xmlns', SVG_NS);
  return new XMLSerializer().serializeToString(root);
}

/** Tint explicit paints without modifying embedded images, ids, or text. */
export function recolorSvg(svg: string, color: string): string {
  const swatch = document.createElement('span').style;
  swatch.color = color;
  if (!swatch.color || /[\\@]|\/\*|\b(?:url|var)\s*\(/i.test(color)) return svg;

  const root = new DOMParser().parseFromString(svg, SVG_MIME).documentElement;
  if (root.localName === 'parsererror') return svg;
  const tintable = (value: string | null) =>
    value &&
    !/^(?:none|transparent|inherit|initial|unset|revert(?:-layer)?)$/i.test(
      value.trim(),
    );
  const elements: Element[] = [root];
  while (elements.length > 0) {
    const element = elements.pop()!;
    if (['mask', 'clipPath', 'filter'].includes(element.localName)) continue;
    const style = (element as SVGElement).style;
    for (const paint of ['fill', 'stroke']) {
      if (tintable(element.getAttribute(paint)))
        element.setAttribute(paint, color);
      if (style && tintable(style.getPropertyValue(paint))) {
        style.setProperty(paint, color, style.getPropertyPriority(paint));
      }
    }
    for (const child of element.children) elements.push(child);
  }
  return new XMLSerializer().serializeToString(root);
}

/** Detect constructs Calqo refuses from AI-generated SVG before sanitising, so
 * unsafe provider output is visible instead of silently rewritten. */
export function hasDisallowedSvgMarkup(raw: string): boolean {
  return (
    /<\s*(script|foreignObject|iframe)[\s>/]/i.test(raw) ||
    /\son\w+\s*=/i.test(raw) ||
    /javascript:/i.test(raw) ||
    /(href|xlink:href)\s*=\s*["'](?!#)[^"']+["']/i.test(raw)
  );
}

/** Returns true when the string looks like usable SVG markup. */
export function looksLikeSvg(raw: string): boolean {
  return /<svg[\s>]/i.test(raw) && /<\/svg>/i.test(raw);
}

/** Best-effort intrinsic size for single-SVG insertion. */
export function extractSvgSize(svg: string): { width: number; height: number } {
  const root = parseSvgRoot(svg);
  if (root) {
    const {
      frame: { width, height },
    } = readSvgViewport(root);
    if (
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0
    ) {
      return { width, height };
    }
  }
  return { width: SVG_DEFAULT_SIZE, height: SVG_DEFAULT_SIZE };
}
