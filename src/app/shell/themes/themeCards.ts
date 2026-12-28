import type { CalqoArtboard, CalqoProject } from '@/lib/schema';

export interface ThemeTabProps {
  project: CalqoProject;
  artboard: CalqoArtboard;
  artboardIds?: string[];
  close: () => void;
}

export const card =
  'min-w-0 rounded-[12px] border p-1.5 text-left transition-colors duration-[var(--calqo-t-fast)]';
export const cardState = (on: boolean) =>
  on
    ? 'border-[var(--calqo-accent)] bg-[var(--calqo-accent-soft)]'
    : 'border-[var(--calqo-divider)] bg-[var(--calqo-glass-thin)] hover:border-[var(--calqo-accent)]';
export const note = 'text-[11.5px] leading-relaxed text-[var(--calqo-text-3)]';
