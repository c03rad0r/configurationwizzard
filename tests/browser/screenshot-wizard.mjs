// Standalone screenshot harness — uses Playwright's bundled chromium to
// capture key wizard steps for visual verification. Run while the preview
// server is up on :4173. Produces PNGs under /tmp/wiz-shots/.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const BASE = 'http://localhost:4173/net4sats/';
const OUT = '/tmp/wiz-shots';
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);

async function shot(name) {
  await sleep(400);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  console.log('shot', name);
}

// Dashboard banner
await page.goto(`${BASE}#/`);
await page.getByTestId('setup-banner').waitFor();
await shot('1-dashboard-banner');
await page.getByTestId('start-setup-btn').click();

// Step 1 mints
await page.getByTestId('wizard-step-name').waitFor();
await shot('2-step-mints');
await page.getByTestId('mint-url-input').fill('https://mint.tollgate.example');
await page.getByTestId('mint-add-btn').click();
await shot('2b-step-mints-added');
await page.getByTestId('wizard-next').click();

// Step 2 pricing
await page.getByTestId('pricing-model-time').check();
await page.getByTestId('step-size-input').fill('1000');
await shot('3-step-pricing');
await page.getByTestId('wizard-next').click();

// Step 3 profit
await page.getByTestId('profit-add-btn').click();
await page.getByTestId('profit-row').last().getByTestId('profit-identity-input').fill('partner');
await page.getByTestId('profit-row').last().getByTestId('profit-factor-input').fill('0.1');
await shot('4-step-profit');
await page.getByTestId('wizard-next').click();

// Step 4 wifi
await page.getByTestId('wifi-scan-btn').click();
await page.getByTestId('scan-result').first().waitFor();
await page.getByTestId('scan-result').first().getByTestId('wifi-connect-btn').click();
await shot('5-step-wifi');
await page.getByTestId('wizard-next').click();

// Step 5 review
await page.getByTestId('wizard-step-name').waitFor();
await shot('6-step-review');
await page.getByTestId('wizard-save').click();

// Complete
await page.getByTestId('wizard-complete').waitFor();
await shot('7-complete');

await browser.close();
console.log('done ->', OUT);
