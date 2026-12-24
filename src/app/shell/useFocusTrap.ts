import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'summary',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  onEscape: () => void,
): void {
  const onEscapeRef = useRef(onEscape);

  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  useEffect(() => {
    if (!active) return undefined;
    const root = ref.current;
    if (!root) return undefined;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const focusables = () =>
      Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) =>
          !el.matches(':disabled') &&
          el.tabIndex !== -1 &&
          !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
          !el.closest('details:not([open]) > :not(summary)') &&
          (!root.getClientRects().length || el.getClientRects().length > 0),
      );

    if (!root.contains(document.activeElement)) {
      (
        root.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ??
        // A dialog takes focus itself, so its title is read first and no button
        // looks chosen. Tab then reaches the first control.
        (root.hasAttribute('tabindex') ? root : (focusables()[0] ?? root))
      ).focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      // A child dialog can be portalled outside its parent sheet.
      const dialog = document.activeElement?.closest('[aria-modal="true"]');
      if (dialog && dialog !== root && !dialog.contains(root)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onEscapeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        root.focus();
        return;
      }
      // Safari may skip buttons during native Tab navigation. Move explicitly
      // inside modal dialogs so keyboard users can reach every control.
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next = index + (event.shiftKey ? -1 : 1);
      if (
        root.getAttribute('aria-modal') === 'true' ||
        next < 0 ||
        next >= items.length
      ) {
        event.preventDefault();
        items[next < 0 ? items.length - 1 : next % items.length].focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previous?.focus();
    };
  }, [active, ref]);
}
