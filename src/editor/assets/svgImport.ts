import { DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import type { ImageLayer } from '@/lib/schema';
import { measureImageFile } from '@/lib/utils/imageAsset';
import {
  parseEmbeddedRasterHref,
  sanitizeSvg,
  SVG_NS,
  XLINK_NS,
} from '@/lib/utils/svg';

const SVG_MIME = 'image/svg+xml';
const INKSCAPE_NS = 'http://www.inkscape.org/namespaces/inkscape';
const ROOT_RASTER_ATTRIBUTES = new Set([
  'width',
  'height',
  'viewBox',
  'id',
  'version',
  'preserveAspectRatio',
]);
const IMAGE_RASTER_ATTRIBUTES = new Set([
  'id',
  'x',
  'y',
  'width',
  'height',
  'href',
  'xlink:href',
  'preserveAspectRatio',
]);
const GRAPHICS = new Set([
  'a',
  'circle',
  'ellipse',
  'g',
  'image',
  'line',
  'path',
  'polygon',
  'polyline',
  'rect',
  'svg',
  'switch',
  'text',
  'use',
]);

type Frame = { x: number; y: number; width: number; height: number };
type SvgPart = {
  name: string;
  blob: Blob;
  frame: Frame;
  fit?: ImageLayer['fit'];
  imageSize?: { width: number; height: number };
};

function parseSvgRoot(markup: string): Element {
  if (/<!DOCTYPE/i.test(markup))
    throw new Error('Unsupported SVG document type.');
  const doc = new DOMParser().parseFromString(markup, SVG_MIME);
  const root = doc.documentElement;
  if (
    root.localName !== 'svg' ||
    (root.namespaceURI !== SVG_NS && root.namespaceURI !== null) ||
    doc.querySelector('parsererror')
  ) {
    throw new Error('Invalid SVG document.');
  }
  return root;
}

function length(value: string | null, missing = NaN): number {
  if (value === null) return missing;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:px)?$/i.test(value.trim()))
    return NaN;
  return parseFloat(value);
}

