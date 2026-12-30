import { isArtboardAnimatable } from '@/editor/export/animationExportReadiness';
import { addChart } from '@/editor/commands/chartCommands';
import { requestTabClose, requestQuit } from './documentClose';
import { findLayer } from '@/editor/utils/layers';
import { animationPlaybackStore } from '@/lib/state/animationPlaybackStore';
import i18n from '@/lib/i18n';
import {
  appWindow,
  clipboard,
  files,
  windowLink,
  type RichClipboard,
} from '@/lib/adapters';
import { openPlayback } from '@/app/playback/playbackLink';
import { copyLayers, pasteContent } from '@/editor/clipboard/paste';
import { isTauri } from '@/lib/platform/runtime';
import { ZOOM_STEP } from '@/editor/canvas/viewport';
import { useUiStore, type EditorTool } from '@/lib/state/uiStore';
import { useWorkspaceStore } from '@/lib/state/workspaceStore';
import { useProjectStore } from '@/lib/state/projectStore';
import { useSelectionStore } from '@/lib/state/selectionStore';
import { APP_REPOSITORY_URL } from '@/lib/appInfo';
import { historyStore } from '@/lib/state/historyStore';
import {
  addImportedAssetLayer,
  alignSelectedLayers,
  alignSelectionToArtboard,
  distributeSelectedLayers,
  updateLayersInActiveArtboard,
  copyLayerStyle,
  hasCopiedStyle,
  pasteLayerStyle,
  deleteSelectedLayers,
  duplicateSelectedLayers,
  groupSelectedLayers,
  importSvgFile,
  redoProject,
  saveProject,
  selectAllLayers,
  shiftSelectionZOrder,
  undoProject,
  ungroupSelected,
} from '@/editor/commands/projectCommands';
import {
  exportProjectFile,
  openNativeProjectFile,
  saveNativeProjectFile,
} from '@/editor/export/calqoFile';
import {
  aiSettingsStore,
  canGenerateImages,
  isAiEnabled,
} from '@/editor/ai/aiSettings';
import { saveProjectAsStarter } from '@/editor/starters/starterService';
import { isAbort, withProgress } from '@/lib/state/progressStore';
import { saveImageBlobAsset } from '@/lib/utils/imageAsset';
import type { SettingsTab } from '@/app/shell/AppSettingsModal';
import { mcpStore } from '@/lib/state/mcpStore';
import { useUpdaterStore } from '@/lib/state/updaterStore';

export type AppCommandId =
  | 'app.about'
  | 'app.settings'
  | 'app.checkUpdates'
  | 'app.quit'
  | 'file.newWindow'
  | 'file.versions'
  | 'file.exports'
  | 'file.new'
  | 'file.open'
  | 'file.manage'
  | 'file.save'
  | 'file.saveAs'
  | 'file.saveAsStarter'
  | 'file.close'
  | 'file.export'
  | 'file.openDesign'
  | 'file.placeDesign'
  | 'file.exportEditable'
  | 'file.share'
  | 'file.campaign'
  | 'file.media'
  | 'edit.undo'
  | 'edit.redo'
  | 'edit.cut'
  | 'edit.copy'
  | 'edit.paste'
  | 'edit.copyStyle'
  | 'edit.pasteStyle'
  | 'edit.pasteStyleParts'
  | 'edit.selectAll'
  | 'edit.duplicate'
  | 'edit.delete'
  | 'insert.brush'
  | 'insert.pen'
  | 'insert.rect'
  | 'insert.ellipse'
  | 'insert.line'
  | 'insert.arrow'
  | 'insert.triangle'
  | 'insert.diamond'
  | 'insert.badge'
  | 'insert.star'
  | 'insert.emoji'
  | 'insert.text'
  | 'insert.list'
  | 'insert.image'
  | 'insert.generateImage'
  | 'insert.imageFromClipboard'
  | 'insert.svg'
  | 'insert.qr'
  | 'insert.chart'
  | 'insert.counter'
  | 'insert.brushes'
  | 'object.group'
  | 'object.ungroup'
  | 'object.lock'
  | 'object.unlock'
  | 'object.hide'
  | 'object.show'
  | 'object.alignLeft'
  | 'object.alignCenterH'
  | 'object.alignRight'
  | 'object.alignTop'
  | 'object.alignMiddle'
  | 'object.alignBottom'
  | 'object.distributeH'
  | 'object.distributeV'
  | 'object.forward'
  | 'object.backward'
  | 'object.front'
  | 'object.back'
  | 'object.designTheme'
  | 'object.motionTheme'
  | 'view.zoomIn'
  | 'view.zoomOut'
  | 'view.palette'
  | 'view.overview'
  | 'view.review'
  | 'view.fit'
  | 'view.toggleSnap'
  | 'view.animate'
  | 'view.play'
  | 'view.theme'
  | 'window.moveTab'
  | 'window.playback'
  | 'ai.design'
  | 'ai.translate'
  | 'ai.toggleAgentDrawing'
  | 'window.shortcuts'
  | 'help.welcome'
  | 'help.github'
  | 'help.diagnostics';

