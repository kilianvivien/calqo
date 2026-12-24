import { useState } from 'react';

/** Remembers which inspector groups are open, across layers and launches. */
const KEY = 'calqo-disclosure';

function read(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

export function useDisclosure(
  id: string,
  initial: boolean,
): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => read()[id] ?? initial);
  return [
    open,
    (next) => {
      setOpen(next);
      try {
        localStorage.setItem(KEY, JSON.stringify({ ...read(), [id]: next }));
      } catch {
        /* the choice lasts until the panel closes */
      }
    },
  ];
}
