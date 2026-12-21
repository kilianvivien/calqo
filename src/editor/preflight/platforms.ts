import type { CalqoArtboard } from '@/lib/schema';

/** Platform previews (1.2): where feeds crop a post and where app interface
 * sits on top of it. The zones are deliberately approximate, schematic
 * rectangles; platforms change their apps often, so they guide rather than
 * promise. They are editor-only and never exported. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A zone in fractions of the artboard. */
export interface PlatformZone extends Rect {
  /** Locale key under `platforms.zones`. */
  key: string;
}

export interface PlatformProfile {
  id: string;
  /** Presets this profile applies to automatically. */
  presets: string[];
  /** Feed or grid crop, as width / height, centred. */
  cropAspect?: number;
  /** Locale key under `platforms.crops`. */
  cropKey?: string;
  /** Interface that covers the post. */
  zones: PlatformZone[];
  /** Margin to keep text inside, as a fraction of the short side. */
  safeInset: number;
}

export const PLATFORM_PROFILES: PlatformProfile[] = [
  {
    id: 'instagram-feed',
    presets: ['ig-square', 'ig-portrait'],
    cropAspect: 3 / 4,
    cropKey: 'profileGrid',
    zones: [],
    safeInset: 0.04,
  },
  {
    id: 'instagram-story',
    presets: ['story'],
    zones: [
      { key: 'profileBar', x: 0, y: 0, w: 1, h: 0.13 },
      { key: 'replyBar', x: 0, y: 0.82, w: 1, h: 0.18 },
    ],
    safeInset: 0.06,
  },
  {
    id: 'tiktok',
    presets: ['tiktok-cover'],
    zones: [
      { key: 'topTabs', x: 0, y: 0, w: 1, h: 0.1 },
      { key: 'actions', x: 0.85, y: 0.36, w: 0.15, h: 0.46 },
      { key: 'caption', x: 0, y: 0.8, w: 0.85, h: 0.2 },
    ],
    safeInset: 0.06,
  },
  {
    id: 'youtube-thumbnail',
    presets: ['youtube-thumbnail'],
    zones: [{ key: 'duration', x: 0.84, y: 0.85, w: 0.13, h: 0.1 }],
    safeInset: 0.04,
  },
  {
    id: 'link-preview',
    presets: ['linkedin-post', 'facebook-link'],
    cropAspect: 1.91,
    cropKey: 'feed',
    zones: [],
    safeInset: 0.04,
  },
  {
    id: 'wide-feed',
    presets: ['x-post', 'bluesky'],
    cropAspect: 16 / 9,
    cropKey: 'feed',
    zones: [],
    safeInset: 0.04,
  },
  {
    id: 'pinterest',
    presets: ['pinterest-pin'],
    cropAspect: 2 / 3,
    cropKey: 'grid',
    zones: [],
    safeInset: 0.05,
  },
  {
    id: 'portrait-feed',
    presets: ['linkedin-portrait', 'linkedin-carousel', 'threads'],
    zones: [],
    safeInset: 0.04,
  },
];

export function platformProfile(id: string): PlatformProfile | undefined {
  return PLATFORM_PROFILES.find((profile) => profile.id === id);
}

/** The profile that fits an artboard: by preset, then by a 9:16 shape. */
export function platformForArtboard(artboard: Pick<CalqoArtboard, 'preset' | 'width' | 'height'>): PlatformProfile | undefined {
  const byPreset = PLATFORM_PROFILES.find((profile) => profile.presets.includes(artboard.preset));
  if (byPreset) return byPreset;
  const ratio = artboard.width / artboard.height;
  if (Math.abs(ratio - 9 / 16) < 0.01) return platformProfile('instagram-story');
  return undefined;
}

export interface PlatformGeometry {
  /** The visible part in the feed, when it crops. */
  crop?: Rect;
  zones: (Rect & { key: string })[];
  safe: Rect;
}

/** A profile laid over an artboard, in artboard pixels. */
export function platformGeometry(
  artboard: Pick<CalqoArtboard, 'width' | 'height'>,
  profile: PlatformProfile,
): PlatformGeometry {
  const { width: W, height: H } = artboard;
  let crop: Rect | undefined;
  if (profile.cropAspect) {
    const ratio = W / H;
    if (Math.abs(ratio - profile.cropAspect) > 0.01) {
      crop =
        ratio > profile.cropAspect
          ? { x: (W - H * profile.cropAspect) / 2, y: 0, w: H * profile.cropAspect, h: H }
          : { x: 0, y: (H - W / profile.cropAspect) / 2, w: W, h: W / profile.cropAspect };
    }
  }
  const inset = Math.min(W, H) * profile.safeInset;
  return {
    crop,
    zones: profile.zones.map((zone) => ({
      key: zone.key,
      x: zone.x * W,
      y: zone.y * H,
      w: zone.w * W,
      h: zone.h * H,
    })),
    safe: { x: inset, y: inset, w: W - inset * 2, h: H - inset * 2 },
  };
}

export function intersects(a: Rect, b: Rect, min = 1): boolean {
  return (
    Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > min &&
    Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > min
  );
}

export function intersection(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

export function contains(outer: Rect, inner: Rect, tolerance = 1): boolean {
  return (
    inner.x >= outer.x - tolerance &&
    inner.y >= outer.y - tolerance &&
    inner.x + inner.w <= outer.x + outer.w + tolerance &&
    inner.y + inner.h <= outer.y + outer.h + tolerance
  );
}