interface CommandContext {
  openNewProject: () => void;
  openProjects: () => void;
  openExport: () => void;
  openSettings: (tab?: SettingsTab) => void;
  openShortcuts: () => void;
  openDiagnostics: () => void;
  openUpdates: () => void;
}

export interface CommandDefinition {
  id: AppCommandId;
  labelKey: string;
  accelerator?: string;
  /** Other words people look for it by, in either language. */
  keywords?: string;
}

export const appCommandDefinitions: CommandDefinition[] = [
  { id: 'app.about', labelKey: 'common:menu.app.about' },
  { id: 'app.checkUpdates', labelKey: 'common:updates.check' },
  {
    id: 'app.settings',
    labelKey: 'common:settings.open',
    accelerator: 'CmdOrCtrl+,',
  },
  {
    id: 'app.quit',
    labelKey: 'common:menu.app.quit',
    accelerator: 'CmdOrCtrl+Q',
  },
  {
    id: 'file.new',
    labelKey: 'common:actions.new',
    accelerator: 'CmdOrCtrl+N',
  },
  {
    id: 'file.newWindow',
    labelKey: 'editor:windows.new',
    // Browsers keep ⇧⌘N for a private window.
    ...(isTauri && { accelerator: 'CmdOrCtrl+Shift+N' }),
  },
  {
    id: 'file.open',
    labelKey: 'common:actions.open',
    accelerator: 'CmdOrCtrl+O',
  },
  {
    id: 'file.manage',
    labelKey: 'editor:projects.menu',
    accelerator: 'CmdOrCtrl+Shift+O',
  },
  {
    id: 'file.save',
    labelKey: 'common:actions.save',
    accelerator: 'CmdOrCtrl+S',
  },
  {
    id: 'file.saveAs',
    labelKey: 'common:menu.file.saveAs',
    accelerator: 'CmdOrCtrl+Shift+S',
  },
  { id: 'file.saveAsStarter', labelKey: 'editor:starters.saveAs' },
  {
    id: 'file.close',
    labelKey: 'common:actions.close',
    accelerator: 'CmdOrCtrl+W',
  },
  {
    id: 'file.export',
    labelKey: 'common:actions.export',
    accelerator: 'CmdOrCtrl+E',
  },
  {
    id: 'file.share',
    labelKey: 'editor:title.share',
    accelerator: 'CmdOrCtrl+Shift+E',
  },
  {
    id: 'file.openDesign',
    labelKey: 'editor:interchange.open',
    accelerator: 'CmdOrCtrl+Alt+O',
  },
  { id: 'file.placeDesign', labelKey: 'editor:interchange.place' },
  { id: 'file.exportEditable', labelKey: 'editor:interchange.export' },
  {
    id: 'file.versions',
    labelKey: 'editor:versions.open',
    keywords: 'history restore compare snapshot historique restaurer comparer',
  },
  {
    id: 'file.exports',
    labelKey: 'editor:exports.title',
    keywords: 'queue render file attente rendu',
  },
  {
    id: 'file.campaign',
    labelKey: 'editor:campaign.open',
    keywords: 'csv bulk spreadsheet table série tableur tableau lot',
  },
  {
    id: 'file.media',
    labelKey: 'editor:media.open',
    keywords:
      'missing relink replace assets manquant remplacer polices fichiers',
  },
  {
    id: 'edit.undo',
    labelKey: 'common:actions.undo',
    accelerator: 'CmdOrCtrl+Z',
  },
  {
    id: 'edit.redo',
    labelKey: 'common:actions.redo',
    accelerator: 'CmdOrCtrl+Shift+Z',
  },
  { id: 'edit.cut', labelKey: 'common:menu.edit.cut' },
  {
    id: 'edit.copy',
    labelKey: 'common:menu.edit.copy',
    accelerator: 'CmdOrCtrl+C',
  },
  {
    id: 'edit.paste',
    labelKey: 'common:menu.edit.paste',
    accelerator: 'CmdOrCtrl+V',
  },
  {
    id: 'edit.copyStyle',
    labelKey: 'editor:style.copy',
    accelerator: 'CmdOrCtrl+Alt+C',
  },
  {
    id: 'edit.pasteStyle',
    labelKey: 'editor:style.paste',
    accelerator: 'CmdOrCtrl+Alt+V',
  },
  { id: 'edit.pasteStyleParts', labelKey: 'editor:style.pasteParts' },
  {
    id: 'edit.selectAll',
    labelKey: 'common:menu.edit.selectAll',
    accelerator: 'CmdOrCtrl+A',
  },
  {
    id: 'edit.duplicate',
    labelKey: 'common:actions.duplicate',
    accelerator: 'CmdOrCtrl+D',
  },
  {
    id: 'edit.delete',
    labelKey: 'common:actions.delete',
    accelerator: 'Delete',
  },
  { id: 'insert.brush', labelKey: 'editor:tools.brush' },
  { id: 'insert.pen', labelKey: 'editor:tools.pen' },
  { id: 'insert.rect', labelKey: 'editor:tools.rect' },
  { id: 'insert.ellipse', labelKey: 'editor:tools.ellipse' },
  { id: 'insert.line', labelKey: 'editor:tools.line' },
  { id: 'insert.arrow', labelKey: 'editor:tools.arrow' },
  { id: 'insert.triangle', labelKey: 'editor:tools.triangle' },
  { id: 'insert.diamond', labelKey: 'editor:tools.diamond' },
  { id: 'insert.badge', labelKey: 'editor:tools.badge' },
  { id: 'insert.star', labelKey: 'editor:tools.star' },
  { id: 'insert.emoji', labelKey: 'editor:tools.emoji' },
  { id: 'insert.text', labelKey: 'editor:tools.text', accelerator: 'T' },
  { id: 'insert.list', labelKey: 'editor:tools.list', accelerator: 'Shift+L' },
  { id: 'insert.image', labelKey: 'editor:tools.image', accelerator: 'I' },
  {
    id: 'insert.generateImage',
    labelKey: 'editor:generate.menu',
    keywords: 'ai ia',
  },
  {
    id: 'insert.imageFromClipboard',
    labelKey: 'common:menu.insert.imageFromClipboard',
  },
  { id: 'insert.svg', labelKey: 'editor:tools.svg' },
  { id: 'insert.qr', labelKey: 'editor:qr.insert' },
  { id: 'insert.chart', labelKey: 'editor:chart.title' },
  { id: 'insert.counter', labelKey: 'editor:chart.kinds.counter' },
  { id: 'insert.brushes', labelKey: 'editor:brushes.open' },
  {
    id: 'object.group',
    labelKey: 'editor:layersPanel.group',
    accelerator: 'CmdOrCtrl+G',
  },
  {
    id: 'object.ungroup',
    labelKey: 'editor:layersPanel.ungroup',
    accelerator: 'CmdOrCtrl+Shift+G',
  },
  { id: 'object.lock', labelKey: 'editor:layersPanel.lock' },
  { id: 'object.unlock', labelKey: 'editor:layersPanel.unlock' },
  { id: 'object.hide', labelKey: 'editor:layersPanel.hide' },
  { id: 'object.show', labelKey: 'editor:layersPanel.show' },
  { id: 'object.alignLeft', labelKey: 'editor:properties.alignLeft' },
  { id: 'object.alignCenterH', labelKey: 'editor:properties.alignCenterH' },
  { id: 'object.alignRight', labelKey: 'editor:properties.alignRight' },
  { id: 'object.alignTop', labelKey: 'editor:properties.alignTop' },
  { id: 'object.alignMiddle', labelKey: 'editor:properties.alignMiddle' },
  { id: 'object.alignBottom', labelKey: 'editor:properties.alignBottom' },
  { id: 'object.distributeH', labelKey: 'editor:properties.distributeH' },
  { id: 'object.distributeV', labelKey: 'editor:properties.distributeV' },
  { id: 'object.designTheme', labelKey: 'editor:themes.openDesign' },
  { id: 'object.motionTheme', labelKey: 'editor:themes.openMotion' },
  {
    id: 'object.forward',
    labelKey: 'common:menu.object.forward',
    accelerator: ']',
  },
  {
    id: 'object.backward',
    labelKey: 'common:menu.object.backward',
    accelerator: '[',
  },
  {
    id: 'object.front',
    labelKey: 'common:menu.object.front',
    accelerator: 'CmdOrCtrl+]',
  },
  {
    id: 'object.back',
    labelKey: 'common:menu.object.back',
    accelerator: 'CmdOrCtrl+[',
  },
  {
    id: 'view.zoomIn',
    labelKey: 'editor:status.zoomIn',
    accelerator: 'CmdOrCtrl+=',
  },
  {
    id: 'view.zoomOut',
    labelKey: 'editor:status.zoomOut',
    accelerator: 'CmdOrCtrl+-',
  },
  {
    id: 'view.palette',
    labelKey: 'editor:palette.open',
    accelerator: 'CmdOrCtrl+K',
  },
  { id: 'view.review', labelKey: 'editor:review.button' },
  { id: 'view.overview', labelKey: 'editor:overview.title' },
  {
    id: 'view.fit',
    labelKey: 'editor:status.fitToScreen',
    accelerator: 'CmdOrCtrl+0',
  },
  { id: 'view.toggleSnap', labelKey: 'editor:status.snap' },
  { id: 'view.animate', labelKey: 'editor:animate.mode.animate' },
  { id: 'view.play', labelKey: 'editor:animate.transport.toggle' },
  { id: 'view.theme', labelKey: 'common:theme.toggle' },
  {
    id: 'ai.design',
    labelKey: 'editor:aiDesign.menu',
    keywords: 'prompt template generate edit change modèle générer modifier',
  },
  { id: 'ai.translate', labelKey: 'editor:ai.translate' },
  {
    id: 'ai.toggleAgentDrawing',
    labelKey: 'common:settings.agentDrawing.enable',
  },
  {
    id: 'window.playback',
    labelKey: 'editor:playback.open',
    keywords: 'preview present second display aperçu présenter écran',
  },
  { id: 'window.moveTab', labelKey: 'editor:windows.move' },
  {
    id: 'window.shortcuts',
    labelKey: 'common:shortcuts.open',
    accelerator: '?',
  },
  { id: 'help.welcome', labelKey: 'common:welcome.open' },
  { id: 'help.github', labelKey: 'editor:title.github' },
  { id: 'help.diagnostics', labelKey: 'editor:diagnostics.title' },
];

