import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '@/app/shell/useFocusTrap';

const TRANSITION_MS = 220;

interface ModalOverlayProps {
  open: boolean;
  onClose: () => void;
  /** id of the heading element that titles the dialog. */
  labelledBy?: string;
  ariaLabel?: string;
  aboveSheet?: boolean;
  /** Size, padding and layout of the dialog card. */
  className?: string;
  children: ReactNode;
}

/** Shared modal scaffold: a light scrim plus a fade/scale/slide entrance and
 * exit, mirroring GeoCarto's dialog feel. Portals to the body, traps focus, and
 * closes on backdrop click or Escape. The surface, entrance and scrim live here so
 * every dialog matches; each modal only adds its size and layout. */
export function ModalOverlay({
  open,
  onClose,
  labelledBy,
  ariaLabel,
  aboveSheet = false,
  className = '',
  children,
}: ModalOverlayProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      // Commit the closed style before flipping to open so the entrance animates.
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    setVisible(false);
    const timer = window.setTimeout(() => setMounted(false), TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  useFocusTrap(dialogRef, mounted && open, onClose);

  if (!mounted) return null;

  return createPortal(
    <div
      className={[
        'fixed inset-0 grid place-items-center p-6',
        aboveSheet ? 'z-[70]' : 'z-50',
      ].join(' ')}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {/* A sibling, not the parent: an element with a filter or opacity would
          keep the dialog's own blur from reaching the canvas. */}
      <div
        aria-hidden="true"
        className={[
          'pointer-events-none absolute inset-0 bg-[var(--calqo-scrim)]',
          'transition-opacity duration-200 ease-out motion-reduce:transition-none',
          visible ? 'opacity-100' : 'opacity-0',
        ].join(' ')}
      />
      <section
        ref={dialogRef}
        role="dialog"
        // While it fades out, shortcuts already belong to the editor again.
        aria-modal={open || undefined}
        aria-labelledby={labelledBy}
        aria-label={ariaLabel}
        tabIndex={-1}
        className={[
          'modal-card relative outline-none',
          'transition-[opacity,transform] duration-[220ms] ease-out',
          'motion-reduce:transition-none motion-reduce:transform-none',
          visible
            ? 'opacity-100 scale-100 translate-y-0'
            : 'opacity-0 scale-[0.98] translate-y-1',
          className,
        ].join(' ')}
      >
        {children}
      </section>
    </div>,
    document.body,
  );
}
