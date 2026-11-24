import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { salesDatabase } from "./sales-database";
import type { OrderProductionImpact } from "@/lib/threadflo/sales-order";
import type { Job } from "@/lib/production/workspace";

/** Read only the exact linked Production documents. Do not return worker
 * agreements, costs, input inventory, private notes or another actor's draft. */
export async function describeOrderImpacts(
  actor: OperationalActor,
  entity: string,
  impacts: OrderProductionImpact[],
  db = salesDatabase(),
) {
  type Issued = {
    id: string;
    reference: string;
    status: string;
    versions: Map<string, number>;
  };
  const linked = new Map<string, { reference: string; issues: Issued[] }>();
  async function loadIssues(planId: string) {
    const issues: Issued[] = [];
    // Filter before paging; retain only the tiny public projection, not private
    // worker agreements or the whole store's operational snapshot.
    for (let offset = 0; ; offset += 100) {
      const page = await db
        .from("production_jobs")
        .select("id,workspace")
        .eq("business_group_id", actor.businessGroupId)
        .eq("company_entity_id", entity)
        .contains("workspace", { orderGroups: [{ orderId: planId }] })
        .order("id")
        .range(offset, offset + 99);
      if (page.error)
        throw new AuthError(
          "Could not verify issued instructions. Nothing saved.",
          503,
        );
      for (const row of page.data || []) {
        const job = row.workspace as Job | null;
        if (!job || !["active", "completed"].includes(job.status)) continue;
        const group = job.orderGroups?.find((g) => g.orderId === planId);
        if (!group) continue;
        const used = new Set(
          job.inputs
            .filter((i) => i.orderGroupId === group.id)
            .map((i) => i.orderItemId),
        );
        const versions = new Map(
          group.snapshot.items
            .filter((i) => used.has(i.id))
            .map((i) => [i.id, i.instructions.version]),
        );
        issues.push({
          id: row.id,
          reference: job.reference,
          status: job.status,
          versions,
        });
      }
      if (!page.data || page.data.length < 100) break;
    }
    return issues;
  }
  async function load(planId: string) {
    const [plan, issues] = await Promise.all([
      db
        .from("production_orders")
        .select("id,document")
        .eq("business_id", actor.businessId)
        .eq("business_group_id", actor.businessGroupId)
        .eq("company_entity_id", entity)
        .eq("id", planId)
        .maybeSingle(),
      loadIssues(planId),
    ]);
    if (plan.error || !plan.data)
      throw new AuthError(
        "Could not verify the original Production plan. Nothing saved.",
        503,
      );
    linked.set(planId, {
      reference: String(plan.data.document?.reference || ""),
      issues,
    });
  }
  // Deduplicate multiple affected allocations in one PRD. Bound fan-out rather
  // than starting hundreds of queries or serializing every independent read.
  const ids = [...new Set(impacts.map((i) => i.productionOrderId))];
  for (let offset = 0; offset < ids.length; offset += 4)
    await Promise.all(ids.slice(offset, offset + 4).map(load));
  return impacts.map((impact) => {
    const plan = linked.get(impact.productionOrderId)!;
    return {
      ...impact,
      productionReference: plan.reference,
      issues: plan.issues.flatMap((j) => {
        const version = j.versions.get(impact.productionItemId || "");
        return version === undefined
          ? []
          : [{ id: j.id, reference: j.reference, status: j.status, version }];
      }),
    };
  });
}
