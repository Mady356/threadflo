"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera } from "lucide-react";
import { Sheet } from "../ui";
import { useOSAccess } from "@/components/os/useOSAccess";
import { useAuth } from "@/lib/auth";
import { useOSStore } from "@/lib/os-store";
import "./purchase-entry.css";

export function PurchaseHome() {
  const [open, setOpen] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const auth = useAuth(),
    store = useOSStore();
  useEffect(() => {
    try {
      setHasDraft(
        Boolean(
          localStorage.getItem(
            `threadflo:draft:v1:${store.businessGroup.id}:${auth.user?.id || store.activeUser.id}:${store.activeEntityId}:pe`,
          ),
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
          onClick={() => setOpen(true)}
        >
          Add photo
        </button>
      </div>
      {hasDraft ? (
        <button
          className="pe-link pe-resume"
          onClick={() => router.push("/purchase/purchase-entry")}
        >
          Resume saved purchase
        </button>
      ) : null}
      {open ? (
        <Sheet title="Supplier invoice" onClose={() => setOpen(false)}>
          <div className="pe-design pe-source-menu">
            <button
              onClick={() =>
                router.push("/purchase/purchase-entry?source=photo")
              }
            >
              Take photo
            </button>
            <button
              onClick={() =>
                router.push("/purchase/purchase-entry?source=upload")
              }
            >
              Choose from camera roll
            </button>
            <button onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </Sheet>
      ) : null}
    </section>
  );
}
