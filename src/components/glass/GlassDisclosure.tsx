import type { ReactNode } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';

export function GlassDisclosure({
  icon: Icon,
  title,
  children,
  className = '',
}: {
  icon: LucideIcon;
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details
      className={`glass-thin tool-controls tool-disclosure ${className}`}
    >
      <summary>
        <Icon
          size={15}
          aria-hidden="true"
          className="shrink-0 text-[var(--calqo-accent)]"
        />
        <span className="min-w-0 flex-1">{title}</span>
        <ChevronRight size={14} aria-hidden="true" className="tool-chevron" />
      </summary>
      <div className="min-w-0 px-3 pb-3">{children}</div>
    </details>
  );
}
