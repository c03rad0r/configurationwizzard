import { defineConfig, devices } from '@playwright/test';

/**
 * Variant config for recording a demo video of the wizard flow.
 *
 * Records video on every run and adds a small slowMo so the recording is
 * watchable. Use it to regenerate docs/setup-wizard-flow.webm:
 *
 *   npx playwright test --config playwright.video.config.ts
 *
 * (The video lands under test-results/.../video.webm — copy it out.)
 */
export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },

  use: {
    baseURL: 'http://localhost:4173/net4sats/',
    trace: 'off',
    screenshot: 'off',
    video: 'on',
    actionTimeout: 15_000,
    launchOptions: { slowMo: 120 },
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
