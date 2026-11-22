import { createHash } from "node:crypto";
import { AccountingError } from "@/lib/integrations/accounting/errors";
import type { ZohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import { CloudReview, type CloudOperationStore, type CloudPlan } from "./types";
export const money = (n: unknown) => Math.round(Number(n) * 100);
function stable(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, stable(v)]),
        )
      : value;
}
export function planHash(plan: CloudPlan) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        stable({
          path: plan.path,
          body: plan.body,
          query: plan.query,
          expected: plan.expected,
        }),
      ),
    )
    .digest("hex");
}
/** Exact IDs, amounts, price basis and original line taxes. Names are not identity. */
export function verifyRemote(plan: CloudPlan, remote: Record<string, any>) {
  const x = plan.expected;
  if (
    remote.reference_number !== x.reference ||
    remote.date !== x.date ||
    money(remote.total ?? remote.amount) !== money(x.total)
  )
    throw new CloudReview(
      "Zoho reference, date or total differs from the saved transaction",
    );
  if (x.partyKey && remote[x.partyKey] !== x.partyId)
    throw new CloudReview("Zoho party differs from the approved identity");
  if (x.parentKey && remote[x.parentKey] !== x.parentId)
    throw new CloudReview("Zoho refund belongs to another credit note");
  if (
    x.accountId &&
    String(
      remote.account_id ??
        remote.from_account_id ??
        remote.paid_through_account_id ??
        "",
    ) !== x.accountId
  )
    throw new CloudReview("Zoho payment account could not be verified");
  if (x.lines) {
    if (
      remote.is_inclusive_tax === true ||
      !Array.isArray(remote.line_items) ||
      remote.line_items.length !== x.lines.length
    )
      throw new CloudReview(
        "Zoho line count or inclusive tax treatment differs",
      );
    const checkUnit=x.lines.some(l=>l.unit!==undefined),checkHsn=x.lines.some(l=>l.hsn_or_sac!==undefined);
    const signature = (line: Record<string, any>) =>
      JSON.stringify([
        String(line.item_id || ""),
        Number(line.quantity),
        Math.round(Number(line.rate) * 1e6),
        String(line.tax_id || ""),
        String(line.account_id || ""),
        String(line.invoice_id || ""),
        String(line.invoice_item_id || ""),
        ...(checkUnit?[String(line.unit||'').trim().toLowerCase()]:[]),
        ...(checkHsn?[String(line.hsn_or_sac||'')]:[]),
      ]);
    const actual = remote.line_items.map(signature).sort(),
      expected = x.lines.map(signature).sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw new CloudReview(
        "Zoho item, quantity, rate, account or GST mapping differs",
      );
  }
  if (x.allocations) {
    const key = x.allocationKey!;
    if (!Array.isArray(remote[key]))
      throw new CloudReview("Zoho payment allocation is unavailable");
    const actual = remote[key]
      .map(
        (a: Record<string, any>) =>
          `${a.invoice_id || a.bill_id}:${money(a.amount_applied)}`,
      )
      .sort();
    const expected = x.allocations
      .map((a) => `${a.id}:${money(a.amount)}`)
      .sort();
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw new CloudReview("Zoho payment allocation differs");
  }
}
export function zohoRecord(
  body: Record<string, any>,
  plan: CloudPlan,
  id?: string,
): Record<string, any> {
  let candidate = body[plan.objectKey] || body;
  if (Array.isArray(candidate)) {
    const rows = candidate.filter((r) => !id || String(r[plan.idKey]) === id);
    if (rows.length !== 1)
      throw new CloudReview("Zoho returned an ambiguous record", true);
    candidate = rows[0];
  }
  if (
    !candidate ||
    typeof candidate !== "object" ||
    !/^\d+$/.test(String(candidate[plan.idKey] || "")) ||
    (id !== undefined && String(candidate[plan.idKey]) !== id)
  )
    throw new CloudReview("Zoho did not return an exact record ID", true);
  return candidate;
}
async function detail(api: ZohoApi, plan: CloudPlan, id: string) {
  if (!/^\d+$/.test(id)) throw new CloudReview("Invalid Zoho record identity");
  const data = await api.get(`${plan.path}/${id}`),
    remote = zohoRecord(data, plan, id);
  if (!remote || typeof remote !== "object")
    throw new CloudReview("Zoho did not return the saved record");
  verifyRemote(plan, remote);
  return remote as Record<string, any>;
}
/** A durable fence precedes every POST. Ambiguous creates are never resent. */
export async function executeCloudPlan(
  api: ZohoApi,
  store: CloudOperationStore,
  plan: CloudPlan,
): Promise<string> {
  const hash = planHash(plan),
    existing = await store.read(plan.key);
  if (existing && existing.request_hash !== hash)
    throw new CloudReview(
      "The transaction or approved mapping changed after its first attempt",
    );
  if (
    existing?.remote_id &&
    plan.knownRemoteId &&
    existing.remote_id !== plan.knownRemoteId
  )
    throw new CloudReview(
      "The reviewed Zoho link differs from the saved operation identity",
    );
  let id = existing?.remote_id || plan.knownRemoteId || "";
  if (!id) {
    const matches = (
      await api.list(plan.path, plan.listKey, {
        reference_number: plan.expected.reference,
      })
    ).filter((row) => row.reference_number === plan.expected.reference);
    if (matches.length > 1)
      throw new CloudReview(
        "Multiple Zoho records use this exact reference; reconcile them first",
      );
    if (matches.length) {
      id = String(matches[0][plan.idKey] || "");
      await detail(api, plan, id);
      if (!existing && !(await store.begin(plan.key, hash)))
        throw new CloudReview("Another worker is verifying this record", true);
    } else {
      if (existing)
        throw new CloudReview(
          "The earlier write has an unknown outcome. No duplicate was sent. Inspect Zoho before authorising another attempt.",
          true,
        );
      if (!(await store.begin(plan.key, hash)))
        throw new CloudReview(
          "Another worker already started this operation; check its result",
          true,
        );
      try {
        const created = await api.post(plan.path, plan.body, {
          ...plan.query,
          send: "false",
        });
        id = String(zohoRecord(created, plan)[plan.idKey] || "");
        if (!id)
          throw new CloudReview(
            "Zoho did not return a record ID; verify before retrying",
            true,
          );
      } catch (error) {
        throw new CloudReview(
          error instanceof AccountingError && error.code !== "write_uncertain"
            ? error.message
            : "Zoho may have accepted the transaction. Check the existing record before retrying.",
          true,
        );
      }
    }
  }
  let remote = await detail(api, plan, id);
  if (!(await store.read(plan.key)) && !(await store.begin(plan.key, hash)))
    throw new CloudReview(
      "Another worker is verifying the linked invoice",
      true,
    );
  // Save verified identity before activating it, so a lost status response is recoverable.
  await store.complete(plan.key, id, {
    reference: remote.reference_number,
    total: remote.total ?? remote.amount,
    status: remote.status,
  });
  if (plan.openStatus && remote.status === "draft") {
    const key = `${plan.key}:activate`,
      activationHash = createHash("sha256")
        .update(`${plan.path}/${id}/status/${plan.openStatus}`)
        .digest("hex");
    const prior = await store.read(key);
    if (prior && prior.request_hash !== activationHash)
      throw new CloudReview("Zoho activation identity changed");
    if (prior)
      throw new CloudReview(
        "The earlier status change is uncertain. Zoho still shows draft; no second request was sent.",
        true,
      );
    if (!(await store.begin(key, activationHash)))
      throw new CloudReview("The status change is already running", true);
    try {
      await api.post(`${plan.path}/${id}/status/${plan.openStatus}`, {});
    } catch {
      throw new CloudReview(
        "Zoho invoice activation needs verification; the document was not created again.",
        true,
      );
    }
    remote = await detail(api, plan, id);
    if (remote.status === "draft")
      throw new CloudReview("Zoho still shows draft after activation", true);
    await store.complete(key, id, { status: remote.status });
  }
  if (
    plan.openStatus &&
    ![
      "sent",
      "open",
      "overdue",
      "paid",
      "partially_paid",
      "partially_refunded",
      "refunded",
      "closed",
    ].includes(String(remote.status))
  )
    throw new CloudReview("Zoho has not accepted this document for accounting");
  await store.complete(plan.key,id,{reference:remote.reference_number,total:remote.total??remote.amount,status:remote.status,nativeHash:createHash('sha256').update(JSON.stringify(stable(remote))).digest('hex')});
  return id;
}
