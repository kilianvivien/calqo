import { whenSettled } from '@/lib/utils/interaction';

export const loaders = {
  review: () => import('./ReviewPanel'),
  agent: () => import('./agent/AgentPane'),
  animationInspector: () => import('./animation/AnimationInspector'),
  animationTransport: () => import('./animation/AnimationTransport'),
  settings: () => import('./AppSettingsModal'),
  export: () => import('./ExportDialog'),
  exports: () => import('./exports/ExportQueueDialog'),
  aiDesign: () => import('./ai/AiDesignDialog'),
  svg: () => import('./SvgLibraryDialog'),
  emoji: () => import('./EmojiPickerDialog'),
  shortcuts: () => import('./ShortcutHelpModal'),
  translate: () => import('./TranslateDialog'),
  generate: () => import('./GenerateImageDialog'),
  newProject: () => import('./NewProjectModal'),
  optimize: () => import('./OptimizeAssetsModal'),
  interchange: () => import('./interchange/InterchangeDialog'),
  exportEditable: () => import('./interchange/ExportEditableDialog'),
  themes: () => import('./themes/ThemesDialog'),
  qr: () => import('./qr/QrDialog'),
  palette: () => import('./palette/CommandPalette'),
  pasteStyle: () => import('./PasteStyleDialog'),
  brushes: () => import('./brushes/BrushLibraryDialog'),
  media: () => import('./media/MediaDialog'),
  versions: () => import('./versions/VersionsDialog'),
  campaign: () => import('./campaign/CampaignDialog'),
  projects: () => import('./ProjectManagerModal'),
};

/** Soon after launch, so that everything still opens if the network goes away. */
const PRELOAD_AFTER_MS = 300;

/** Resolves when nobody is dragging or typing and the browser has time left. */
const idle = () =>
  new Promise<void>((resolve) => {
    whenSettled(() => {
      // Safari has no idle callback.
      if ('requestIdleCallback' in window)
        window.requestIdleCallback(() => resolve(), { timeout: 1_000 });
      else setTimeout(resolve, 50);
    });
  });

/** Fetch every dialog and pane while the app is idle, so the first click on one
 * opens it straight away. Returns a cancel function. */
export function preloadDialogs(): () => void {
  let cancelled = false;
  const timer = window.setTimeout(async () => {
    for (const load of Object.values(loaders)) {
      if (cancelled) return;
      // A failed load is retried when the dialog opens.
      await load().catch(() => undefined);
      await idle();
    }
  }, PRELOAD_AFTER_MS);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}
