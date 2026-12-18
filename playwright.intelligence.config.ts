import { defineConfig, devices } from "@playwright/test";

/**
 * Intelligence browser tests against the isolated local fixture server.
 * Seed first: scripts/intelligence-connected-tests.ts, then scripts/intelligence-v4-browser-seed.ts.
 *   PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers npx playwright test -c playwright.intelligence.config.ts
 */
const port = Number(process.env.INTELLIGENCE_TEST_PORT || 3146);
export default defineConfig({
  testDir: "e2e",
  testMatch: process.env.INTELLIGENCE_E2E_PRODUCT_STOCK ? /intelligence-product-stock\.spec\.ts/ : process.env.INTELLIGENCE_E2E_EXPLORE ? /intelligence-explore\.spec\.ts/ : process.env.INTELLIGENCE_E2E_ALL ? /intelligence-(v4|connected|explore)\.spec\.ts/ : /intelligence-(v4|explore)\.spec\.ts/,
  timeout: 240_000,
  fullyParallel: false,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "node scripts/dev-intelligence-test.mjs",
    url: `http://localhost:${port}/login`,
    reuseExistingServer: true,
    timeout: 240_000,
    env: { PORT: String(port) },
  },
});