let context: CommandContext | null = null;

export function registerAppCommandHandlers(next: CommandContext): () => void {
  context = next;
  return () => {
    if (context === next) context = null;
  };
}

export function activeProjectId(): string | null {
  return useWorkspaceStore.getState().activeProjectId;
}

function activeProject() {
  const id = activeProjectId();
  return id ? useProjectStore.getState().projects[id] : null;
}

function activeArtboard() {
  const project = activeProject();
  const activeArtboardId = useSelectionStore.getState().activeArtboardId;
  return project
    ? (project.artboards.find((artboard) => artboard.id === activeArtboardId) ??
        project.artboards[0] ??
        null)
    : null;
}

export function inAnimateMode(): boolean {
  const id = activeProjectId();
  return id !== null && useWorkspaceStore.getState().modeByProject[id] === 'animate';
}

function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}

function activeTextControl(): HTMLInputElement | HTMLTextAreaElement | null {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    return el;
  }
  return null;
}

function activeContentEditable(): HTMLElement | null {
  const el = document.activeElement;
  if (el instanceof HTMLElement && el.isContentEditable) return el;
  return null;
}

/** Text being typed, which Edit commands act on before the canvas. */
function editingText(): boolean {
  const control = activeTextControl();
  if (control instanceof HTMLInputElement)
    return !/^(button|checkbox|color|file|radio|range|reset|submit)$/.test(
      control.type,
    );
  return Boolean(control || activeContentEditable());
}

