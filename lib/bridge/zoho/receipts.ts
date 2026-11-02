import { createHash } from "node:crypto";
import type { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { ZohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import type { AccountingConnection } from "@/lib/integrations/accounting/types";
import { CloudReview } from "./types";
import { money } from "./transport";
type DB = ReturnType<typeof createSupabaseAdminClient>;
/** Only pure source fields enter the fingerprint; list ordering/display names do not. */
export function receiptProof(payment: Record<string, any>) {
  if (
    !/^\d+$/.test(String(payment.payment_id)) ||
    !/^\d+$/.test(String(payment.customer_id)) ||
    !/^\d+$/.test(String(payment.account_id)) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(String(payment.date))
  )
    throw new CloudReview(
      "Zoho payment identity, date or account is incomplete",
    );
  if (
    !Array.isArray(payment.invoices) ||
    payment.invoices.length !== 1 ||
    !Number.isFinite(Number(payment.amount)) ||
    Number(payment.amount) <= 0 ||
    money(payment.amount) !== money(payment.invoices[0].amount_applied) ||
    Number(payment.tax_amount_withheld || 0) ||
    Number(payment.bank_charges || 0) ||
    Number(payment.amount_refunded || 0)
  )
    throw new CloudReview(
      "Multi-invoice, unallocated, withheld, charged or refunded payments require reconciliation in Zoho",
    );
  const proof = {
    payment_id: String(payment.payment_id),
    customer_id: String(payment.customer_id),
    account_id: String(payment.account_id),
    date: String(payment.date),
    amount: money(payment.amount) / 100,
    invoice_id: String(payment.invoices[0].invoice_id),
    reference_number: String(payment.reference_number || ""),
    currency_code: String(payment.currency_code || ""),
    exchange_rate: Number(payment.exchange_rate ?? 1),
  };
  if (
    !/^\d+$/.test(proof.invoice_id) ||
    proof.exchange_rate !== 1 ||
    proof.currency_code !== "INR"
  )
    throw new CloudReview(
      "Foreign-currency payments need explicit reconciliation",
    );
  return {
    proof,
    hash: createHash("sha256").update(JSON.stringify(proof)).digest("hex"),
  };
}
export async function captureZohoReceipt(
  db: DB,
  c: AccountingConnection,
  api: ZohoApi,
  paymentId: string,
) {
  if (!/^\d+$/.test(paymentId))
    throw new CloudReview("Choose an exact Zoho payment");
  const payment = (await api.get(`/customerpayments/${paymentId}`)).payment;
  if (!payment) throw new CloudReview("The Zoho payment is unavailable");
  const { proof, hash } = receiptProof(payment);
  const prior = await db
    .from("bridge_cloud_receipt_evidence")
    .select("*")
    .eq("business_id", c.business_id)
    .eq("connection_id", c.id)
    .eq("payment_id", paymentId)
    .maybeSingle();
  if (prior.error) throw new CloudReview("Receipt evidence unavailable");
  if (prior.data) {
    if (
      prior.data.source_hash !== hash ||
      prior.data.organization_id !== c.provider_organization_id
    ) {
      await db
        .from("bridge_cloud_receipt_evidence")
        .update({
          status: "conflict",
          error: "Zoho payment changed after capture",
        })
        .eq("id", prior.data.id)
        .eq("business_id", c.business_id);
      throw new CloudReview(
        "The Zoho payment changed. Review the existing receipt; it was not applied again.",
      );
    }
    return prior.data;
  }
  let echo = false;
  const localId = /^THREADFLO-RC-([0-9a-f-]{36})$/i.exec(
    proof.reference_number,
  )?.[1];
  if (localId) {
    const r = await db
      .from("bridge_cloud_outbox")
      .select("snapshot,remote_id")
      .eq("business_id", c.business_id)
      .eq("connection_id", c.id)
      .eq("organization_id", c.provider_organization_id!)
      .eq("kind", "receipt")
      .eq("record_id", localId)
      .eq("status", "completed")
      .maybeSingle();
    if (r.error) throw new CloudReview("Outbound receipt evidence unavailable");
    if (
      !r.data ||
      r.data.remote_id !== paymentId ||
      money(r.data.snapshot?.record?.amount) !== money(proof.amount)
    )
      throw new CloudReview(
        "The returning Threadflo receipt needs reconciliation",
      );
    echo = true;
  }
  const result = await db
    .from("bridge_cloud_receipt_evidence")
    .upsert(
      {
        business_id: c.business_id,
        connection_id: c.id,
        organization_id: c.provider_organization_id!,
        payment_id: paymentId,
        invoice_id: proof.invoice_id,
        customer_id: proof.customer_id,
        account_id: proof.account_id,
        amount: proof.amount,
        payment_date: proof.date,
        source_hash: hash,
        evidence: proof,
        status: echo ? "echo" : "pending",
      },
      { onConflict: "connection_id,payment_id", ignoreDuplicates: true },
    )
    .select("*")
    .maybeSingle();
  if (result.error)
    throw new CloudReview("Could not retain the Zoho receipt evidence");
  return result.data;
}
