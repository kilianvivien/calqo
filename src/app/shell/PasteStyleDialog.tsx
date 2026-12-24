import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton, ModalOverlay } from '@/components/glass';
import {
  pastableStyleParts,
  pasteLayerStyle,
  type StylePart,
} from '@/editor/commands/projectCommands';
import { useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';

/** Choose which parts of the copied look the selected layers get. */
export function PasteStyleDialog() {
  const open = useUiStore((s) => s.toolDialog?.kind === 'pasteStyle');
  const project = useActiveProject();
  return open && project ? <Inner projectId={project.id} /> : null;
}

function Inner({ projectId }: { projectId: string }) {
  const { t } = useTranslation('editor');
  const [parts] = useState(() => pastableStyleParts(projectId));
  const [chosen, setChosen] = useState<StylePart[]>(parts);
  const close = () => useUiStore.getState().setToolDialog(null);
  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="paste-style-title"
      className="glass glass-strong w-[min(360px,calc(100vw-2rem))] rounded-[28px] border border-[var(--calqo-divider)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.32)]"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          pasteLayerStyle(projectId, chosen);
          close();
        }}
      >
        <h2 id="paste-style-title" className="text-[16px] font-semibold">
          {t('style.partsTitle')}
        </h2>
        <p className="mt-0.5 text-[12px] text-[var(--calqo-text-3)]">
          {t('style.partsHint')}
        </p>
        <div className="my-4 space-y-2.5 text-[13px]">
          {parts.map((part) => (
            <label key={part} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={chosen.includes(part)}
                onChange={(event) =>
                  setChosen((now) =>
                    event.target.checked
                      ? [...now, part]
                      : now.filter((other) => other !== part),
                  )
                }
              />
              {t(`style.parts.${part}`)}
            </label>
          ))}
        </div>
        <footer className="flex justify-end gap-2">
          <GlassButton type="button" onClick={close}>
            {t('common:actions.cancel')}
          </GlassButton>
          <GlassButton
            type="submit"
            variant="primary"
            disabled={!chosen.length}
          >
            {t('style.paste')}
          </GlassButton>
        </footer>
      </form>
    </ModalOverlay>
  );
}
