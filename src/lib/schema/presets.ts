/** Artboard presets: social-media formats (PRD §5.4 / plan §11.1), and a few
 * screens for mock-ups that go to or come from Figma. */

export interface ArtboardPreset {
  id: string;
  /** i18n-independent default name; UI may localize the label. */
  name: string;
  width: number;
  height: number;
}

export const ARTBOARD_PRESETS = {
  'ig-square': { id: 'ig-square', name: 'Instagram square', width: 1080, height: 1080 },
  'ig-portrait': { id: 'ig-portrait', name: 'Instagram portrait', width: 1080, height: 1350 },
  story: { id: 'story', name: 'Story / Reel cover', width: 1080, height: 1920 },
  'x-post': { id: 'x-post', name: 'X / Twitter post', width: 1600, height: 900 },
  'linkedin-post': { id: 'linkedin-post', name: 'LinkedIn post', width: 1200, height: 627 },
  'facebook-link': { id: 'facebook-link', name: 'Facebook link', width: 1200, height: 630 },
  'youtube-thumbnail': { id: 'youtube-thumbnail', name: 'YouTube thumbnail', width: 1280, height: 720 },
  'pinterest-pin': { id: 'pinterest-pin', name: 'Pinterest pin', width: 1000, height: 1500 },
  'linkedin-carousel': { id: 'linkedin-carousel', name: 'LinkedIn carousel', width: 1080, height: 1080 },
  'linkedin-portrait': { id: 'linkedin-portrait', name: 'LinkedIn portrait', width: 1080, height: 1350 },
  'threads': { id: 'threads', name: 'Threads', width: 1080, height: 1350 },
  'tiktok-cover': { id: 'tiktok-cover', name: 'TikTok cover', width: 1080, height: 1920 },
  'bluesky': { id: 'bluesky', name: 'Bluesky', width: 1200, height: 675 },
  // Screens, at the size designers draw them, not in device pixels.
  'screen-iphone': { id: 'screen-iphone', name: 'iPhone', width: 402, height: 874 },
  'screen-android': { id: 'screen-android', name: 'Android phone', width: 412, height: 917 },
  'screen-tablet': { id: 'screen-tablet', name: 'Tablet', width: 834, height: 1194 },
  'screen-laptop': { id: 'screen-laptop', name: 'Laptop', width: 1440, height: 900 },
  'screen-desktop': { id: 'screen-desktop', name: 'Desktop', width: 1920, height: 1080 },
} as const satisfies Record<string, ArtboardPreset>;

export type ArtboardPresetId = keyof typeof ARTBOARD_PRESETS;

const isScreen = ({ id }: ArtboardPreset) => id.startsWith('screen-');
/** The social formats, which Calqo is for. */
export const ARTBOARD_PRESET_LIST: ArtboardPreset[] =
  Object.values<ArtboardPreset>(ARTBOARD_PRESETS).filter((p) => !isScreen(p));
/** Offered after the social formats, in a group of their own. */
export const SCREEN_PRESET_LIST: ArtboardPreset[] =
  Object.values<ArtboardPreset>(ARTBOARD_PRESETS).filter(isScreen);

export const DEFAULT_PRESET_ID: ArtboardPresetId = 'ig-square';

export function getPreset(id: ArtboardPresetId): ArtboardPreset {
  return ARTBOARD_PRESETS[id];
}
