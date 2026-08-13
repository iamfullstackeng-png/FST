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
    /**
     * Which browser binary to drive.
     *
     * Unset by default, so CI uses Playwright's own pinned build — the one
     * `npx playwright install` fetches, and the only one whose version is
     * guaranteed to match this package.
     *
     * `E2E_BROWSER_CHANNEL=chrome` points it at an installed system Chrome
     * instead. That is for a developer machine where the pinned download has
     * not completed: without it the suite cannot run at all there, and a suite
     * that cannot run is one nobody runs. It is an override rather than the
     * default because the system Chrome is whatever version that machine
     * happens to have, which is not what CI should be asserting against.
     */
    ...(process.env.E2E_BROWSER_CHANNEL !== undefined && {
      channel: process.env.E2E_BROWSER_CHANNEL,
    }),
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
