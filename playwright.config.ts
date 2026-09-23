import { defineConfig, devices } from "@playwright/test";

/**
 * Browser e2e config.
 *
 * Staging browser-validation needs the Next server built with `.env.local.staging`.
 * Prefer skipping Playwright's webServer and pointing at an already-running app:
 *
 *   PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 \
 *     npx playwright test e2e/browser-validation.spec.ts --project=chromium
 *
 * If webServer is enabled, it runs `npm run dev` which may not load staging env —
 * set env vars in the shell before starting, or use SKIP.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || process.env.STAGING_BASE_URL || "http://127.0.0.1:3000",
    trace: "on-first-retry",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["iPhone 13"] } },
  ],
  webServer: process.env.PLAYWRIGHT_SKIP_WEBSERVER
    ? undefined
    : {
        command: "npm run dev",
        url: "http://127.0.0.1:3000",
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        env: {
          ...process.env,
          // Prefer staging operational mode when present in the parent env / .env.local.staging
          NEXT_PUBLIC_OPERATIONAL_BACKEND:
            process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND || "supabase",
        },
      },
});
