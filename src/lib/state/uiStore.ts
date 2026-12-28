import type { BrushStyle } from '../schema/brushes';
import { create } from 'zustand';
import { clampZoom, type Viewport } from '@/editor/canvas/viewport';
import type { TypographyPreview } from '@/editor/typography/typographyStyles';
import type { CalqoProject } from '@/lib/schema';
import type { Report } from '@/editor/interchange/toLayers';

export interface DocumentPreview {
  projectId: string;
  project: CalqoProject;
  /** Layers to outline on the active artboard. */
  layerIds: string[];
}
import {
  DEFAULT_VIDEO_ENCODER_PREFERENCE,
  type VideoEncoderPreference,
} from '@/lib/adapters/video/VideoExportAdapter';

export type ThemeMode = 'light' | 'dark';
/** `auto` follows the system while the app runs. */
export type ThemeChoice = ThemeMode | 'auto';

/** Editor-only platform overlay (1.2, Phase 5). Never exported. */
export interface PlatformPreview {
  /** `auto` picks a profile from the artboard preset; `off` hides it. */
  platform: string;
  crop: boolean;
  ui: boolean;
  safe: boolean;
}
export type TransparencyMode = 'auto' | 'glass' | 'solid';
export type EditorTool =
  | 'select'
  | 'marquee'
  | 'pan'
  | 'text'
  | 'list'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'triangle'
  | 'diamond'
  | 'badge'
  | 'star'
  | 'pen'
  | 'brush'
  | 'image'
  | 'svg'
  | 'emoji';

export interface CanvasGuide {
  axis: 'x' | 'y';
  position: number;
}

/** Which AI dialog is open. Held in the UI store so both the title bar and the
 * inspector can trigger them without prop drilling. */
export type AiDialog =
  | 'none'
  | 'design'
  | 'translate'
  | 'generate';

/** Tool windows added in 1.3, at most one at a time. */
export type ToolDialog =
  | { kind: 'open' | 'place'; file?: File }
  | { kind: 'exportEditable' }
  | { kind: 'themes'; tab?: 'design' | 'motion'; themeId?: string }
  | { kind: 'qr'; layerId?: string }
  | { kind: 'palette'; blocked: Record<string, string | undefined> }
  | { kind: 'pasteStyle' }
  | { kind: 'brushes' }
  | { kind: 'media' }
  | { kind: 'exports' }
  | { kind: 'versions' }
  | { kind: 'campaign'; campaignId?: string };

/** What an import changed, kept while the user checks the layers. */
export interface InterchangeResult {
  projectId: string;
  report: Report;
}

/** Brush feel for the freehand tool. */
export type { BrushStyle } from '../schema/brushes';

/** Soft limits driving asset-health warnings (import + export). Power users
 * can raise them at runtime; they are app preferences, not project data. */
export interface AssetHealthThresholds {
  /** Decoded (RGBA) size above which a single raster asset is flagged. */
  maxAssetDecodedBytes: number;
  /** Long-edge pixel count above which a single raster asset is flagged. */
  maxAssetEdge: number;
  /** Estimated `.calqo` envelope size above which export warns. */
  maxEnvelopeBytes: number;
}

export const DEFAULT_ASSET_HEALTH_THRESHOLDS: AssetHealthThresholds = {
  maxAssetDecodedBytes: 8 * 1024 * 1024,
  maxAssetEdge: 4096,
  maxEnvelopeBytes: 50 * 1024 * 1024,
};

/** Non-blocking notice raised when an oversized raster asset is imported. */
export interface AssetHealthNotice {
  name: string;
  width?: number;
  height?: number;
}

/** Brand-profile font defaults applied to the workspace: the text tool seeds
 * new text layers with the heading font, lists with the body font. */
export interface BrandFontDefaults {
  heading?: string;
  body?: string;
}

/** Style applied to the next shape a draw tool places — surfaced as the
 * tool-defaults inspector (GeoCarto's "Réglages {outil}" card). */
export interface BooleanPreview {
  /** Path data in artboard coordinates. */
  d: string;
  fillRule: 'nonzero' | 'evenodd';
}

