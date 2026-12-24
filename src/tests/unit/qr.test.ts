import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import {
  qrModules,
  qrProblem,
  qrSvg,
  qrText,
  QUIET_ZONE,
} from '@/editor/qr/qr';
import type { QrContent, QrSpec } from '@/lib/schema';

const spec = (content: QrContent, more: Partial<QrSpec> = {}): QrSpec => ({
  content,
  level: 'M',
  dark: '#000000',
  light: '#FFFFFF',
  ...more,
});

/** Draw the SVG path itself, so the test covers what people see. */
function scan(svg: string): string | undefined {
  const side = Number(/viewBox="0 0 (\d+)/.exec(svg)![1]);
  const path = / d="([^"]+)"/.exec(svg)![1];
  // Even-odd crossing counts per row, from the vertical edges.
  const crossings = Array.from({ length: side }, () => [] as number[]);
  let x = 0;
  let y = 0;
  let startY = 0;
  for (const [, op, a, b] of path.matchAll(/([Mhvz])(-?\d+)?(?: (-?\d+))?/g)) {
    if (op === 'M') {
      [x, y] = [Number(a), Number(b)];
      startY = y;
    }
    if (op === 'h') x += Number(a);
    if (op === 'v' || op === 'z') {
      const to = op === 'v' ? y + Number(a) : startY;
      for (let row = Math.min(y, to); row < Math.max(y, to); row++)
        crossings[row].push(x);
      y = to;
    }
  }
  const scale = 4;
  const size = side * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const cx = Math.floor(px / scale);
      const inside =
        crossings[Math.floor(py / scale)].filter((edge) => edge <= cx).length %
          2 ===
        1;
      if (inside)
        pixels.fill(0, (py * size + px) * 4, (py * size + px) * 4 + 3);
    }
  return jsQR(pixels, size, size, { inversionAttempts: 'dontInvert' })?.data;
}

describe('QR codes', () => {
  it('reads back links, text in any script, and contacts', () => {
    const cases: QrContent[] = [
      { kind: 'link', url: 'example.com/a?b=1&c=é' },
      { kind: 'text', text: 'Prix : 12 € — 日本語 🎉' },
      { kind: 'contact', name: 'Ana; Lee', phone: '+33 1 23', email: 'a@b.c' },
      { kind: 'text', text: 'x'.repeat(900) },
    ];
    for (const content of cases)
      for (const level of ['L', 'H'] as const)
        expect(scan(qrSvg(spec(content, { level }))!)).toBe(qrText(content));
  });

  it('completes a link and escapes a contact', () => {
    expect(qrText({ kind: 'link', url: ' example.com ' })).toBe(
      'https://example.com',
    );
    expect(qrText({ kind: 'link', url: 'mailto:a@b.c' })).toBe('mailto:a@b.c');
    const card = qrText({ kind: 'contact', name: 'A, B', organization: 'C;D' });
    expect(card).toContain('FN:A\\, B');
    expect(card).toContain('ORG:C\\;D');
  });

  it('keeps the quiet zone inside the artwork', () => {
    const value = spec({ kind: 'link', url: 'example.com' });
    const side = qrModules(value)!.length + 2 * QUIET_ZONE;
    const svg = qrSvg(value)!;
    expect(svg).toContain(`viewBox="0 0 ${side} ${side}"`);
    const starts = [...svg.matchAll(/M(\d+) (\d+)/g)].flatMap(([, x, y]) => [
      Number(x),
      Number(y),
    ]);
    expect(Math.min(...starts)).toBe(QUIET_ZONE);
    expect(Math.max(...starts)).toBeLessThanOrEqual(side - QUIET_ZONE);
  });

  it('says why a code would not scan', () => {
    const link = { kind: 'link', url: 'example.com' } as const;
    expect(qrProblem(spec(link))).toBeNull();
    expect(qrProblem(spec({ kind: 'link', url: ' ' }))).toBe('empty');
    expect(
      qrProblem(spec({ kind: 'text', text: 'é'.repeat(1500) }, { level: 'H' })),
    ).toBe('tooLong');
    expect(qrProblem(spec(link, { dark: '#FFFFFF', light: '#000000' }))).toBe(
      'inverted',
    );
    expect(qrProblem(spec(link, { dark: '#999999' }))).toBe('contrast');
    expect(qrSvg(spec(link, { dark: '"><script>' }))).not.toContain('<script');
  });
});
