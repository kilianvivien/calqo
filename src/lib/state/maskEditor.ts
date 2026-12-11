import { create } from 'zustand';
import type { MaskStroke } from '@/lib/schema';

export const useMaskEditor = create<{
  id?: string;
  full?: boolean;
  view: boolean;
  painting: boolean;
  brush: Omit<MaskStroke, 'points'>;
}>(() => ({
  view: false,
  painting: false,
  brush: { mode: 'erase', size: 80, hardness: 0.8, opacity: 1 },
}));
