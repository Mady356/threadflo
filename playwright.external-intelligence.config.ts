import { defineConfig } from "@playwright/test";

/**
 * External Intelligence browser tests against the local synthetic demo
 * (loopback PostgreSQL, no Supabase, no provider credentials).
 *   npm run test:external-intelligence:e2e
 */
const port = Number(process.env.EXTERNAL_INTELLIGENCE_TEST_PORT || 3147);
export default defineConfig({
  testDir: "e2e",
  testMatch: /external-intelligence\.spec\.ts/,
  timeout: 240_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${port}`, viewport: { width: 430, height: 932 }, deviceScaleFactor: 2 },
  webServer: {
    command: "node scripts/external-intelligence-demo.mjs",
    url: `http://localhost:${port}/login`,
    reuseExistingServer: true,
    timeout: 240_000,
    env: { PORT: String(port) },
  },
});
