let ready: Promise<void> | undefined;

/** Resolves when the web fonts' stylesheet has loaded or failed. Before that,
 * `document.fonts` does not know those fonts and reports them as loaded. */
export function webFontsReady(): Promise<void> {
  ready ??= new Promise((resolve) => {
    const link =
      typeof document === 'undefined'
        ? null
        : document.getElementById('web-fonts');
    // Set by public/boot.js.
    if (!link || link.hasAttribute('data-settled')) resolve();
    else link.addEventListener('settled', () => resolve(), { once: true });
  });
  return ready;
}
