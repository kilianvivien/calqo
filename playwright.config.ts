import { defineConfig, devices } from '@playwright/test';

/** Inspector groups that start closed. Specs reach them without a click. */
const openGroups = {
  more: true,
  strokeOptions: true,
  Stroke: true,
  Shadow: true,
  'Type presets': true,
  Presets: true,
  Frame: true,
  Mask: true,
  'Sticker outline': true,
  'Export notes': true,
  'Text effects': true,
  Effects: true,
  Adjustments: true,
  'Typography style': true,
  'Auto layout': true,
  'Smart cutout': true,
};

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  reporter: 'list',
  // Cutouts, fills and exports pass 5 seconds when parallel specs share the CPU.
  expect: { timeout: 15_000 },
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
    // Returning user: the first-run tour would cover the editor in every spec.
    // `onboarding.spec.ts` clears this to test the tour itself.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: 'http://localhost:5173',
          localStorage: [
            { name: 'calqo-welcome-seen', value: '1' },
            // Specs reach every inspector group without opening it first.
            { name: 'calqo-disclosure', value: JSON.stringify(openGroups) },
          ],
        },
      ],
    },
  },
  projects: [
    ...(process.env.CALQO_WEBKIT
      ? [{ name: 'webkit', use: { ...devices['Desktop Safari'] } }]
      : []),
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    },
  ],
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
  },
});
