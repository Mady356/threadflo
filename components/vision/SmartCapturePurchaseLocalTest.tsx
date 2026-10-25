"use client";
import { useState } from "react";
import { useOSStore } from "@/lib/os-store";
import { PurchaseEntry } from "@/components/threadflo/purchase-entry/PurchaseEntry";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { storePurchaseSource } from "@/lib/threadflo/purchase-source";
/** Real PurchaseEntry + local React draft. Background persistence deliberately fails before any cloud call. */
export function SmartCapturePurchaseLocalTest() {
  const store = useOSStore();
  const [doc, setDoc] = useState<VoucherDocument>(() => ({
    id: "smart-capture-purchase-qa",
    form: "pe",
    h: {
      company_entity_id: store.activeEntityId,
      purchase_manual_entry: true,
      item_identity_version: 3,
      purchase_photo_review: true,
      bill_no: "LOCAL-QA",
      supplier_name: "Local fixture",
      date: "2026-10-09",
    },
    conf: {},
    history: [],
    lines: [
      {
        id: "qa-line-1",
        pid: "",
        name: "QA textile one",
        supplierCode: "QA-T1",
        category: "fabric",
        code: "",
        qty: 1,
        rate: 100,
        unit: "pcs",
      },
      {
        id: "qa-line-2",
        pid: "",
        name: "QA textile two",
        supplierCode: "QA-T2",
        category: "fabric",
        code: "",
        qty: 1,
        rate: 200,
        unit: "pcs",
      },
    ],
  }));
  return (
    <>
      <p style={{ padding: 12 }}>
        Local Purchase fixture. Cloud upload intentionally paused; no invoice
        OCR or posting.
      </p>
      <output
        data-testid="purchase-identities"
        style={{ display: "block", padding: 8, fontSize: 11 }}
      >
        {JSON.stringify(
          doc.lines.map((l) => ({
            id: l.id,
            photoUploadId: l.photoUploadId,
            visualImageId: l.visualImageId,
          })),
        )}
      </output>
      <PurchaseEntry
        doc={doc}
        source={{ ...storePurchaseSource(store), isSyntheticDemo: true }}
        busy={false}
        error=""
        saveStatus="Local fixture only"
        draftError=""
        onClose={() => location.assign("/more/smart-capture-test")}
        onRetryDraft={() => {}}
        ensureDraftSaved={async () => {
          throw Error(
            "Local QA: cloud upload paused; original is retained on device.",
          );
        }}
        update={(fn) =>
          setDoc((old) => {
            const next = structuredClone(old);
            fn(next);
            return next;
          })
        }
        onRead={() => {}}
        onPost={async () => null}
        onPhotoAttached={() => {}}
        initialSource="manual"
      />
    </>
  );
}