export interface ShapeDefaults {
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeStyle: 'solid' | 'dashed' | 'dotted';
  brushOpacity: number;
  brushDynamics: number;
  brushSize: number;
  brushStyle: BrushStyle;
  /** Freehand stabilization, 0 (raw) to STABILIZER_MAX. */
  brushStabilizer: number;
}

export const defaultBrushSettings = {
  brushOpacity: 100,
  brushDynamics: 100,
  brushSize: 6,
  brushStabilizer: 4,
};

const THEME_KEY = 'calqo-theme';
const TRANSPARENCY_KEY = 'calqo-transparency';

/** localStorage can throw in sandboxed/locked-down contexts — never let that
 * break a click handler. */
function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function safeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

function savedTheme(): ThemeMode | null {
  const saved = safeGet(THEME_KEY);
  return saved === 'light' || saved === 'dark' ? saved : null;
}

function resolveInitialTheme(): ThemeMode {
  const saved = savedTheme();
  if (saved) return saved;
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

function resolveInitialTransparency(): TransparencyMode {
  const saved = safeGet(TRANSPARENCY_KEY);
  if (saved === 'auto' || saved === 'glass' || saved === 'solid') return saved;
  return 'auto';
}

/** Reflect UI chrome preferences onto the document so CSS variables and the
 * reduced-transparency rules can react. */
export function applyUiAttributes(
  theme: ThemeMode,
  transparency: TransparencyMode,
): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-transparency', transparency);
}

interface UiState {
  /** The appearance in use. */
  theme: ThemeMode;
  themeChoice: ThemeChoice;
  transparency: TransparencyMode;
  activeTool: EditorTool;
  editingPathId: string | null;
  editPath: (id: string) => void;
  zoom: number;
  /** Offset (screen px) of the artboard centre from the canvas centre. */
  pan: { x: number; y: number };
  /** The whole artboard is framed, so a resized canvas should reframe it. */
  viewFitted: boolean;
  snapEnabled: boolean;
  guides: CanvasGuide[];
  /** Transient boolean-operation result shown on the canvas while a
   * union/subtract/intersect/exclude button is hovered or focused. */
  booleanPreview: BooleanPreview | null;
  /** Typography style update shown on linked layers before it is applied. */
  typographyPreview: TypographyPreview | null;
  /** A proposed version of a project shown on the canvas before it is
   * applied (variable, brand and library updates, 1.2). */
  documentPreview: DocumentPreview | null;
  /** Whether the preflight review panel is open. */
  reviewOpen: boolean;
  platformPreview: PlatformPreview;
  shapeDefaults: ShapeDefaults;
  brushSettings: Partial<Record<BrushStyle, typeof defaultBrushSettings>>;
  fitRequest: number;
  aiDialog: AiDialog;
  /** Whether the welcome tour is open (first run, Help or Settings). */
  welcomeOpen: boolean;
  /** Whether the "see all" artboard overview grid is open. Transient (not
   * persisted): a Figma-like contact sheet of every artboard in the project. */
  overviewMode: boolean;
  /** Which 1.3 tool window is open. */
  toolDialog: ToolDialog | null;
  interchangeReport: InterchangeResult | null;
  /** Whether the insert-SVG dialog (library / AI / upload) is open. */
  svgDialog: boolean;
  /** Whether the emoji picker dialog is open. */
  emojiDialog: boolean;
  /** When set, the SVG dialog runs in "marker picker" mode: the chosen SVG is
   * saved as an asset and set as the marker on this list layer instead of being
   * inserted as a new canvas layer. Cleared when the dialog closes. */
  markerPickerLayerId: string | null;
  /** Image layer currently in interactive crop mode, or null. */
  croppingLayerId: string | null;
  /** Whether the repair-assets modal (missing-asset relink flow) is open. */
  /** Whether the optimize-assets modal (downscale oversized rasters) is open. */
  optimizeAssetsOpen: boolean;
  /** Non-blocking toast raised when an oversized raster asset is imported. */
  assetHealthNotice: AssetHealthNotice | null;
  /** Generic transient confirmation toast (e.g. "saved as model"), or null. */
  toast: string | null;
  /** Soft limits for asset-health warnings; app preference, not project data. */
  assetHealthThresholds: AssetHealthThresholds;
  /** Which video encoder backend export should prefer; app preference. */
  videoEncoderPreference: VideoEncoderPreference;
  /** Brand-profile font defaults the text/list tools read, or null. */
  brandFontDefaults: BrandFontDefaults | null;
  setTheme: (theme: ThemeChoice) => void;
  /** Another window changed the appearance. */
  readAppearance: () => void;
  followSystemTheme: (dark: boolean) => void;
  toggleTheme: () => void;
  setTransparency: (mode: TransparencyMode) => void;
  setActiveTool: (tool: EditorTool) => void;
  /** Zoom about the centre of the canvas. */
  setZoom: (zoom: number) => void;
  /** Move the camera in one update; `fitted` marks a framed artboard. */
  setViewport: (view: Viewport, fitted?: boolean) => void;
  setSnapEnabled: (enabled: boolean) => void;
  setGuides: (guides: CanvasGuide[]) => void;
  setBooleanPreview: (preview: BooleanPreview | null) => void;
  setTypographyPreview: (preview: TypographyPreview | null) => void;
  setDocumentPreview: (preview: DocumentPreview | null) => void;
  setReviewOpen: (open: boolean) => void;
  setPlatformPreview: (patch: Partial<PlatformPreview>) => void;
  setShapeDefaults: (patch: Partial<ShapeDefaults>) => void;
  requestFit: () => void;
  setAiDialog: (dialog: AiDialog) => void;
  setWelcomeOpen: (open: boolean) => void;
  setOverviewMode: (open: boolean) => void;
  toggleOverviewMode: () => void;
  setToolDialog: (dialog: ToolDialog | null) => void;
  setInterchangeReport: (result: InterchangeResult | null) => void;
  setSvgDialog: (open: boolean) => void;
  setEmojiDialog: (open: boolean) => void;
  setMarkerPickerLayerId: (id: string | null) => void;
  setCroppingLayerId: (id: string | null) => void;
  setOptimizeAssetsOpen: (open: boolean) => void;
  setAssetHealthNotice: (notice: AssetHealthNotice | null) => void;
  setToast: (message: string | null) => void;
  setAssetHealthThresholds: (patch: Partial<AssetHealthThresholds>) => void;
  setBrandFontDefaults: (defaults: BrandFontDefaults | null) => void;
}

