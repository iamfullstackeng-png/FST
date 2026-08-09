import { defineConfig } from '@playwright/test'

/**
 * Playwright drives the real screens in a real browser.
 *
 * It exists because a claim verified through psql is a claim about the
 * DATABASE, not about the app. Acceptance 3 was proven that way and the screen
 * could not reach any of it — this is what closes that gap.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:5173',
    // A wall tablet, roughly. Tall enough to clear the operator viewport guard.
    viewport: { width: 900, height: 1100 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm dev --port 5173',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: true,
    timeout: 120_000,
  },
})
