import { create } from 'zustand';

// Transient, never serialized or used by the export pipeline.
export const usePhotoPreview = create<{
  ids: string[];
  fraction: number;
  dragging: boolean;
}>(() => ({ ids: [], fraction: 0, dragging: false }));
