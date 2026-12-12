import { storage } from '@/lib/adapters';

/** A UI preference like the theme, so it lives beside it in localStorage. */
export const WELCOME_KEY = 'calqo-welcome-seen';

export function markWelcomeSeen(): void {
  try {
    localStorage.setItem(WELCOME_KEY, '1');
  } catch {
    /* storage is locked down: the tour may open again next time */
  }
}

/** Only someone with no saved work is new. People updating from an earlier
 * version keep their flow and can open the tour from Help or Settings. */
export async function shouldWelcome(): Promise<boolean> {
  try {
    if (localStorage.getItem(WELCOME_KEY)) return false;
    if ((await storage.listProjects()).length === 0) return true;
    markWelcomeSeen();
  } catch {
    /* unreadable storage has its own recovery UI; stay out of the way */
  }
  return false;
}
