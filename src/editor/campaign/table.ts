/** Reading a table from a file or the clipboard (1.3). Cells are text. A
 * formula is kept as the characters it is written with and never worked out. */

export const MAX_TABLE_BYTES = 5_000_000;

const DELIMITERS = ['\t', ',', ';', '|'];

/** Text of a table file, whichever program saved it. */
export function decodeTable(bytes: Uint8Array): string {
  const starts = (...head: number[]) => head.every((b, i) => bytes[i] === b);
  if (starts(0xff, 0xfe)) return new TextDecoder('utf-16le').decode(bytes);
  if (starts(0xfe, 0xff)) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Older spreadsheet exports on Windows.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function split(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let started = false;
  const endCell = () => {
    row.push(cell);
    cell = '';
    started = false;
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && !started) quoted = started = true;
    else if (char === delimiter) endCell();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      cell += char;
      started = true;
    }
  }
  if (cell || row.length || started) endRow();
  return rows;
}

/** The separator that gives the most even table. A tab wins a tie, since
 * spreadsheets copy with tabs and text holds commas. */
function findDelimiter(text: string): string {
  const head = text.slice(0, 20_000);
  let best = { delimiter: ',', score: 0 };
  for (const delimiter of DELIMITERS) {
    const rows = split(head, delimiter)
      .filter((row) => row.some((cell) => cell.trim()))
      .slice(0, 20);
    const width = rows[0]?.length ?? 0;
    if (width < 2) continue;
    const even = rows.filter((row) => row.length === width).length;
    const score = (even / rows.length) * 100 + Math.min(width, 20) / 100;
    if (score > best.score) best = { delimiter, score };
  }
  return best.delimiter;
}

/** Rows of equal length, without empty rows and columns around them. */
export function parseTable(source: string): string[][] {
  let text = source.replace(/^\uFEFF/, '').replace(/\0/g, '');
  let delimiter = /^sep=(.)\r?\n/i.exec(text)?.[1];
  if (delimiter) text = text.slice(text.indexOf('\n') + 1);
  delimiter ??= findDelimiter(text);
  const rows = split(text, delimiter)
    .map((row) => row.map((cell) => cell.trim()))
    .filter((row) => row.some(Boolean));
  const width = Math.max(0, ...rows.map((row) => row.length));
  const used = Array.from({ length: width }, (_, i) => i).filter((i) =>
    rows.some((row) => row[i]),
  );
  return rows.map((row) => used.map((i) => row[i] ?? ''));
}

const looksLikeValue = (cell: string) =>
  /^[\d\s.,%€$£+-]+$/.test(cell) ||
  /^https?:/i.test(cell) ||
  /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(cell);

/** Whether the first row names the columns. */
export function hasHeader(rows: string[][]): boolean {
  const [first] = rows;
  return (
    rows.length > 1 &&
    first.every((cell) => cell && !looksLikeValue(cell)) &&
    new Set(first.map((cell) => cell.toLowerCase())).size === first.length
  );
}

/** One row for a CSV file. A cell that a spreadsheet would run as a formula
 * gets an apostrophe, which spreadsheets show as plain text. */
export const csvRow = (cells: string[]): string =>
  cells
    .map((cell) => (/^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell))
    .map((cell) =>
      /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell,
    )
    .join(',');
