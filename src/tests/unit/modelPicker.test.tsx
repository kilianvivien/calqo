import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { ModelPicker } from '@/app/shell/ModelPicker';

describe('ModelPicker', () => {
  it('suggests current Gemini models before the live list loads', () => {
    const { container } = render(
      <ModelPicker providerId="gemini" value="" onChange={() => {}} />,
    );
    const options = [...container.querySelectorAll('datalist option')].map(
      (option) => option.getAttribute('value'),
    );
    expect(options).toEqual([
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-3.8-flash',
    ]);
  });
});
