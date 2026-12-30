import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { App } from '@/app/App';
import { APP_REPOSITORY_URL, APP_VERSION } from '@/lib/appInfo';

describe('App shell', () => {
  it('renders the Calqo title chip', () => {
    render(<App />);
    // The app name appears in the centered title chip.
    expect(screen.getAllByText('Calqo').length).toBeGreaterThan(0);
  });

  it('shows the version in the settings and opens the GitHub repository', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));

    // Settings is a lazy chunk and may still be compiling on a cold CI worker.
    expect(
      await screen.findByText(APP_VERSION, { exact: false }, { timeout: 5000 }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'GitHub' }));
    expect(open).toHaveBeenCalledWith(
      APP_REPOSITORY_URL,
      '_blank',
      'noopener,noreferrer',
    );

    open.mockRestore();
  });
});
