import { DOCUMENT_LIMITS } from '@/lib/schema/budgets';
import type { ImageLayer } from '@/lib/schema';
import { measureImageFile } from '@/lib/utils/imageAsset';
import {
  MAX_SVG_MARKUP_LENGTH,
  parseEmbeddedRasterHref,
  parseSvgRoot,
  readSvgViewport,
  sanitizeSvg,
  svgLength,
  SVG_MIME,
  SVG_NS,
  XLINK_NS,
} from '@/lib/utils/svg';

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
  'display',
  'preserveAspectRatio',
]);
const CONTAINERS = new Set(['a', 'g', 'svg', 'switch']);
const DRAWABLES = new Set([
  'circle',
  'ellipse',
  'image',
  'line',
  'path',
  'polygon',
  'polyline',
  'rect',
  'text',
  'use',
]);
const GRAPHICS = new Set([...CONTAINERS, ...DRAWABLES]);

type Frame = { x: number; y: number; width: number; height: number };
type SvgPart = {
  name: string;
  blob: Blob;
  frame: Frame;
  hidden?: boolean;
  fit?: ImageLayer['fit'];
  imageSize?: { width: number; height: number };
};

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

function hasHiddenDisplay(element: Element): boolean {
  const display =
    (element as SVGElement).style?.getPropertyValue('display') ||
    element.getAttribute('display');
  return display?.trim().toLowerCase() === 'none';
}

/** Only extract images whose SVG layout maps to native image bounds and fit. */
function rasterCandidate(
  element: Element,
  mapping: ReturnType<typeof rasterMapping>,
) {
  const aspect = element
    .getAttribute('preserveAspectRatio')
    ?.trim()
    .replace(/\s+/g, ' ');
  if (
    !mapping ||
    element.localName !== 'image' ||
    element.namespaceURI !== SVG_NS ||
    Array.from(element.attributes).some(
      (attr) => !IMAGE_RASTER_ATTRIBUTES.has(attr.name),
    ) ||
    (aspect && !['none', 'xMidYMid', 'xMidYMid meet'].includes(aspect))
  )
    return null;

  const { bounds, scale, offsetX, offsetY } = mapping;
  const x = svgLength(element.getAttribute('x'), 0) - bounds.x;
  const y = svgLength(element.getAttribute('y'), 0) - bounds.y;
  const width = svgLength(element.getAttribute('width'));
  const height = svgLength(element.getAttribute('height'));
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
  return (
    raster && {
      ...raster,
      hidden: hasHiddenDisplay(element),
      fit,
      frame: {
        x: offsetX + x * scale,
        y: offsetY + y * scale,
        width: width * scale,
        height: height * scale,
      },
    }
  );
}

function rasterMapping(
  root: Element,
  { frame, viewBox }: ReturnType<typeof readSvgViewport>,
) {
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
      (key) =>
        root.hasAttribute(key) && !(svgLength(root.getAttribute(key)) > 0),
    )
  )
    return null;

  const bounds = viewBox ?? frame;
  const scale = Math.min(
    frame.width / bounds.width,
    frame.height / bounds.height,
  );
  if (!Number.isFinite(scale) || scale <= 0) return null;
  return {
    bounds,
    scale,
    offsetX: (frame.width - bounds.width * scale) / 2,
    offsetY: (frame.height - bounds.height * scale) / 2,
  };
}

async function rasterPart(
  candidate: NonNullable<ReturnType<typeof rasterCandidate>>,
  name: string,
): Promise<SvgPart> {
  const binary = atob(candidate.base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++)
    bytes[index] = binary.charCodeAt(index);
  const blob = new Blob([bytes], { type: candidate.mimeType });
  const { width, height } = await measureImageFile(blob);
  if (!width || !height)
    throw new Error('An embedded SVG image could not be decoded.');
  return {
    name,
    blob,
    frame: candidate.frame,
    hidden: candidate.hidden,
    fit: candidate.fit,
    imageSize: { width, height },
  };
}

/** Pixelmator-style documents can be decoded without passing all raster data
 * through the smaller limit for stored SVG markup. */
