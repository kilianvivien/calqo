import type { ChartFormat } from '@/lib/schema';

/** Numbers as the content language writes them. */

const formatters = new Map<string, Intl.NumberFormat>();

function formatter(locale: string, options: Intl.NumberFormatOptions) {
  const key = locale + JSON.stringify(options);
  let known = formatters.get(key);
  if (!known) {
    try {
      known = new Intl.NumberFormat(locale, options);
    } catch {
      // A made-up language code.
      known = new Intl.NumberFormat('en', options);
    }
    formatters.set(key, known);
  }
  return known;
}

/** Decimals that a value is written with, up to two. */
export function decimalsOf(value: number): number {
  for (let digits = 0; digits < 2; digits++)
    if (Math.abs(value - Number(value.toFixed(digits))) < 1e-9) return digits;
  return 2;
}

function clock(seconds: number): string {
  const left = Math.max(0, Math.ceil(seconds - 1e-6));
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(left / 3600);
  const minutes = two(Math.floor(left / 60) % 60);
  return `${hours ? `${two(hours)}:` : ''}${minutes}:${two(left % 60)}`;
}

/** `decimals` is used when the format leaves it open, so that a number that
 * counts up keeps the same number of digits. */
export function formatValue(
  value: number,
  format: ChartFormat,
  locale: string,
  decimals = decimalsOf(value),
): string {
  const { style, currency, compact, prefix = '', suffix = '' } = format;
  // Nobody writes 12.5 for an amount of money.
  const usual = style === 'currency' && decimals === 1 ? 2 : decimals;
  const digits = format.decimals ?? (compact ? undefined : usual);
  const text =
    style === 'time'
      ? clock(value)
      : formatter(locale, {
          ...(style === 'percent' ? { style: 'percent' } : {}),
          ...(style === 'currency'
            ? { style: 'currency', currency: currency ?? 'EUR' }
            : {}),
          ...(compact ? { notation: 'compact' } : {}),
          ...(digits === undefined
            ? {}
            : { minimumFractionDigits: digits, maximumFractionDigits: digits }),
        }).format(style === 'percent' ? value / 100 : value);
  return prefix + text + suffix;
}
