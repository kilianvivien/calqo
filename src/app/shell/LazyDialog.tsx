import { lazy, Suspense, useState, type ReactNode } from 'react';
import { loaders } from './dialogLoaders';
import { LoadingNote } from './ProgressNotice';

/** Mounts a dialog the first time it opens and keeps it, so it remembers its
 * settings and can animate out. */
export function LazyDialog({
  open,
  children,
}: {
  open: boolean;
  children: ReactNode;
}) {
  const [used, setUsed] = useState(open);
  if (open && !used) setUsed(true);
  return used ? <Suspense fallback={<LoadingNote />}>{children}</Suspense> : null;
}

export const AppSettingsModal = lazy(() =>
  loaders.settings().then((m) => ({ default: m.AppSettingsModal })),
);
export const ExportDialog = lazy(() =>
  loaders.export().then((m) => ({ default: m.ExportDialog })),
);
export const ExportQueueDialog = lazy(() =>
  loaders.exports().then((m) => ({ default: m.ExportQueueDialog })),
);
export const AiDesignDialog = lazy(() =>
  loaders.aiDesign().then((m) => ({ default: m.AiDesignDialog })),
);
export const SvgLibraryDialog = lazy(() =>
  loaders.svg().then((m) => ({ default: m.SvgLibraryDialog })),
);
export const EmojiPickerDialog = lazy(() =>
  loaders.emoji().then((m) => ({ default: m.EmojiPickerDialog })),
);
export const ShortcutHelpModal = lazy(() =>
  loaders.shortcuts().then((m) => ({ default: m.ShortcutHelpModal })),
);
export const TranslateDialog = lazy(() =>
  loaders.translate().then((m) => ({ default: m.TranslateDialog })),
);
export const GenerateImageDialog = lazy(() =>
  loaders.generate().then((m) => ({ default: m.GenerateImageDialog })),
);
export const NewProjectModal = lazy(() =>
  loaders.newProject().then((m) => ({ default: m.NewProjectModal })),
);
export const OptimizeAssetsModal = lazy(() =>
  loaders.optimize().then((m) => ({ default: m.OptimizeAssetsModal })),
);
export const ProjectManagerModal = lazy(() =>
  loaders.projects().then((m) => ({ default: m.ProjectManagerModal })),
);
export const InterchangeDialog = lazy(() =>
  loaders.interchange().then((m) => ({ default: m.InterchangeDialog })),
);
export const ExportEditableDialog = lazy(() =>
  loaders.exportEditable().then((m) => ({ default: m.ExportEditableDialog })),
);
export const ThemesDialog = lazy(() =>
  loaders.themes().then((m) => ({ default: m.ThemesDialog })),
);
export const QrDialog = lazy(() =>
  loaders.qr().then((m) => ({ default: m.QrDialog })),
);
export const CommandPalette = lazy(() =>
  loaders.palette().then((m) => ({ default: m.CommandPalette })),
);
export const PasteStyleDialog = lazy(() =>
  loaders.pasteStyle().then((m) => ({ default: m.PasteStyleDialog })),
);
export const BrushLibraryDialog = lazy(() =>
  loaders.brushes().then((m) => ({ default: m.BrushLibraryDialog })),
);
export const MediaDialog = lazy(() =>
  loaders.media().then((m) => ({ default: m.MediaDialog })),
);
export const CampaignDialog = lazy(() =>
  loaders.campaign().then((m) => ({ default: m.CampaignDialog })),
);
export const VersionsDialog = lazy(() =>
  loaders.versions().then((m) => ({ default: m.VersionsDialog })),
);
