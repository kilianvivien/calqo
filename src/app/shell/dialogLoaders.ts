export const loaders = {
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
  projects: () => import('./ProjectManagerModal'),
};

/** Fetch every dialog once the window is up, so the first click on one opens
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