function viewport(root: Element) {
  const box = root
    .getAttribute('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const viewBox =
    box?.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0
      ? { x: box[0], y: box[1], width: box[2], height: box[3] }
      : null;
  const w = length(root.getAttribute('width'));
  const h = length(root.getAttribute('height'));
  const width = Number.isFinite(w) && w > 0 ? w : (viewBox?.width ?? 240);
  const height = Number.isFinite(h) && h > 0 ? h : (viewBox?.height ?? 240);
  return { frame: { x: 0, y: 0, width, height }, viewBox };
}

function href(element: Element): string | null {
  return (
    element.getAttribute('href') ?? element.getAttributeNS(XLINK_NS, 'href')
  );
}

function layerName(element: Element): string | undefined {
  return (
    element.getAttributeNS(INKSCAPE_NS, 'label')?.trim() ||
    Array.from(element.children)
      .find((child) => child.localName === 'title')
      ?.textContent?.trim() ||
    element.id ||
    undefined
  );
}

function rasterCandidate(element: Element, bounds: Frame) {
  const aspect = element
    .getAttribute('preserveAspectRatio')
    ?.trim()
    .replace(/\s+/g, ' ');
  if (
    element.localName !== 'image' ||
    element.namespaceURI !== SVG_NS ||
    Array.from(element.attributes).some(
      (attr) => !IMAGE_RASTER_ATTRIBUTES.has(attr.name),
    ) ||
    (aspect && !['none', 'xMidYMid', 'xMidYMid meet'].includes(aspect))
  )
    return null;

  const x = length(element.getAttribute('x'), 0) - bounds.x;
  const y = length(element.getAttribute('y'), 0) - bounds.y;
  const width = length(element.getAttribute('width'));
  const height = length(element.getAttribute('height'));
  if (!(
    x >= 0 &&
    y >= 0 &&
    width > 0 &&
    height > 0 &&
    x + width <= bounds.width &&
    y + height <= bounds.height
  ))
    return null;
  const raster = parseEmbeddedRasterHref(href(element) ?? '');
  const fit: ImageLayer['fit'] = aspect === 'none' ? 'stretch' : 'contain';
  return raster && { ...raster, x, y, width, height, fit };
}

/** Pixelmator and similar editors export named, positioned embedded images.
 * Preserve their pixels and bounds as native Calqo image layers. SVG features
 * that require a renderer (such as transforms and clipping) use SVG assets. */
async function rasterParts(
  root: Element,
  name: string,
): Promise<SvgPart[] | null> {
  const { frame, viewBox } = viewport(root);
  const aspect = root
    .getAttribute('preserveAspectRatio')
    ?.trim()
    .replace(/\s+/g, ' ');
  if (
    Array.from(root.attributes).some(
      (attr) =>
        attr.namespaceURI !== 'http://www.w3.org/2000/xmlns/' &&
        !ROOT_RASTER_ATTRIBUTES.has(attr.name),
    ) ||
    (aspect && !['xMidYMid', 'xMidYMid meet'].includes(aspect)) ||
    (root.hasAttribute('viewBox') && !viewBox) ||
    ['width', 'height'].some(
      (key) => root.hasAttribute(key) && !(length(root.getAttribute(key)) > 0),
    )
  )
    return null;

  const bounds = viewBox ?? frame;
  const children = Array.from(root.children).filter(
    (child) => !['title', 'desc'].includes(child.localName),
  );
  if (children.length === 0 || children.length > DOCUMENT_LIMITS.assets)
    return null;
  const candidates = children.map((child) => rasterCandidate(child, bounds));
  if (!candidates.every((candidate) => candidate !== null)) return null;

  const scale = Math.min(
    frame.width / bounds.width,
    frame.height / bounds.height,
  );
  const offsetX = (frame.width - bounds.width * scale) / 2;
  const offsetY = (frame.height - bounds.height * scale) / 2;
  const parts: SvgPart[] = [];
  for (const [index, candidate] of candidates.entries()) {
    const bytes = Uint8Array.from(atob(candidate.base64), (char) =>
      char.charCodeAt(0),
    );
    const blob = new Blob([bytes], { type: candidate.mimeType });
    const { width, height } = await measureImageFile(blob);
    if (!width || !height)
      throw new Error('An embedded SVG image could not be decoded.');
    parts.push({
      name:
        layerName(children[index]) ??
        (children.length === 1 ? name : `${name} ${index + 1}`),
      blob,
      frame: {
        x: offsetX + candidate.x * scale,
        y: offsetY + candidate.y * scale,
        width: candidate.width * scale,
        height: candidate.height * scale,
      },
      fit: candidate.fit,
      imageSize: { width, height },
    });
  }
  return parts;
}

function canSplitSvg(root: Element, artwork: Element[]) {
  if (
    artwork.length < 2 ||
    artwork.length > DOCUMENT_LIMITS.assets ||
    !artwork.some((element) => ['g', 'image'].includes(element.localName)) ||
    ['opacity', 'mask', 'filter', 'clip-path'].some((name) =>
      root.hasAttribute(name),
    ) ||
    /(?:opacity|mask|filter|clip-path)\s*:/i.test(
      root.getAttribute('style') ?? '',
    )
  )
    return false;

  // Keep the original composition when a fragment depends on drawable content
  // that would disappear from another layer's standalone SVG.
  const owners = new Map<string, Element>();
  for (const layer of artwork) {
    for (const element of [layer, ...layer.querySelectorAll('[id]')]) {
      if (element.id) owners.set(element.id, layer);
    }
  }
  return !Array.from(root.children).some((section) => {
    const referencesAnotherLayer = (id: string) => {
      const owner = owners.get(id);
      return owner !== undefined && owner !== section;
    };
    return [section, ...section.querySelectorAll('*')].some((element) =>
      Array.from(element.attributes).some((attr) => {
        if (
          attr.name === 'mix-blend-mode' ||
          /mix-blend-mode\s*:/i.test(attr.value)
        )
          return true;
        if (attr.localName === 'href')
          return (
            attr.value.startsWith('#') &&
            referencesAnotherLayer(attr.value.slice(1))
          );
        return Array.from(
          attr.value.matchAll(/url\(\s*['"]?#([\w.:-]+)['"]?\s*\)/gi),
        ).some((match) => referencesAnotherLayer(match[1]));
      }),
    );
  });
}

/** Prepare layers in SVG paint order, in coordinates relative to the viewport. */
export async function prepareSvgImport(blob: Blob, filename: string) {
  if (blob.size > DOCUMENT_LIMITS.assetBytes)
    throw new Error('SVG exceeds the asset size limit.');
  const raw = await blob.text();
  const original = parseSvgRoot(raw);
  const name = filename.replace(/\.svg$/i, '') || 'SVG';
  const embedded = await rasterParts(original, name);
  if (embedded) return { frame: viewport(original).frame, parts: embedded };

  const root = parseSvgRoot(sanitizeSvg(raw));
  const { frame } = viewport(root);
  const artwork = Array.from(root.children).filter((element) =>
    GRAPHICS.has(element.localName),
  );
  const paintable = Array.from(
    root.querySelectorAll(
      'circle, ellipse, image, line, path, polygon, polyline, rect, text, use',
    ),
  );
  if (
    !artwork.length ||
    !paintable.some((element) => element.localName !== 'image' || href(element))
  ) {
    throw new Error('SVG contains no importable artwork.');
  }
  // Give percentage-sized SVGs a stable intrinsic size in Calqo's image renderer.
  root.setAttribute('width', String(frame.width));
  root.setAttribute('height', String(frame.height));
  const serializer = new XMLSerializer();
  const asPart = (svg: Element, partName: string): SvgPart => ({
    name: partName,
    blob: new Blob([serializer.serializeToString(svg)], { type: SVG_MIME }),
    frame,
  });
  if (!canSplitSvg(root, artwork))
    return { frame, parts: [asPart(root, name)] };

  const names = new Map(
    Array.from(original.children, (element) => [
      element.id,
      layerName(element),
    ]),
  );
  const shared = Array.from(root.children).filter(
    (child) => !GRAPHICS.has(child.localName),
  );
  const parts: SvgPart[] = [];
  let bytes = 0;
  for (const [index, element] of artwork.entries()) {
    const layerRoot = root.cloneNode(false) as Element;
    layerRoot.append(
      ...shared.map((child) => child.cloneNode(true)),
      element.cloneNode(true),
    );
    const partName =
      (element.id && names.get(element.id)) ||
      layerName(element) ||
      `${name} ${index + 1}`;
    const part = asPart(layerRoot, partName);
    bytes += part.blob.size;
    if (bytes > DOCUMENT_LIMITS.assetBytes) {
      return { frame, parts: [asPart(root, name)] };
    }
    parts.push(part);
  }
  return { frame, parts };
}
