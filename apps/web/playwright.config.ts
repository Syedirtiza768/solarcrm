import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against a running stack (API on :4000 with worker, mock Solcertain on :4100,
 * web on :3000) seeded with `pnpm db:seed`. See docs/08-operations.md.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  // PW_CHANNEL=msedge|chrome runs against an installed browser instead of a downloaded one.
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, channel: process.env.PW_CHANNEL || undefined } }],
});
