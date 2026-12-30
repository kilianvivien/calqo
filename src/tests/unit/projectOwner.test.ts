import { afterEach, expect, it, vi } from 'vitest';

const held = vi.hoisted(
  () => new Set<string>(['calqo-project-theirs', 'calqo-file-/theirs.calqo']),
);
vi.mock('@/lib/adapters/window/windowLink', () => ({
  windowLink: {
    supported: true,
    held: async () => held,
    hold: async (name: string) => {
      if (held.has(name)) return null;
      held.add(name);
      return () => held.delete(name);
    },
  },
}));

import { desktopFileStore } from '@/lib/state/desktopFileStore';
import { claimProject, fileIsElsewhere } from '@/lib/state/projectOwner';
import { workspaceStore } from '@/lib/state/workspaceStore';

afterEach(() => {
  workspaceStore.setState({ openTabIds: [], activeProjectId: null });
  desktopFileStore.setState({ files: {}, recent: [] });
});

it('gives a project to one window, until its tab closes', async () => {
  expect(await claimProject('theirs')).toBe(false);
  expect(await claimProject('mine')).toBe(true);
  expect(await claimProject('mine')).toBe(true);
  workspaceStore.getState().openTab('mine');
  workspaceStore.setState({ openTabIds: [] });
  expect(held.has('calqo-project-mine')).toBe(false);
});

it('gives a file on disk to one window, while a project is linked to it', async () => {
  expect(await fileIsElsewhere('/theirs.calqo')).toBe(true);
  desktopFileStore.getState().linkFile('p', '/mine.calqo');
  await vi.waitFor(() => expect(held.has('calqo-file-/mine.calqo')).toBe(true));
  expect(await fileIsElsewhere('/mine.calqo')).toBe(false);
  desktopFileStore.getState().clearFile('p');
  expect(held.has('calqo-file-/mine.calqo')).toBe(false);
});
