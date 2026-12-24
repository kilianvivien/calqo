import {
  getCompositeImageData,
  getLayerImageData,
  getLayerMaskImageData,
  getLayerRealMaskImageData,
  initializeCanvas,
  readPsd,
  writePsdUint8Array,
  type Layer,
  type LayerEffectsInfo,
  type PixelData,
  type Psd,
} from 'ag-psd';
import { INTERCHANGE_LIMITS as LIMITS } from '@/lib/schema/budgets';
import { readProfile, toSrgb, type RgbProfile } from './icc';

/**
 * Reads and writes Photoshop files, free of the DOM so it runs in a worker. The structure
 * comes first. Pixels are only unpacked when someone asks for one layer.
 */

// ag-psd only needs a canvas for thumbnails, which are skipped.
initializeCanvas(
  () => {
    throw new Error('No canvas');
  },
  (width, height) =>
    ({
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
    }) as ImageData,
);

export type PsdLayer = Pick<
  Layer,
  | 'blendMode'
  | 'opacity'
  | 'fillOpacity'
  | 'hidden'
  | 'clipping'
  | 'vectorMask'
  | 'vectorFill'
  | 'vectorStroke'
  | 'text'
  | 'effects'
  | 'adjustment'
  | 'artboard'
> & {
  /** Position in the file, for asking for the pixels. */
  index: number;
  name: string;
  box: PsdBox;
  children?: PsdLayer[];
  smart?: boolean;
  /** Pixel mask painted by the user, not one derived from a vector mask. */
  mask?: {
    box: PsdBox;
    /** Value outside the box, from 0 to 1. */
    outside: number;
    density: number;
    feather: number;
  };
};
export interface PsdBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PsdDocument {
  width: number;
  height: number;
  mode: number;
  bits: number;
  layers: PsdLayer[];
  /** The file holds a merged picture that matches its layers. */
  merged: boolean;
  icc?: Uint8Array;
}
export interface PsdPixels {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}
export type PsdPart = 'layer' | 'mask';
export type PsdErrorCode =
  'damaged' | 'tooLarge' | 'tooComplex' | 'colorMode' | 'empty';
export class PsdError extends Error {
  constructor(readonly code: PsdErrorCode) {
    super(`PSD: ${code}`);
  }
}

/** Bitmap, grayscale, indexed, RGB and CMYK. */
const MODES = [0, 1, 2, 3, 4];

const number = (value: number | undefined) =>
  Number.isFinite(value) ? value! : 0;
function boxOf(at: {
  left?: number;
  top?: number;
  right?: number;
  bottom?: number;
}): PsdBox {
  const x = number(at.left);
  const y = number(at.top);
  return {
    x,
    y,
    w: Math.max(0, number(at.right) - x),
    h: Math.max(0, number(at.bottom) - y),
  };
}

/** Shadows can share the angle of the whole document. */
function lit(
  effects: LayerEffectsInfo | undefined,
  angle: number | undefined,
): LayerEffectsInfo | undefined {
  if (!effects || angle === undefined) return effects;
  const turn = <T extends { useGlobalLight?: boolean }>(list?: T[]) =>
    list?.map((fx) => (fx.useGlobalLight ? { ...fx, angle } : fx));
  return {
    ...effects,
    ...(effects.dropShadow ? { dropShadow: turn(effects.dropShadow) } : {}),
    ...(effects.innerShadow ? { innerShadow: turn(effects.innerShadow) } : {}),
  };
}

/** The bytes of a finished document. */
export const packPsd = (psd: Psd) =>
  writePsdUint8Array(psd, { psb: false }) as Uint8Array<ArrayBuffer>;

export class PsdFile {
  readonly document: PsdDocument;
  private readonly psd: Psd;
  private readonly layers: Layer[] = [];
  private readonly profile: RgbProfile | null;

