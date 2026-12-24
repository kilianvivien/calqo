/** Matching for the command palette, in both languages at once. */

export interface PaletteItem {
  id: string;
  group: 'commands' | 'layers' | 'artboards' | 'templates' | 'settings';
  label: string;
  /** Other text it can be found by, such as its name in the other language. */
  also?: string;
  detail?: string;
  /** Reason it cannot run now. Absent when it can. */
  blocked?: string;
  run: () => void;
}

export const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/œ/gi, 'oe')
    .toLowerCase();

/** Lower is better; null when it does not match. Every typed word must appear. */
export function rank(query: string, label: string, also = ''): number | null {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const name = plain(label);
  const rest = plain(also);
  let score = 0;
  for (const word of words) {
    const at = name.indexOf(word);
    if (at === 0) continue;
    if (at > 0) score += /[\p{L}\p{N}]/u.test(name[at - 1]) ? 3 : 1;
    else if (rest.includes(word))
      score += ` ${rest}`.includes(` ${word}`) ? 4 : 6;
    else return null;
  }
  // The exact name wins over a longer one that starts the same way.
  return score + Math.min(name.length, 99) / 100;
}

/** Best matches first. Without a query, the items in their own order. */
export function search(
  items: PaletteItem[],
  query: string,
  limit = 60,
): PaletteItem[] {
  if (!query.trim()) return items.slice(0, limit);
  return items
    .flatMap((item, order) => {
      const score = rank(query, item.label, item.also);
      return score === null
        ? []
        : [{ item, order, score: score + (item.blocked ? 0.5 : 0) }];
    })
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .slice(0, limit)
    .map(({ item }) => item);
}

/** `CmdOrCtrl+Alt+V` as people read it on this system. */
export function shortcutLabel(accelerator: string, mac: boolean): string {
  const names: Record<string, [string, string]> = {
    CmdOrCtrl: ['⌘', 'Ctrl'],
    Alt: ['⌥', 'Alt'],
    Shift: ['⇧', 'Shift'],
    Plus: ['+', '+'],
    '-': ['−', '−'],
  };
  const parts = accelerator
    .split('+')
    .map((key) => names[key]?.[mac ? 0 : 1] ?? key);
  return parts.join(mac ? '' : '+');
}
