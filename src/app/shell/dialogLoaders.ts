export const loaders = {
  review: () => import('./ReviewPanel'),
  agent: () => import('./agent/AgentPane'),
  animationInspector: () => import('./animation/AnimationInspector'),
  animationTransport: () => import('./animation/AnimationTransport'),
  settings: () => import('./AppSettingsModal'),
  export: () => import('./ExportDialog'),
  template: () => import('./PromptTemplateDialog'),
  svg: () => import('./SvgLibraryDialog'),
  emoji: () => import('./EmojiPickerDialog'),
  shortcuts: () => import('./ShortcutHelpModal'),
  translate: () => import('./TranslateDialog'),
  generate: () => import('./GenerateImageDialog'),
  editDesign: () => import('./EditDesignDialog'),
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
  campaign: () => import('./campaign/CampaignDialog'),
  projects: () => import('./ProjectManagerModal'),
};

/** Fetch every dialog and pane once the window is up, so the first click on one opens
 * it straight away. Returns a cancel function. */
export function preloadDialogs(): () => void {
  let cancelled = false;
  const timer = window.setTimeout(async () => {
    for (const load of Object.values(loaders)) {
      if (cancelled) return;
      // One at a time, leaving room for input. A failed load is retried when
      // the dialog opens.
      await load().catch(() => undefined);
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }
  }, 300);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}
