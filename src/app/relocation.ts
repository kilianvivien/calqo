import { desktop, dialog } from '@/lib/adapters';
import { flushPendingSaves } from '@/editor/commands/projectCommands';
import { flushDocumentSession } from '@/editor/export/documentSession';
import i18n from '@/lib/i18n';
import { useUiStore } from '@/lib/state/uiStore';

/** Offer to move Calqo to Applications when it runs from the disk image or a
 * temporary copy. Asked once per launch; Cancel changes nothing. */
export async function offerRelocation(): Promise<void> {
  if (!(await desktop.needsRelocation().catch(() => false))) return;
  const accepted = await dialog.confirm({
    title: i18n.t('common:relocate.title'),
    message: i18n.t('common:relocate.message'),
  });
  if (!accepted) return;
  try {
    await flushPendingSaves();
    await flushDocumentSession();
    await desktop.moveToApplications(false).catch(async (error: unknown) => {
      if (!String(error).includes('exists')) throw error;
      const replace = await dialog.confirm({
        title: i18n.t('common:relocate.replaceTitle'),
        message: i18n.t('common:relocate.replaceMessage'),
      });
      if (replace) await desktop.moveToApplications(true);
    });
  } catch (error) {
    console.error('[Calqo] could not move to Applications', error);
    useUiStore.getState().setToast(i18n.t('common:relocate.failed'));
  }
}
