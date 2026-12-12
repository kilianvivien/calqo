import { isPhoneLayout } from '@/lib/hooks/useResponsiveMode';

/** Peak working-set guards, independent of the import limits. A cache can
 * retain multiple RGBA surfaces. PDF keeps decoded images until save(). */
export class ExportBudgetError extends Error {}

export function exportBudget(phone = isPhoneLayout()) {
  const maxPixels = phone ? 8_500_000 : 32_000_000;
  let cachePixels = phone ? 10_000_000 : 48_000_000;
  let pdfPixels = phone ? 24_000_000 : 96_000_000;
  let archiveBytes = (phone ? 48 : 192) * 1024 ** 2;
  function check(remaining: number) {
    if (!Number.isFinite(remaining) || remaining < 0)
      throw new ExportBudgetError('Export exceeds the memory budget.');
  }
  return {
    surface(pixels: number) {
      check(maxPixels - pixels);
    },
    cache(pixels: number) {
      check((cachePixels -= pixels));
    },
    pdf(pixels: number) {
      check((pdfPixels -= pixels));
    },
    archive(bytes: number) {
      check((archiveBytes -= bytes));
    },
  };
}
