import { defineConfig } from "@playwright/test";

/**
 * Competitor intelligence studies in the External Intelligence review screen
 * (loopback PostgreSQL, no Supabase, no provider calls).
 *   npx playwright test -c playwright.competitor-intelligence.config.ts --trace off
 */
const port = Number(process.env.EXTERNAL_INTELLIGENCE_TEST_PORT || 3147);
export default defineConfig({
  testDir: "e2e",
  testMatch: /competitor-intelligence\.spec\.ts/,
  timeout: 240_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${port}`, viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 },
  webServer: {
    command: "node scripts/external-intelligence-demo.mjs --competitor-studies",
    url: `http://localhost:${port}/login`,
    reuseExistingServer: true,
    timeout: 240_000,
    env: { PORT: String(port) },
  },
});
