import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WELCOME_KEY,
  markWelcomeSeen,
  shouldWelcome,
} from '@/app/onboarding/firstRun';
import { storage } from '@/lib/adapters';

describe('first-run welcome', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('welcomes someone with no projects until the tour is seen', async () => {
    vi.spyOn(storage, 'listProjects').mockResolvedValue([]);
    expect(await shouldWelcome()).toBe(true);
    markWelcomeSeen();
    expect(await shouldWelcome()).toBe(false);
  });

  it('never interrupts someone with saved projects, even if they delete them', async () => {
    const list = vi
      .spyOn(storage, 'listProjects')
      .mockResolvedValue([{ id: 'p1' }] as never);
    expect(await shouldWelcome()).toBe(false);
    expect(localStorage.getItem(WELCOME_KEY)).toBe('1');
    list.mockResolvedValue([]);
    expect(await shouldWelcome()).toBe(false);
  });

  it('stays out of the way when storage cannot be read', async () => {
    vi.spyOn(storage, 'listProjects').mockRejectedValue(new Error('locked'));
    expect(await shouldWelcome()).toBe(false);
  });
});
