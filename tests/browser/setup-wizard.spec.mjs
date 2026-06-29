import { test, expect } from '@playwright/test';

/**
 * TollGate config wizard — end-to-end flow.
 *
 * Exercises the full operator onboarding path:
 *   Dashboard banner -> Mints -> Pricing (per-byte / time-based)
 *   -> Profit share -> Upstream WiFi -> Review & Save -> Complete
 *
 * Runs against the mock admin build (VITE_MOCK=true) so it needs no router.
 * The wizard components carry data-testid attributes that this spec targets.
 */

test('setup wizard: full operator onboarding flow', async ({ page }) => {
  await page.goto('#/'); // dashboard
  // Wait for the SPA to boot + dashboard data to render.
  await expect(page.getByTestId('setup-banner')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('start-setup-btn').click();

  // Wizard shell
  await expect(page.getByTestId('wizard-title')).toContainText(/Setup/);

  // ── Step 1: Mints ───────────────────────────────────────────────
  await expect(page.getByTestId('wizard-step-name')).toContainText(/Mints/i);
  // mock config ships one accepted mint
  const initialMintCount = await page.getByTestId('mint-row').count();
  expect(initialMintCount).toBeGreaterThanOrEqual(1);

  // add a second mint
  await page.getByTestId('mint-url-input').fill('https://mint.tollgate.example');
  await page.getByTestId('mint-add-btn').click();
  await expect(page.getByTestId('mint-row')).toHaveCount(initialMintCount + 1);
  // give it a per-step price
  await page.getByTestId('mint-row').last().getByTestId('mint-price-input').fill('2');

  // remove the mint we just added
  await page.getByTestId('mint-row').last().getByTestId('mint-remove-btn').click();
  await expect(page.getByTestId('mint-row')).toHaveCount(initialMintCount);

  await page.getByTestId('wizard-next').click();

  // ── Step 2: Pricing ─────────────────────────────────────────────
  await expect(page.getByTestId('wizard-step-name')).toContainText(/Pricing/i);
  // switch from per-byte (bytes) to time-based (milliseconds)
  await page.getByTestId('pricing-model-time').check();
  await expect(page.getByTestId('pricing-model-time')).toBeChecked();
  await page.getByTestId('step-size-input').fill('1000');
  await page.getByTestId('margin-input').fill('0.15');
  await page.getByTestId('wizard-next').click();

  // ── Step 3: Profit share ────────────────────────────────────────
  await expect(page.getByTestId('wizard-step-name')).toContainText(/Profit/i);
  const initialProfitCount = await page.getByTestId('profit-row').count();
  await page.getByTestId('profit-add-btn').click();
  await expect(page.getByTestId('profit-row')).toHaveCount(initialProfitCount + 1);
  await page.getByTestId('profit-row').last().getByTestId('profit-identity-input').fill('partner');
  await page.getByTestId('profit-row').last().getByTestId('profit-factor-input').fill('0.1');
  await page.getByTestId('wizard-next').click();

  // ── Step 4: Upstream WiFi ───────────────────────────────────────
  await expect(page.getByTestId('wizard-step-name')).toContainText(/WiFi|Upstream/i);
  await page.getByTestId('wifi-scan-btn').click();
  // mock scan returns 3 networks (UpstreamWiFi, NeighborNet, OpenNet)
  await expect(page.getByTestId('scan-result')).toHaveCount(3);
  // connect to the strongest (first) network
  await page.getByTestId('scan-result').first().getByTestId('wifi-connect-btn').click();
  await expect(page.getByTestId('wifi-selected')).toBeVisible();
  await page.getByTestId('wizard-next').click();

  // ── Step 5: Review & save ───────────────────────────────────────
  await expect(page.getByTestId('wizard-step-name')).toContainText(/Review/i);
  // review summary should reflect the time-based pricing choice + upstream SSID
  await expect(page.getByTestId('review-pricing')).toContainText(/time|milliseconds/i);
  await expect(page.getByTestId('review-upstream')).toContainText(/UpstreamWiFi/i);

  await page.getByTestId('wizard-save').click();

  // ── Complete ────────────────────────────────────────────────────
  await expect(page.getByTestId('wizard-complete')).toBeVisible();
  await expect(page.getByTestId('wizard-complete')).toContainText(/set up|complete|done/i);
});

test('setup wizard: Back navigates to the previous step', async ({ page }) => {
  await page.goto('#/setup');
  await expect(page.getByTestId('wizard-step-name')).toContainText(/Mints/i);
  // Back is disabled on the first step
  await expect(page.getByTestId('wizard-back')).toBeDisabled();

  await page.getByTestId('wizard-next').click();
  await expect(page.getByTestId('wizard-step-name')).toContainText(/Pricing/i);

  await page.getByTestId('wizard-back').click();
  await expect(page.getByTestId('wizard-step-name')).toContainText(/Mints/i);
});
