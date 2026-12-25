import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GlassSegmentedControl,
  ModalHeader,
  ModalOverlay,
} from '@/components/glass';
import { useActiveProject } from '@/lib/state/selectors';
import { useUiStore } from '@/lib/state/uiStore';
import { CreateDesign } from './CreateDesign';
import { EditDesign } from './EditDesign';

/** What both halves of the dialog share. */
export interface AiDesignFormProps {
  /** Kept while switching between the two, and after closing. */
  prompt: string;
  setPrompt: (prompt: string) => void;
  /** The other half stays out of reach while a request runs. */
  onBusy: (busy: boolean) => void;
  onClose: () => void;
  onOpenAgentSettings: () => void;
}

let draft = '';

/** Describe a new design, or a change to the artboard on screen. */
export function AiDesignDialog({
  onOpenAgentSettings,
}: {
  onOpenAgentSettings: () => void;
}) {
  const open = useUiStore((s) => s.aiDialog === 'design');
  return open ? <Inner onOpenAgentSettings={onOpenAgentSettings} /> : null;
}

function Inner({ onOpenAgentSettings }: { onOpenAgentSettings: () => void }) {
  const { t } = useTranslation('editor');
  const project = useActiveProject();
  // An empty project has nothing to change yet.
  const [mode, setMode] = useState<'new' | 'edit'>(() =>
    project?.artboards.some((board) => board.layers.length) ? 'edit' : 'new',
  );
  const [prompt, setText] = useState(draft);
  const [busy, setBusy] = useState(false);
  // Both forms cancel their request when they unmount.
  const close = () => useUiStore.getState().setAiDialog('none');
  const shown = project ? mode : 'new';
  const form: AiDesignFormProps = {
    prompt,
    setPrompt: (next) => {
      draft = next;
      setText(next);
    },
    onBusy: setBusy,
    onClose: close,
    onOpenAgentSettings: () => {
      close();
      onOpenAgentSettings();
    },
  };

  return (
    <ModalOverlay
      open
      onClose={close}
      labelledBy="ai-design-title"
      className="calqo-scroll max-h-[88vh] w-[min(540px,100%)] overflow-y-auto p-5"
    >
      <ModalHeader
        id="ai-design-title"
        title={t('aiDesign.title')}
        subtitle={t(shown === 'new' ? 'aiDesign.newHint' : 'aiDesign.editHint')}
        onClose={close}
      />
      {project && (
        <GlassSegmentedControl<'new' | 'edit'>
          ariaLabel={t('aiDesign.mode')}
          className="mb-3 flex [&>button]:flex-1"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'edit', label: t('aiDesign.edit'), disabled: busy },
            { value: 'new', label: t('aiDesign.new'), disabled: busy },
          ]}
        />
      )}
      {shown === 'new' ? <CreateDesign {...form} /> : <EditDesign {...form} />}
    </ModalOverlay>
  );
}
