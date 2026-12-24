import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GlassSlider } from '@/components/glass';

const filled = (min: number, max: number, value: number) => {
  render(
    <GlassSlider
      aria-label="Tint"
      min={min}
      max={max}
      value={value}
      onChange={() => {}}
    />,
  );
  const { style } = screen.getByRole('slider', { name: 'Tint' });
  return [style.getPropertyValue('--from'), style.getPropertyValue('--to')];
};

describe('GlassSlider', () => {
  it('fills from the left when the range starts at zero', () => {
    expect(filled(0, 200, 50)).toEqual(['0%', '25%']);
  });

  it('fills from zero towards the value when a setting goes both ways', () => {
    expect(filled(-100, 100, -50)).toEqual(['25%', '50%']);
  });

  it('fills from the left when zero is outside the range', () => {
    expect(filled(10, 110, 60)).toEqual(['0%', '50%']);
  });
});
