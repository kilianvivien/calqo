import type { DialogAdapter } from './DialogAdapter';

export const tauriDialogAdapter: DialogAdapter = {
  async saveChanges({ title, message: detail, save, discard, cancel }) {
    const { invoke } = await import('@tauri-apps/api/core');
    const result = await invoke<string>('confirm_document_close', {
      title,
      detail,
      buttons: [save, discard, cancel],
    });
    return result === 'save' || result === 'discard' ? result : 'cancel';
  },

  async confirm(options): Promise<boolean> {
    const { confirm } = await import('@tauri-apps/plugin-dialog');
    return confirm(options.message, {
      title: options.title,
      kind: options.danger ? 'warning' : 'info',
      okLabel: options.confirmLabel,
      cancelLabel: options.cancelLabel,
    });
  },
};
