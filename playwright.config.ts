import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config for the configurationwizzard admin SPA.
 *
 * Builds the mock admin app (VITE_MOCK=true) and serves it with `vite preview`,
 * then runs the e2e specs in tests/browser. The mock layer (src/lib/ubus.mock.ts)
 * answers every ubus call the wizard makes, so the full flow is exercisable
 * without a real OpenWrt router.
 *
 * Record a video of the flow with:
 *   npx playwright test --project=chromium --video=on
 */
export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },

  use: {
    // admin build base path is /net4sats/ (see vite.config.ts)
    baseURL: 'http://localhost:4173/net4sats/',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  webServer: {
    command: 'npm run build:demo && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173/net4sats/',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