async function rasterParts(
  root: Element,
  name: string,
  mapping: ReturnType<typeof rasterMapping>,
) {
  if (!mapping) return null;
  const children = Array.from(root.children).filter(
    (child) => !['title', 'desc'].includes(child.localName),
  );
  if (children.length === 0 || children.length > DOCUMENT_LIMITS.assets)
    return null;
  const candidates = children.map((child) => rasterCandidate(child, mapping));
  if (!candidates.every((candidate) => candidate !== null)) return null;
  const parts: SvgPart[] = [];
  for (const [index, candidate] of candidates.entries()) {
    const partName =
      layerName(children[index]) ??
      (children.length === 1 ? name : `${name} ${index + 1}`);
    parts.push(await rasterPart(candidate, partName));
  }
  return parts;
}

function hasArtwork(element: Element, ids: Set<string>): boolean {
  const stack = [element];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (CONTAINERS.has(node.localName)) {
      for (const child of node.children) stack.push(child);
    } else if (node.localName === 'use') {
      const target = href(node);
      if (target?.startsWith('#') && ids.has(target.slice(1))) return true;
    } else if (
      DRAWABLES.has(node.localName) &&
      (node.localName !== 'image' || href(node))
    ) {
      return true;
    }
  }
  return false;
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
  for (const layer of root.children) {
    if (!GRAPHICS.has(layer.localName)) continue;
    for (const element of [layer, ...layer.querySelectorAll('[id]')]) {
      if (element.id) owners.set(element.id, layer);
    }
  }
  return ![root, ...root.children].some((section) => {
    const referencesAnotherLayer = (id: string) => {
      const owner = owners.get(id);
      return owner !== undefined && owner !== section;
    };
    const elements =
      section === root ? [root] : [section, ...section.querySelectorAll('*')];
    return elements.some((element) =>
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
  if (!original) throw new Error('Invalid SVG document.');
  const name = filename.replace(/\.svg$/i, '') || 'SVG';
  const originalViewport = readSvgViewport(original);
  const embedded = await rasterParts(
    original,
    name,
    rasterMapping(original, originalViewport),
  );
  if (embedded) return { frame: originalViewport.frame, parts: embedded };

  if (raw.length > MAX_SVG_MARKUP_LENGTH)
    throw new Error('SVG markup exceeds the size limit.');

  const serializer = new XMLSerializer();
  const root = parseSvgRoot(
    sanitizeSvg(serializer.serializeToString(original)),
  );
  if (!root) throw new Error('SVG could not be safely imported.');
  const viewport = readSvgViewport(root);
  const { frame } = viewport;
  const ids = new Set(
    Array.from(root.querySelectorAll('[id]'), (element) => element.id),
  );
  const artwork = Array.from(root.children).filter((element) =>
    hasArtwork(element, ids),
  );
  if (!artwork.length) throw new Error('SVG contains no importable artwork.');
  const mapping = rasterMapping(root, viewport);
  // Give percentage-sized SVGs a stable intrinsic size in Calqo's image renderer.
  root.setAttribute('width', String(frame.width));
  root.setAttribute('height', String(frame.height));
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
    const partName =
      (element.id && names.get(element.id)) ||
      layerName(element) ||
      `${name} ${index + 1}`;
    const candidate = rasterCandidate(element, mapping);
    let part: SvgPart;
    if (candidate) {
      part = await rasterPart(candidate, partName);
    } else {
      const layerRoot = root.cloneNode(false) as Element;
      const layerArtwork = element.cloneNode(true) as SVGElement;
      const hidden = hasHiddenDisplay(element);
      if (hidden) {
        layerArtwork.removeAttribute('display');
        layerArtwork.style?.removeProperty('display');
      }
      layerRoot.append(
        ...shared.map((child) => child.cloneNode(true)),
        layerArtwork,
      );
      part = { ...asPart(layerRoot, partName), hidden };
    }
    bytes += part.blob.size;
    if (bytes > DOCUMENT_LIMITS.assetBytes) {
      return { frame, parts: [asPart(root, name)] };
    }
    parts.push(part);
  }
  return { frame, parts };
}
