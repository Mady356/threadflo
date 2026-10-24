import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getBridgeStore } from "./store";
import type { BridgeContext, ErpConnectionRow } from "./types";
import type { TallyReceipt } from "./erp/tally-receipts";
import { BridgeError } from "./service";
import { connectionScope } from "./connection-scope";

export type ReceiptEvidence = {
  id: string; business_id: string; connection_id: string; company: string;
  source_id: string; source_version: string; evidence: TallyReceipt;
  evidence_hash: string; status: "pending" | "applied" | "conflict" | "excluded";
  auto_review_reason?: string | null;
  visit_id: string | null; event_id?: string | null;
};

export async function stageReceipts(connection: ErpConnectionRow, receipts: TallyReceipt[]) {
  const s = getBridgeStore();
  const company = String(connection.config.company ?? "");
  if (!company) throw new BridgeError("Choose a Tally company before reading receipts.", 409);
  for (const receipt of receipts) {
    const identity = { business_id: connection.business_id, connection_id: connection.id, company, source_id: receipt.sourceId, source_version: receipt.sourceVersion };
    const hash = createHash("sha256").update(JSON.stringify(receipt)).digest("hex");
    const prior = (await s.select<ReceiptEvidence>("bridge_receipt_evidence", identity))[0];
    if (prior) {
      if (prior.evidence_hash !== hash) {
        const {paymentLedger: oldLedger,...oldFacts}=prior.evidence;
        const {paymentLedger: newLedger,...newFacts}=receipt;
        // Older parsers counted Tally's duplicate ledger-list aliases twice and
        // omitted a unique payment ledger. Complete only unreviewed evidence;
        // never change an amount, identity, applied event or reviewed result.
        if (prior.status === "pending" && prior.visit_id == null && prior.event_id == null &&
            !oldLedger && newLedger && isDeepStrictEqual(oldFacts,newFacts)) {
          const repaired=await s.update<ReceiptEvidence>("bridge_receipt_evidence",{business_id:connection.business_id,id:prior.id,status:"pending",visit_id:null,event_id:null,evidence_hash:prior.evidence_hash},
            {evidence:receipt,evidence_hash:hash,auto_review_reason:null,auto_checked_at:"1970-01-01T00:00:00.000Z"});
          if(repaired.length)continue;
          const [current]=await s.select<ReceiptEvidence>("bridge_receipt_evidence",identity);
          if(current?.evidence_hash===hash)continue;
        }
        throw new BridgeError("Tally returned different data for the same receipt version. Review the source.", 409);
      }
      continue;
    }
    try {
      await s.insert("bridge_receipt_evidence", { ...identity, connection_scope: connectionScope(connection), voucher_id: receipt.voucherId, evidence: receipt, evidence_hash: hash, status: "pending",visit_id:null,event_id:null });
    } catch (e) {
      // Concurrent reports may stage the same immutable evidence. Never upsert
      // over a human review or a previously applied allocation.
      const concurrent = (await s.select<ReceiptEvidence>("bridge_receipt_evidence", identity))[0];
      if (!concurrent || concurrent.evidence_hash !== hash) throw e;
    }
  }
  for(const receipt of receipts.filter(r=>r.cancelled)) {
    await s.update("bridge_receipt_evidence",{business_id:connection.business_id,connection_id:connection.id,connection_scope:connectionScope(connection),voucher_id:receipt.voucherId,status:["pending","applied"]},{status:"conflict",auto_review_reason:"Tally receipt was cancelled. Review the posted money; it was not automatically reversed."});
  }
}

export async function listReceiptEvidence(ctx: BridgeContext, connectionId: string) {
  return getBridgeStore().select<ReceiptEvidence>("bridge_receipt_evidence", { business_id: ctx.businessId, connection_id: connectionId }, { order: [{ column: "created_at", ascending: false }], limit: 100 });
}

export async function applyReviewedReceipt(ctx: BridgeContext, evidenceId: string, body: Record<string, unknown>) {
  if (!ctx.canManage) throw new BridgeError("An owner or admin must verify the sale allocation.", 403);
  if (body.confirmIdentity !== true || !["Cash", "UPI", "Card", "Bank transfer"].includes(String(body.mode)) || !Number.isInteger(body.revision) || typeof body.visitId !== "string") throw new BridgeError("Verify the exact sale, its current revision, party, branch and payment mode.");
  if (getBridgeStore().kind !== "supabase") throw new BridgeError("Receipt application requires the canonical Sales database. Demo mode cannot post money.", 409);
  const { data, error } = await createSupabaseAdminClient().rpc("bridge_apply_receipt", { p_business: ctx.businessId, p_evidence: evidenceId, p_visit: body.visitId, p_revision: body.revision, p_actor: ctx.userId, p_mode: body.mode });
  if (error) throw new BridgeError("Receipt was not applied. Check the linked sale, balance, revision and migration 057.", 409);
  return data;
}
