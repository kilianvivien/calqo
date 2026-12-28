import { useSyncExternalStore } from 'react';

/** Reduce Motion, from the browser or from macOS (`installAppearance` passes the
 * system setting on as an attribute). Both can change while Calqo runs. */
const QUERY = '(prefers-reduced-motion: reduce)';
const ATTRIBUTE = 'data-reduce-motion';

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.(QUERY)?.matches === true ||
    document.documentElement.hasAttribute(ATTRIBUTE));

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia?.(QUERY);
  query?.addEventListener?.('change', onChange);
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: [ATTRIBUTE] });
  return () => {
    query?.removeEventListener?.('change', onChange);
    observer.disconnect();
  };
}

/** Follows the setting. Anything that plays by itself must stop when it turns
 * on; what the user starts on purpose may still play. */
export const useReducedMotion = (): boolean =>
  useSyncExternalStore(subscribe, prefersReducedMotion, () => false);
