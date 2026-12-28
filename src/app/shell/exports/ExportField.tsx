import type { ReactNode } from 'react';

/** One labelled row of the export settings. */
export function ExportField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[110px_1fr] items-center gap-3">
      <span className="text-[12px] font-medium text-[var(--calqo-text-2)]">
        {label}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
