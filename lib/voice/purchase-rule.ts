import { hasPurchaseSource } from "@/lib/threadflo/purchase-invoice";
import { mayCheckPurchases } from "@/lib/threadflo/purchase-to-check";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";

/**
 * A spoken purchase has nothing from outside the shop behind it. So it needs one of two things before stock is received:
 * a photo of the bill, or the owner or a manager checking it (docs/voice-entry.md). Decided by Maadhavan, 1 January 2027.
 * The same rule runs on the phone (to say so early) and on the server (so it holds whatever the phone does).
 */
export const VOICE_NEEDS_CHECK = "A spoken purchase needs a photo of the bill, or the owner or a manager to check it. Add the bill photo, or send it to be checked.";
export const voiceNeedsCheck = (doc: VoucherDocument, role: string | null | undefined) => doc.h.purchase_voice_entry === true && !hasPurchaseSource(doc) && !mayCheckPurchases(role);