function hasDomTextSurface(): boolean {
  const selection = window.getSelection()?.toString() ?? '';
  return Boolean(
    modalOpen() ||
    activeTextControl() ||
    activeContentEditable() ||
    selection.length > 0,
  );
}

function selectedDomText(): string {
  const control = activeTextControl();
  if (control) {
    const start = control.selectionStart ?? 0;
    const end = control.selectionEnd ?? start;
    return control.value.slice(start, end);
  }
  return window.getSelection()?.toString() ?? '';
}

async function copyDomSelection(): Promise<boolean> {
  const text = selectedDomText();
  if (text.length > 0) return clipboard.writeText(text);
  if (document.queryCommandSupported?.('copy')) {
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
  return false;
}

function dispatchTextInput(target: HTMLElement, text: string): void {
  try {
    target.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertFromPaste',
        data: text,
      }),
    );
  } catch {
    target.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

async function pasteIntoDomTarget(): Promise<boolean> {
  const text = await clipboard.readText?.();
  if (text == null) return false;

  const control = activeTextControl();
  if (control) {
    const start = control.selectionStart ?? control.value.length;
    const end = control.selectionEnd ?? start;
    control.setRangeText(text, start, end, 'end');
    dispatchTextInput(control, text);
    control.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  const editable = activeContentEditable();
  if (editable) {
    editable.focus();
    const inserted = document.execCommand('insertText', false, text);
    if (!inserted)
      editable.textContent = `${editable.textContent ?? ''}${text}`;
    dispatchTextInput(editable, text);
    return true;
  }

  return false;
}

function selectAllDomTarget(): boolean {
  const control = activeTextControl();
  if (control) {
    control.select();
    return true;
  }

  const editable = activeContentEditable();
  if (editable) {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(editable);
    selection?.removeAllRanges();
    selection?.addRange(range);
    return true;
  }

  return false;
}

function blobPart(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function getAppCommandState(id: AppCommandId): { enabled: boolean } {
  const project = activeProject();
  const selectedCount = useSelectionStore.getState().selectedLayerIds.length;
  const history = project
    ? historyStore.getState().histories[project.id]
    : undefined;
  if (
    (id === 'edit.copy' || id === 'edit.paste' || id === 'edit.selectAll') &&
    hasDomTextSurface()
  ) {
    return { enabled: true };
  }
  if (/^edit\.(undo|redo|cut|delete)$/.test(id)) {
    if (editingText()) return { enabled: true };
    // The canvas must not change behind a dialog.
    if (modalOpen()) return { enabled: false };
  }
  if (id === 'ai.toggleAgentDrawing') return { enabled: true };
  if (
    id === 'view.review' ||
    id === 'view.overview' ||
    id === 'view.animate' ||
    id === 'view.play' ||
    id.startsWith('file.') ||
    id.startsWith('edit.') ||
    id.startsWith('object.') ||
    id.startsWith('ai.') ||
    id === 'window.playback' ||
    id === 'window.moveTab' ||
    id === 'help.diagnostics'
  ) {
    if (
      id === 'file.new' ||
      id === 'file.newWindow' ||
      id === 'file.exports' ||
      id === 'file.open' ||
      id === 'file.manage' ||
      id === 'file.openDesign'
    ) {
      return { enabled: true };
    }
    // A new AI design makes its own project, so it needs none open.
    if (!project && id !== 'ai.design') return { enabled: false };
  }
  if (id === 'window.moveTab')
    return {
      enabled:
        windowLink.supported && useWorkspaceStore.getState().openTabIds.length > 1,
    };
  if (
    id === 'insert.generateImage' &&
    !canGenerateImages(aiSettingsStore.getState().settings)
  )
    return { enabled: false };
  if (id.startsWith('insert.'))
    return {
      enabled: Boolean(
        project &&
        useWorkspaceStore.getState().modeByProject[project.id] !== 'animate',
      ),
    };
  if (id === 'view.play') {
    const board = activeArtboard();
    return { enabled: inAnimateMode() && !!board && isArtboardAnimatable(board) };
  }
  if (id === 'edit.paste') return { enabled: true };
  if (id === 'edit.copyStyle') return { enabled: selectedCount === 1 };
  if (id === 'edit.pasteStyle' || id === 'edit.pasteStyleParts')
    return { enabled: selectedCount > 0 && hasCopiedStyle() };
  if (id === 'edit.cut')
    return { enabled: selectedCount > 0 && !hasDomTextSurface() };
  if (id.startsWith('object.')) {
    const ids = useSelectionStore.getState().selectedLayerIds;
    const layers = activeArtboard()?.layers ?? [];
    const top = layers.filter((layer) => ids.includes(layer.id));
    if (id === 'object.designTheme' || id === 'object.motionTheme')
      return { enabled: layers.length > 0 };
    if (id === 'object.group') return { enabled: top.length >= 2 };
    if (id === 'object.ungroup')
      return { enabled: selectedCount === 1 && top[0]?.type === 'group' };
    if (id.startsWith('object.distribute'))
      return { enabled: top.filter((l) => !l.locked && l.visible).length >= 3 };
    if (id.startsWith('object.align'))
      return {
        enabled:
          top.filter((l) => !l.locked && l.visible).length >=
          Math.min(2, Math.max(1, selectedCount)),
      };
    if (
      id === 'object.lock' ||
      id === 'object.unlock' ||
      id === 'object.hide' ||
      id === 'object.show'
    ) {
      return {
        enabled: ids.some((key) => {
          const layer = findLayer(layers, key);
          if (!layer) return false;
          return id === 'object.lock'
            ? !layer.locked
            : id === 'object.unlock'
              ? layer.locked
              : id === 'object.hide'
                ? layer.visible
                : !layer.visible;
        }),
      };
    }
    return { enabled: top.length > 0 };
  }
  if (id === 'edit.delete' || id === 'edit.duplicate' || id === 'edit.copy') {
    return { enabled: selectedCount > 0 };
  }
  if (
    id.startsWith('ai.') &&
    !isAiEnabled(aiSettingsStore.getState().settings)
  ) {
    return { enabled: false };
  }
  if (id === 'edit.undo') return { enabled: (history?.past.length ?? 0) > 0 };
  if (id === 'edit.redo') return { enabled: (history?.future.length ?? 0) > 0 };
  return { enabled: true };
}

/** Why a command cannot run now, as a key under `palette.reasons`. */
export type CommandReason =
  | 'project'
  | 'design'
  | 'ai'
  | 'imageAi'
  | 'undo'
  | 'redo'
  | 'copyStyle'
  | 'select'
  | 'selectOne'
  | 'selectTwo'
  | 'selectThree'
  | 'selectGroup'
  | 'empty'
  | 'animation'
  | 'done'
  | 'onlyTab';

export function getCommandReason(id: AppCommandId): CommandReason | null {
  if (getAppCommandState(id).enabled) return null;
  if (id.startsWith('ai.') && !isAiEnabled(aiSettingsStore.getState().settings))
    return 'ai';
  if (!activeProject()) return 'project';
  if (
    id === 'insert.generateImage' &&
    !canGenerateImages(aiSettingsStore.getState().settings)
  )
    return 'imageAi';
  if (id.startsWith('insert.')) return 'design';
  if (id === 'view.play') return 'animation';
  if (id === 'window.moveTab') return 'onlyTab';
  if (id === 'edit.undo') return 'undo';
  if (id === 'edit.redo') return 'redo';
  if (id === 'edit.copyStyle') return 'selectOne';
  if (id.startsWith('edit.pasteStyle') && !hasCopiedStyle()) return 'copyStyle';
  if (id === 'object.designTheme' || id === 'object.motionTheme')
    return 'empty';
  if (id === 'object.group') return 'selectTwo';
  if (id === 'object.ungroup') return 'selectGroup';
  if (id.startsWith('object.distribute')) return 'selectThree';
  return /^object\.(lock|unlock|hide|show)$/.test(id) &&
    useSelectionStore.getState().selectedLayerIds.length
    ? 'done'
    : 'select';
}

/** Open the settings on one of their tabs. */
export function openAppSettings(tab: SettingsTab): void {
  context?.openSettings(tab);
}

function setTool(tool: EditorTool): void {
  useUiStore.getState().setActiveTool(tool);
}

async function openImageFiles(): Promise<void> {
  const project = activeProject();
  const artboard = activeArtboard();
  const openImages = files.openImageFilesFromDisk;
  if (!project || !artboard || !openImages) return;
  const images = await openImages();
  for (const image of images) {
    if (image.mimeType === 'image/svg+xml') {
      try {
        const file = new File([blobPart(image.bytes)], image.name, {
          type: image.mimeType,
        });
        await importSvgFile(project.id, artboard.id, file);
      } catch {
        useUiStore
          .getState()
          .setToast(i18n.t('editor:svgLibrary.importFailed'));
      }
      continue;
    }
    const blob = new Blob([blobPart(image.bytes)], { type: image.mimeType });
    const asset = await saveImageBlobAsset(project.id, blob, {
      name: image.name,
      mimeType: image.mimeType,
    });
    addImportedAssetLayer(
      project.id,
      asset,
      artboard.width * 0.15,
      artboard.height * 0.15,
    );
  }
}

async function pasteImageFromClipboard(): Promise<void> {
  if (!activeProject() || !clipboard.readImage) return;
  const blob = await clipboard.readImage();
  if (blob)
    await insertImage(
      blob,
      `Clipboard image ${new Date().toLocaleTimeString()}`,
      'image/png',
    );
}

/** Put a picture on the active artboard, in a project that is open. */
export async function insertImage(
  blob: Blob,
  name: string,
  mimeType = blob.type,
): Promise<void> {
  const project = activeProject();
  const artboard = activeArtboard();
  if (!project || !artboard) return;
  const asset = await saveImageBlobAsset(project.id, blob, { name, mimeType });
  addImportedAssetLayer(
    project.id,
    asset,
    artboard.width * 0.15,
    artboard.height * 0.15,
  );
}

/** Paste clipboard content on the active artboard, and say so if it fails. */
export async function pasteIntoProject(content: RichClipboard): Promise<void> {
  const project = activeProject();
  if (!project) return;
  try {
    await pasteContent(project.id, content);
  } catch (error) {
    if (isAbort(error)) return;
    console.error('[Calqo] paste failed', error);
    useUiStore.getState().setToast(i18n.t('editor:paste.failed'));
  }
}

export async function invokeAppCommand(id: AppCommandId): Promise<void> {
  if (!getAppCommandState(id).enabled) return;
  const projectId = activeProjectId();
  const ui = useUiStore.getState();
  switch (id) {
    case 'app.about':
      // The version is at the foot of the settings.
      context?.openSettings();
      return;
    case 'app.checkUpdates':
      // Show the result where it can be read: the Updates section reports
      // "up to date" and any failure, while the banner handles the hit.
      context?.openUpdates();
      await useUpdaterStore.getState().check();
      return;
    case 'app.settings':
      context?.openSettings();
      return;
    case 'app.quit':
      if (isTauri) await requestQuit();
      return;
    case 'file.new':
      context?.openNewProject();
      return;
    case 'file.newWindow':
      await appWindow.openWindow();
      return;
    case 'window.moveTab': {
      const { openInNewWindow } = await import('@/app/windows');
      if (projectId) await openInNewWindow(projectId);
      return;
    }
    case 'window.playback':
      if (!(await openPlayback()))
        ui.setToast(i18n.t('editor:playback.blocked'));
      return;
    case 'file.versions':
      ui.setToolDialog({ kind: 'versions' });
      return;
    case 'file.exports':
      ui.setToolDialog({ kind: 'exports' });
      return;
    case 'file.open':
      if (isTauri)
        await openNativeProjectFile().catch((error: unknown) => {
          if (!isAbort(error)) throw error;
        });
      else window.dispatchEvent(new CustomEvent('calqo:open-import'));
      return;
    case 'file.manage':
      context?.openProjects();
      return;
    case 'file.save':
      if (!projectId) return;
      if (isTauri) await saveNativeProjectFile(projectId, 'save');
      else await saveProject(projectId);
      return;
    case 'file.saveAs':
      if (!projectId) return;
      if (isTauri) await saveNativeProjectFile(projectId, 'saveAs');
      else await exportProjectFile(projectId);
      return;
    case 'file.saveAsStarter': {
      if (!projectId) return;
      try {
        const record = await withProgress('starter', () =>
          saveProjectAsStarter(projectId),
        );
        if (record) {
          ui.setToast(i18n.t('editor:starters.saved', { name: record.name }));
        }
      } catch (error) {
        console.error('[Calqo] save-as-starter failed', error);
        ui.setToast(i18n.t('editor:starters.saveFailed'));
      }
      return;
    }
    case 'file.close':
      if (projectId) await requestTabClose(projectId);
      return;
    case 'file.export':
      context?.openExport();
      return;
    case 'file.openDesign':
      ui.setToolDialog({ kind: 'open' });
      return;
    case 'file.placeDesign':
      ui.setToolDialog({ kind: 'place' });
      return;
    case 'file.exportEditable':
      ui.setToolDialog({ kind: 'exportEditable' });
      return;
    case 'file.campaign':
      ui.setToolDialog({ kind: 'campaign' });
      return;
    case 'file.media':
      ui.setToolDialog({ kind: 'media' });
      return;
    case 'edit.pasteStyleParts':
      ui.setToolDialog({ kind: 'pasteStyle' });
      return;
    case 'insert.qr':
      ui.setToolDialog({ kind: 'qr' });
      return;
    case 'insert.chart':
    case 'insert.counter':
      if (projectId)
        addChart(projectId, id === 'insert.chart' ? 'column' : 'counter');
      return;
    case 'insert.brushes':
      ui.setToolDialog({ kind: 'brushes' });
      return;
    case 'view.palette': {
      // Finish typing first, so that commands act on the canvas. What is
      // available has to be read before the dialog takes over.
      if (document.activeElement instanceof HTMLElement)
        document.activeElement.blur();
      const blocked: Partial<Record<AppCommandId, CommandReason>> = {};
      for (const command of appCommandDefinitions) {
        const reason = getCommandReason(command.id);
        if (reason) blocked[command.id] = reason;
      }
      ui.setToolDialog({ kind: 'palette', blocked });
      return;
    }
    case 'object.designTheme':
      ui.setToolDialog({ kind: 'themes', tab: 'design' });
      return;
    case 'object.motionTheme':
      ui.setToolDialog({ kind: 'themes', tab: 'motion' });
      return;
    case 'file.share': {
      const project = activeProject();
      const artboard = activeArtboard();
      if (project && artboard) {
        const { shareArtboardPng } = await import('@/editor/export/share');
        await shareArtboardPng(project, artboard);
      }
      return;
    }
    case 'edit.undo':
      if (editingText()) {
        document.execCommand('undo');
        return;
      }
      if (projectId) undoProject(projectId);
      return;
    case 'edit.redo':
      if (editingText()) {
        document.execCommand('redo');
        return;
      }
      if (projectId) redoProject(projectId);
      return;
    case 'edit.cut':
      if (editingText()) {
        if (selectedDomText() && (await copyDomSelection()))
          document.execCommand('delete');
        return;
      }
      if (projectId) {
        await copyLayers(projectId);
        deleteSelectedLayers(projectId);
      }
      return;
    case 'edit.copy':
      if (hasDomTextSurface()) {
        await copyDomSelection();
        return;
      }
      if (projectId) await copyLayers(projectId);
      return;
    case 'edit.paste':
      if (hasDomTextSurface()) {
        await pasteIntoDomTarget();
        return;
      }
      // Without permission to read the clipboard, paste Calqo's own layers.
      await pasteIntoProject(
        (await clipboard.readRich()) ?? {
          image: null,
          svg: null,
          html: null,
          text: null,
        },
      );
      return;
    case 'edit.copyStyle':
      if (projectId) copyLayerStyle(projectId);
      return;
    case 'edit.pasteStyle':
      if (projectId) pasteLayerStyle(projectId);
      return;
    case 'edit.selectAll':
      if (hasDomTextSurface()) {
        selectAllDomTarget();
        return;
      }
      if (projectId) selectAllLayers(projectId);
      return;
    case 'edit.duplicate':
      if (projectId) duplicateSelectedLayers(projectId);
      return;
    case 'edit.delete':
      if (editingText()) {
        document.execCommand('delete');
        return;
      }
      if (projectId) deleteSelectedLayers(projectId);
      return;
    case 'insert.brush':
    case 'insert.pen':
    case 'insert.rect':
    case 'insert.ellipse':
    case 'insert.line':
    case 'insert.arrow':
    case 'insert.triangle':
    case 'insert.diamond':
    case 'insert.badge':
    case 'insert.star':
      setTool(id.slice('insert.'.length) as EditorTool);
      return;
    case 'insert.emoji':
      if (projectId) {
        ui.setEmojiDialog(true);
      }
      return;
    case 'insert.text':
      setTool('text');
      return;
    case 'insert.list':
      setTool('list');
      return;
    case 'insert.image':
      if (isTauri) await openImageFiles();
      else setTool('image');
      return;
    case 'insert.imageFromClipboard':
      await pasteImageFromClipboard();
      return;
    case 'insert.svg':
      ui.setMarkerPickerLayerId(null);
      ui.setSvgDialog(true);
      return;
    case 'object.group':
      if (projectId) groupSelectedLayers(projectId);
      return;
    case 'object.ungroup':
      if (projectId) ungroupSelected(projectId);
      return;
    case 'object.lock':
    case 'object.unlock':
    case 'object.hide':
    case 'object.show':
      if (projectId)
        updateLayersInActiveArtboard(
          projectId,
          useSelectionStore.getState().selectedLayerIds,
          id === 'object.lock' || id === 'object.unlock'
            ? { locked: id === 'object.lock' }
            : { visible: id === 'object.show' },
        );
      return;
    case 'object.alignLeft':
    case 'object.alignCenterH':
    case 'object.alignRight':
    case 'object.alignTop':
    case 'object.alignMiddle':
    case 'object.alignBottom': {
      const mode = {
        'object.alignLeft': 'left',
        'object.alignCenterH': 'center-h',
        'object.alignRight': 'right',
        'object.alignTop': 'top',
        'object.alignMiddle': 'middle',
        'object.alignBottom': 'bottom',
      } as const;
      const align =
        useSelectionStore.getState().selectedLayerIds.length === 1
          ? alignSelectionToArtboard
          : alignSelectedLayers;
      if (projectId) align(projectId, mode[id]);
      return;
    }
    case 'object.distributeH':
    case 'object.distributeV':
      if (projectId)
        distributeSelectedLayers(
          projectId,
          id === 'object.distributeH' ? 'horizontal' : 'vertical',
        );
      return;
    case 'object.forward':
      if (projectId) shiftSelectionZOrder(projectId, 'forward');
      return;
    case 'object.backward':
      if (projectId) shiftSelectionZOrder(projectId, 'backward');
      return;
    case 'object.front':
      if (projectId) shiftSelectionZOrder(projectId, 'front');
      return;
    case 'object.back':
      if (projectId) shiftSelectionZOrder(projectId, 'back');
      return;
    case 'view.zoomIn':
      ui.setZoom(ui.zoom * ZOOM_STEP);
      return;
    case 'view.zoomOut':
      ui.setZoom(ui.zoom / ZOOM_STEP);
      return;
    case 'view.review':
      ui.setOverviewMode(false);
      ui.setReviewOpen(true);
      return;
    case 'view.overview':
      ui.toggleOverviewMode();
      return;
    case 'view.fit':
      ui.requestFit();
      return;
    case 'view.toggleSnap':
      ui.setSnapEnabled(!ui.snapEnabled);
      return;
    case 'view.animate':
      if (projectId)
        useWorkspaceStore
          .getState()
          .setMode(projectId, inAnimateMode() ? 'design' : 'animate');
      return;
    case 'view.play': {
      const playback = animationPlaybackStore.getState();
      if (playback.status === 'playing') playback.pause();
      else playback.play();
      return;
    }
    case 'view.theme':
      ui.toggleTheme();
      return;
    case 'ai.design':
      ui.setAiDialog('design');
      return;
    case 'insert.generateImage':
      ui.setAiDialog('generate');
      return;
    case 'ai.translate':
      ui.setAiDialog('translate');
      return;
    case 'ai.toggleAgentDrawing': {
      const store = mcpStore.getState();
      store.setEnabled(!store.settings.enabled);
      const { syncMcpServer } = await import('@/editor/mcp/bridge');
      await syncMcpServer();
      return;
    }
    case 'window.shortcuts':
      context?.openShortcuts();
      return;
    case 'help.welcome':
      ui.setWelcomeOpen(true);
      return;
    case 'help.github':
      if (isTauri) {
        const { openUrl } = await import('@tauri-apps/plugin-opener');
        await openUrl(APP_REPOSITORY_URL);
      } else {
        window.open(APP_REPOSITORY_URL, '_blank', 'noopener,noreferrer');
      }
      return;
    case 'help.diagnostics':
      context?.openDiagnostics();
      return;
  }
}

export function invokeAppCommandSync(id: AppCommandId): void {
  void invokeAppCommand(id).catch((error) => {
    console.error(`[Calqo] command failed: ${id}`, error);
  });
}
