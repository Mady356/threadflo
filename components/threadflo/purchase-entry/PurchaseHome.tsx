"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera } from "lucide-react";
import { useOSAccess } from "@/components/os/useOSAccess";
import { useAuth } from "@/lib/auth";
import { useOSStore } from "@/lib/os-store";
import "./purchase-entry.css";
import {
  newPurchaseHref,
  savedPurchases,
} from "@/lib/threadflo/purchase-drafts";

export function PurchaseHome() {
  const [drafts, setDrafts] = useState<ReturnType<typeof savedPurchases>>([]);
  const auth = useAuth(),
    store = useOSStore();
  useEffect(() => {
    try {
      setDrafts(
        savedPurchases(
          localStorage,
          `threadflo:draft:v1:${store.businessGroup.id}:${auth.user?.id || store.activeUser.id}:${store.activeEntityId}:pe`,
        ),
      );
    } catch {
      /* Storage may be disabled. */
    }
  }, [
    auth.user?.id,
    store.businessGroup.id,
    store.activeUser.id,
    store.activeEntityId,
  ]);
  const router = useRouter(),
    access = useOSAccess();
  return (
    <section className="pe-home pe-design">
      <div className="pe-wordmark">
        thread<span>flo</span>
      </div>
      <h1>Purchase</h1>
      <div className="pe-entry-options">
        <button
          className="pe-link"
          disabled={!access.functionAccess.includes("purchase_entry")}
          onClick={() => router.push(newPurchaseHref("document"))}
        >
          Upload document
        </button>
        <button
          className="pe-link"
          disabled={!access.functionAccess.includes("purchase_entry")}
          onClick={() => router.push(newPurchaseHref("manual"))}
        >
          Enter manually
        </button>
      </div>
      <div className="pe-start-card">
        <span className="pe-camera-icon">
          <Camera size={24} />
        </span>
        <div>
          <h2>Photograph the invoice</h2>
          <p>We read the supplier and items. Then you photograph each item.</p>
        </div>
        <button
          className="pe-primary"
          disabled={!access.functionAccess.includes("purchase_entry")}
          onClick={() => router.push(newPurchaseHref("photo"))}
        >
          Add photo
        </button>
      </div>
      {drafts.map((draft) => (
        <button
          key={draft.key}
          className="pe-link pe-resume"
          onClick={() => router.push(draft.href)}
        >
          Resume · {draft.label}
        </button>
      ))}
    </section>
  );
}
