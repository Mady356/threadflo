import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import { startCluster } from "./security-pg17-harness";
import { entity, owner, foreign } from "./order-operations-fixture";

const database = "threadflo_intelligence_redesign_test";
const cluster = await startCluster(database);
if (typeof cluster === "string") throw Error(cluster);
const env = {
  ...process.env,
  THREADFLO_INTELLIGENCE_TEST_DATABASE_URL: `postgresql://postgres@127.0.0.1:${cluster.port}/${database}`,
  THREADFLO_ORDER_OPERATIONS_FIXTURES: "1",
  THREADFLO_INTELLIGENCE_TEST_TOKEN: "intelligence-local-test-only",
  OPENAI_API_KEY: "",
};
const check = expect.configure({ timeout: 45_000 });
try {
  execFileSync(
    process.execPath,
    ["--import", "tsx", "scripts/intelligence-local-db.ts"],
    { env },
  );
  execFileSync(
    process.execPath,
    ["--import", "tsx", "scripts/order-operations-tests.ts", "--seed-only"],
    { env },
  );
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [stock, orders, other] of [
      [false, false, false],
      [true, false, false],
      [false, true, false],
      [true, true, false],
      [false, false, true],
    ]) {
      const listener = createServer();
      listener.listen(0, "127.0.0.1");
      await once(listener, "listening");
      const address = listener.address();
      assert.ok(address && typeof address !== "string");
      await new Promise<void>((resolve) => listener.close(() => resolve()));
      const origin = "http://localhost:" + address.port;
      const app = spawn(
        process.execPath,
        ["scripts/dev-intelligence-test.mjs"],
        {
          detached: true,
          stdio: "inherit",
          env: {
            ...env,
            PORT: String(address.port),
            THREADFLO_AGENT_PILOT_BUSINESS_ID: other
              ? foreign.businessId
              : owner.businessId,
            THREADFLO_PRODUCT_STOCK_PILOT: stock || other ? "1" : "0",
            THREADFLO_ORDER_OPERATIONS_PILOT: orders || other ? "1" : "0",
          },
        },
      );
      try {
        const deadline = Date.now() + 120000;
        while (
          !(await fetch(origin + "/login").then(
            (r) => r.ok,
            () => false,
          ))
        ) {
          assert.ok(
            Date.now() < deadline && app.exitCode === null,
            "Fixture app failed to start",
          );
          await delay(350);
        }
        const page = await browser.newPage({
          viewport: { width: stock ? 1440 : 390, height: 900 },
          extraHTTPHeaders: {
            "x-intelligence-test-token": env.THREADFLO_INTELLIGENCE_TEST_TOKEN,
          },
        });
        const errors: string[] = [],
          requests: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.route("**/*", (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== origin) return route.abort();
          requests.push(url.pathname);
          return route.continue();
        });
        await page.goto(origin + "/login?next=%2Fintelligence");
        await check(
          page.getByRole("button", { name: "Show password", exact: true }),
        ).toBeVisible();
        await page
          .getByLabel("Email", { exact: true })
          .fill("order-staff@example.invalid");
        await page
          .getByLabel("Password", { exact: true })
          .fill("synthetic-local-password");
        await page.getByRole("button", { name: "Log in", exact: true }).click();
        await page.waitForFunction(() =>
          Boolean(localStorage.getItem("satvaseekr-dev-auth-user")),
        );
        await page.evaluate((branch) => {
          const user = JSON.parse(
            localStorage.getItem("satvaseekr-dev-auth-user")!,
          );
          sessionStorage.setItem(
            `threadflo:active-entity:${user.id}:${user.businessId}`,
            branch,
          );
        }, entity);
        for (const [view, name, title, api, enabled] of [
          [
            "product-stock",
            "Product & Stock",
            "Product & Stock",
            "product-stock",
            stock,
          ],
          ["orders", "Orders", "Order Operations", "order-operations", orders],
        ] as const) {
          const path = "/api/intelligence/" + api;
          await page.goto(origin + "/intelligence?view=" + view);
          const nav = page.getByRole("navigation", {
            name: "Intelligence sections",
          });
          await check(nav).toBeVisible();
          await check(
            nav.getByRole("button", { name, exact: true }),
          ).toHaveCount(enabled ? 1 : 0);
          await check(
            nav.getByRole("button", {
              name: enabled ? name : "Ask",
              exact: true,
            }),
          ).toHaveAttribute("aria-current", "page");
          await check(
            page.getByRole("heading", { name: title, exact: true }),
          ).toHaveCount(enabled ? 1 : 0);
          if (!enabled) {
            assert.ok(!requests.includes(path));
            for (const method of ["GET", "POST"]) {
              const r = await page.request.fetch(
                origin + path + "?entity=" + entity,
                { method, ...(method === "POST" ? { data: {} } : {}) },
              );
              assert.equal(r.status(), 404);
              assert.match(r.headers()["cache-control"], /no-store/);
            }
          }
        }
        assert.deepEqual(errors, []);
        await page.close();
        console.log("PASS pilot browser", { stock, orders, other });
      } finally {
        if (app.pid && app.exitCode === null) {
          process.kill(-app.pid, "SIGTERM");
          await once(app, "exit");
        }
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  await cluster.stop();
}
