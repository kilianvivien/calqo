import { useTranslation } from 'react-i18next';
import { Palette, Sparkles } from 'lucide-react';
import { GlassButton } from '@/components/glass';
import { useUiStore } from '@/lib/state/uiStore';

/** Opens the Themes window on designs or on animations. */
export function ThemeButtons({
  only,
  onOpen,
}: {
  only?: 'design' | 'motion';
  onOpen?: () => void;
}) {
  const { t } = useTranslation('editor');
  const open = (tab: 'design' | 'motion') => {
    onOpen?.();
    useUiStore.getState().setToolDialog({ kind: 'themes', tab });
  };
  return (
    <div className={only ? '' : 'grid grid-cols-2 gap-2'}>
      {only !== 'motion' && (
        <GlassButton className="w-full" onClick={() => open('design')}>
          <Palette size={13} />
          {t('themes.openDesign')}
        </GlassButton>
      )}
      {only !== 'design' && (
        <GlassButton className="w-full" onClick={() => open('motion')}>
          <Sparkles size={13} />
          {t('themes.openMotion')}
        </GlassButton>
      )}
    </div>
  );
}
