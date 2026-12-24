import { writePackage, type FigPackage } from '@/editor/figma/archive';
import {
  manifestSchema,
  walkFigma,
  type FigManifest,
} from '@/editor/figma/format';
import { sha256 } from '@/editor/figma/hash';

/** Turns what was read from the document into a package. This runs in the
 * plugin's window, which can open pictures. */

type Bytes = Uint8Array<ArrayBuffer>;
type ImageType = FigManifest['images'][string]['type'];

function typeOf(bytes: Uint8Array): ImageType {
  if (bytes[0] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x47) return 'image/gif';
  if (bytes[0] === 0x52) return 'image/webp';
  return 'image/png';
}

export async function packDesign(
  draft: FigManifest,
  images: [string, Uint8Array][],
  renders: Uint8Array[],
  measure: (blob: Blob) => Promise<{ width: number; height: number }>,
): Promise<{ bytes: Bytes; pack: FigPackage }> {
  const digests = new Map<string, string>();
  const pictures = new Map<string, Bytes>();
  const manifest: FigManifest = { ...draft, images: {} };
  for (const [name, data] of images) {
    const bytes = new Uint8Array(data);
    const digest = sha256(bytes);
    digests.set(name, digest);
    if (pictures.has(digest)) continue;
    pictures.set(digest, bytes);
    const type = typeOf(bytes);
    const { width, height } = await measure(new Blob([bytes], { type }));
    manifest.images[digest] = { type, width, height };
  }
  const named = (name: string) => digests.get(name) ?? name;
  for (const node of walkFigma([
    ...manifest.pages.map((page) => page.node),
    ...manifest.components.map((component) => component.node),
  ])) {
    if (node.type === 'picture') node.image = named(node.image);
    const strokes = 'stroke' in node ? (node.stroke?.paints ?? []) : [];
    const fills =
      node.type === 'text'
        ? node.segments.flatMap((segment) => segment.fills)
        : 'fills' in node
          ? node.fills
          : [];
    for (const paint of [...fills, ...strokes])
      if (paint.type === 'image') paint.image = named(paint.image);
  }
  for (const [i, data] of renders.entries()) {
    const { width, height } = await measure(
      new Blob([new Uint8Array(data)], { type: 'image/png' }),
    );
    manifest.pages[i].render = { width, height };
  }
  // The same check that Calqo makes when it opens the file.
  const pack: FigPackage = {
    manifest: manifestSchema.parse(manifest),
    images: pictures,
    renders: renders.map((data) => new Uint8Array(data)),
  };
  return { bytes: writePackage(pack), pack };
}