  constructor(bytes: Uint8Array<ArrayBuffer>) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 26 || view.getUint32(0) !== 0x38425053)
      throw new PsdError('damaged');
    // Check the size and color before anything is allocated for them.
    const height = view.getUint32(14);
    const width = view.getUint32(18);
    const bits = view.getUint16(22);
    const mode = view.getUint16(24);
    if (!width || !height) throw new PsdError('damaged');
    if (width * height > LIMITS.imagePixels) throw new PsdError('tooLarge');
    if (!MODES.includes(mode) || bits > 16) throw new PsdError('colorMode');
    try {
      this.psd = readPsd(bytes, {
        useRawData: true,
        useRawThumbnail: true,
        skipLinkedFilesData: true,
        totalMemoryLimit: 512 * 1024 * 1024,
        imageResourcesWhitelist: ['iccProfile', 'versionInfo', 'globalAngle'],
      });
    } catch {
      throw new PsdError('damaged');
    }
    const icc = this.psd.imageResources?.iccProfile;
    this.profile = mode === 3 && icc ? readProfile(icc) : null;
    const light = this.psd.imageResources?.globalAngle;
    let pixels = 0;
    const visit = (list: Layer[] = [], depth = 0): PsdLayer[] =>
      list.map((layer) => {
        if (this.layers.length >= LIMITS.nodes || depth > LIMITS.nesting)
          throw new PsdError('tooComplex');
        const index = this.layers.push(layer) - 1;
        const box = boxOf(layer);
        const { mask, realMask } = layer;
        const own = realMask ?? (mask?.fromVectorData ? undefined : mask);
        const maskBox = own && boxOf(own);
        for (const { w, h } of maskBox ? [box, maskBox] : [box]) {
          if (w * h > LIMITS.imagePixels) throw new PsdError('tooLarge');
          pixels += w * h;
        }
        return {
          index,
          box,
          name: layer.name ?? '',
          blendMode: layer.blendMode,
          opacity: layer.opacity,
          fillOpacity: layer.fillOpacity,
          hidden: layer.hidden,
          clipping: layer.clipping,
          vectorMask: layer.vectorMask,
          vectorFill: layer.vectorFill,
          vectorStroke: layer.vectorStroke,
          text: layer.text,
          effects: lit(layer.effects, light),
          adjustment: layer.adjustment,
          artboard: layer.artboard,
          smart: !!layer.placedLayer,
          ...(own && !own.disabled
            ? {
                mask: {
                  box: maskBox!,
                  outside: (own.defaultColor ?? 0) / 255,
                  density: own.userMaskDensity ?? 1,
                  feather: own.userMaskFeather ?? 0,
                },
              }
            : {}),
          ...(layer.children
            ? { children: visit(layer.children, depth + 1) }
            : {}),
        };
      });
    const layers = visit(this.psd.children);
    if (pixels > LIMITS.totalPixels) throw new PsdError('tooLarge');
    this.document = {
      width,
      height,
      mode,
      bits,
      layers,
      merged:
        !!this.psd.rawCompositeData &&
        this.psd.imageResources?.versionInfo?.hasRealMergedData !== false,
      ...(icc ? { icc } : {}),
    };
  }

  /** The merged picture stored in the file. */
  composite(): PsdPixels | null {
    return this.convert(() => getCompositeImageData(this.psd));
  }

  pixels(index: number, part: PsdPart): PsdPixels | null {
    const layer = this.layers[index];
    if (!layer) return null;
    if (part === 'mask') {
      const read = layer.realMask
        ? getLayerRealMaskImageData
        : getLayerMaskImageData;
      // Masks hold levels, not colors, so the profile does not apply.
      return this.convert(() => read(layer), null);
    }
    return this.convert(() => getLayerImageData(layer));
  }

  private convert(
    read: () => PixelData | undefined,
    profile = this.profile,
  ): PsdPixels | null {
    let found: PixelData | undefined;
    try {
      found = read();
    } catch {
      throw new PsdError('damaged');
    }
    if (!found) return null;
    const { data, width, height } = found;
    if (data instanceof Float32Array) throw new PsdError('colorMode');
    return {
      data: toSrgb(profile ?? { name: '', srgb: true }, data),
      width,
      height,
    };
  }
}