export const useUiStore = create<UiState>((set, get) => ({
  theme: resolveInitialTheme(),
  themeChoice: savedTheme() ?? 'auto',
  transparency: resolveInitialTransparency(),
  activeTool: 'select',
  editingPathId: null,
  editPath: (editingPathId) => set({ editingPathId, activeTool: 'pen' }),
  zoom: 1,
  pan: { x: 0, y: 0 },
  viewFitted: true,
  snapEnabled: true,
  guides: [],
  booleanPreview: null,
  typographyPreview: null,
  documentPreview: null,
  reviewOpen: false,
  platformPreview: { platform: 'off', crop: true, ui: true, safe: true },
  brushSettings: {},
  shapeDefaults: {
    fill: '#FFFFFF',
    stroke: '#007AFF',
    strokeWidth: 2,
    strokeStyle: 'solid',
    ...defaultBrushSettings,
    brushStyle: 'smooth',
  },
  fitRequest: 0,
  aiDialog: 'none',
  welcomeOpen: false,
  overviewMode: false,
  toolDialog: null,
  interchangeReport: null,
  svgDialog: false,
  emojiDialog: false,
  markerPickerLayerId: null,
  croppingLayerId: null,
  optimizeAssetsOpen: false,
  assetHealthNotice: null,
  toast: null,
  assetHealthThresholds: { ...DEFAULT_ASSET_HEALTH_THRESHOLDS },
  videoEncoderPreference: DEFAULT_VIDEO_ENCODER_PREFERENCE,
  brandFontDefaults: null,
  setTheme: (themeChoice) => {
    // "auto" is not light or dark, so boot.js reads the system as well.
    safeSet(THEME_KEY, themeChoice);
    const theme = resolveInitialTheme();
    applyUiAttributes(theme, get().transparency);
    set({ theme, themeChoice });
  },
  readAppearance: () => {
    const theme = resolveInitialTheme();
    const transparency = resolveInitialTransparency();
    applyUiAttributes(theme, transparency);
    set({ theme, themeChoice: savedTheme() ?? 'auto', transparency });
  },
  followSystemTheme: (dark) => {
    const theme = dark ? 'dark' : 'light';
    if (get().themeChoice !== 'auto' || theme === get().theme) return;
    applyUiAttributes(theme, get().transparency);
    set({ theme });
  },
  toggleTheme: () => {
    const next: ThemeMode = get().theme === 'light' ? 'dark' : 'light';
    get().setTheme(next);
  },
  setTransparency: (transparency) => {
    safeSet(TRANSPARENCY_KEY, transparency);
    applyUiAttributes(get().theme, transparency);
    set({ transparency });
  },
  setActiveTool: (activeTool) => set({ activeTool, editingPathId: null }),
  setZoom: (next) =>
    set(({ zoom: current, pan }) => {
      const zoom = clampZoom(next);
      const ratio = zoom / current;
      return {
        zoom,
        pan: { x: pan.x * ratio, y: pan.y * ratio },
        viewFitted: false,
      };
    }),
  setViewport: ({ zoom, pan }, viewFitted = false) =>
    set({ zoom: clampZoom(zoom), pan, viewFitted }),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  // Called for every drag event, mostly with nothing to show.
  setGuides: (guides) =>
    set((s) => (guides.length || s.guides.length ? { guides } : s)),
  setBooleanPreview: (booleanPreview) => set({ booleanPreview }),
  setTypographyPreview: (typographyPreview) => set({ typographyPreview }),
  setDocumentPreview: (documentPreview) => set({ documentPreview }),
  setReviewOpen: (reviewOpen) => set({ reviewOpen }),
  setPlatformPreview: (patch) =>
    set({ platformPreview: { ...get().platformPreview, ...patch } }),
  setShapeDefaults: (patch) => {
    const { shapeDefaults, brushSettings } = get();
    if (!patch.brushStyle || patch.brushStyle === shapeDefaults.brushStyle) {
      set({ shapeDefaults: { ...shapeDefaults, ...patch } });
      return;
    }
    // Keep the palette color shared while remembering each tool's feel.
    const { brushSize, brushOpacity, brushDynamics, brushStabilizer } = shapeDefaults;
    set({
      brushSettings: {
        ...brushSettings,
        [shapeDefaults.brushStyle]: { brushSize, brushOpacity, brushDynamics, brushStabilizer },
      },
      shapeDefaults: {
        ...shapeDefaults,
        ...(brushSettings[patch.brushStyle] ?? defaultBrushSettings),
        ...patch,
      },
    });
  },
  requestFit: () => set({ fitRequest: get().fitRequest + 1 }),
  setAiDialog: (aiDialog) => set({ aiDialog }),
  setWelcomeOpen: (welcomeOpen) => set({ welcomeOpen }),
  setOverviewMode: (overviewMode) => set({ overviewMode }),
  toggleOverviewMode: () => set({ overviewMode: !get().overviewMode }),
  setToolDialog: (toolDialog) => set({ toolDialog }),
  setInterchangeReport: (interchangeReport) => set({ interchangeReport }),
  setSvgDialog: (svgDialog) => set({ svgDialog }),
  setEmojiDialog: (emojiDialog) => set({ emojiDialog }),
  setMarkerPickerLayerId: (markerPickerLayerId) => set({ markerPickerLayerId }),
  setCroppingLayerId: (croppingLayerId) => set({ croppingLayerId }),
  setOptimizeAssetsOpen: (optimizeAssetsOpen) => set({ optimizeAssetsOpen }),
  setAssetHealthNotice: (assetHealthNotice) => set({ assetHealthNotice }),
  setToast: (toast) => set({ toast }),
  setAssetHealthThresholds: (patch) =>
    set({
      assetHealthThresholds: { ...get().assetHealthThresholds, ...patch },
    }),
  setBrandFontDefaults: (brandFontDefaults) => set({ brandFontDefaults }),
}));
