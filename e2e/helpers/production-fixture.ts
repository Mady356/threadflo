import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { Job, Stock } from "../../lib/production/workspace";

export const entity = "00000000-0000-4000-8000-000000000004";
export const productionHome = `/production?entity=${entity}`;

export async function useProductionFixture(
  context: BrowserContext, baseURL: string | undefined,
) {
  const token = process.env.THREADFLO_PRODUCTION_TEST_TOKEN;
  test.skip(!token, "Requires an explicitly configured isolated Production server");
  expect(new URL(baseURL!).hostname).toBe("127.0.0.1");
  await context.setExtraHTTPHeaders({ "x-production-test-token": token! });
  await context.addCookies([{ name: "satvaseekr_dev_auth", value: "1", url: baseURL! }]);
  await context.addInitScript(() => {
    localStorage.setItem("satvaseekr-dev-auth-user", JSON.stringify({
      id: "00000000-0000-4000-8000-000000000001", email: "production-fixture@example.invalid",
      name: "Fixture owner", businessId: "00000000-0000-4000-8000-000000000002",
      businessName: "Isolated Production fixture", role: "owner", source: "development",
    }));
  });
}

type Worker = { id: string; name: string; metadata?: { workTypes?: string[] } };
type ProductionPage = {
  workers: Worker[]; directoryWorkers?: Worker[]; jobs: Job[];
  entities: { id: string; name: string }[]; locations: { id: string }[];
};
export async function productionPage(page: Page, search: Record<string, string> = {}) {
  const response = await page.request.get("/api/production/home", { params: { entity, ...search } });
  await expect(response).toBeOK();
  return await response.json() as ProductionPage;
}

export async function workerByName(page: Page, name: string) {
  const data = await productionPage(page, { view: "workers", q: name });
  const worker = data.directoryWorkers?.find(row => row.name === name);
  expect(worker, `Fixture worker ${name}`).toBeDefined();
  return worker!;
}

export async function openWorkerProfile(page: Page, worker: Worker) {
  await page.goto(`${productionHome}&worker=${worker.id}`);
  await expect(page.getByRole("heading", { name: worker.name, exact: true })).toBeVisible();
}

export async function jobDetail(page: Page, id: string) {
  const response = await page.request.get(`/api/production/jobs/${id}`, { params: { entity } });
  await expect(response).toBeOK();
  return await response.json() as { job: Job; stocks: Stock[]; receipts: { id: string }[] };
}
