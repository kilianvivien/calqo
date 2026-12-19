import { Download } from 'lucide-react';
import { GlassButton } from '@/components/glass';
import { useTranslation } from 'react-i18next';
import {
  downloadCalqoAgentSkill,
  downloadClaudeAgentSkill,
} from '@/editor/ai/agentSkillFile';
export function SkillDownloads() {
  const { t } = useTranslation('common');
  return (
    <div className="space-y-2">
      <p className="text-[12.5px] leading-relaxed text-[var(--calqo-text-3)]">
        {t('settings.ai.agentSkillHint')}
      </p>
      <div className="flex flex-wrap gap-2">
        <GlassButton onClick={() => void downloadCalqoAgentSkill()}>
          <Download size={14} />
          {t('settings.ai.downloadSkill')}
        </GlassButton>
        <GlassButton onClick={() => void downloadClaudeAgentSkill()}>
          <Download size={14} />
          {t('settings.ai.downloadClaudeSkill')}
        </GlassButton>
      </div>
    </div>
  );
}
