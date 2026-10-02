"use client";
import { PassportButton } from '@/components/passport/PassportButton';
import { useEffect, useRef, useState } from "react";
import { Camera, Check, ChevronLeft, LoaderCircle } from "lucide-react";
import {
  calculate,
  number,
  type VoucherDocument,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import {
  purchaseEntryErrors,
  supplierItemKey,
} from "@/lib/threadflo/purchase-entry";
import { mapPurchaseItems } from "@/lib/threadflo/purchase-matching";
import { captureJSON, saveAcquiredSource } from "@/lib/smart-capture/client";
import type { Store } from "@/lib/threadflo/data";
import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { currentViews } from "@/lib/smart-capture/views";
import {
  preparePurchaseShare,
  openPurchaseShare,
  downloadShareFile,
  type PurchaseShareBundle,
} from "@/lib/threadflo/purchase-share";
import { money, Sheet } from "../ui";
import { PurchaseCamera } from "./PurchaseCamera";
import { InvoiceScanPreview } from "./InvoiceScanPreview";
import { useAuth } from "@/lib/auth";
import { invoiceFiles } from "@/lib/smart-capture/invoice-files";
import { uploadPurchaseInvoice } from "@/lib/threadflo/purchase-invoice-upload";
import "./purchase-entry.css";
import {
  purchasePhotos,
  storePurchasePhoto,
  removePurchasePhotos,
  queuePurchasePhoto,
  type PurchasePhoto,
} from "@/lib/threadflo/purchase-photo-outbox";

type Props = {
  doc: VoucherDocument;
  store: Store;
  busy: boolean;
  error: string;
  saveStatus: string;
  draftError: string;
  onClose: () => void;
  onRetryDraft: () => void;
  update: (fn: (doc: VoucherDocument) => void) => void;
  onRead: (result: Record<string, unknown>) => void;
  onPost: () => Promise<VoucherDocument | null>;
  initialSource?: string | null;
};
const transport = [
  ["transporter", "Transporter"],
  ["lr_no", "LR no."],
  ["lr_date", "LR date"],
  ["vehicle", "Vehicle"],
  ["eway", "E-way bill"],
  ["parcels", "Packages"],
  ["weight", "Weight (kg)"],
];
export function PurchaseEntry(p: Props) {
  const { doc, store: s } = p;
  const auth = useAuth();
  const [camera, setCamera] = useState<{
    index?: number;
    retake?: boolean;
    upload?: boolean;
  } | null>(() =>
    !doc.lines.length &&
    p.initialSource !== "manual" &&
    !doc.h.purchase_manual_entry
      ? {
          upload: ["upload", "pdf", "document"].includes(p.initialSource || ""),
        }
      : null,
  );
  const [manual, setManual] = useState(
    p.initialSource === "manual" || Boolean(doc.h.purchase_manual_entry),
  );
  const [working, setWorking] = useState(false),
    [notice, setNotice] = useState(""),
    [stage, setStage] = useState(""),
    [failed, setFailed] = useState(false);
  const [editor, setEditor] = useState<string | null>(null),
    [sharing, setSharing] = useState(false),
    [bundle, setBundle] = useState<PurchaseShareBundle | null>(null),
    [shareError, setShareError] = useState(""),
    [shareBusy, setShareBusy] = useState(false);
  const [opened, setOpened] = useState(false),
    [pollKey, setPollKey] = useState(0);
  const [invoiceUpload, setInvoiceUpload] = useState<PurchasePhoto | null>(
    null,
  );
  const [uploadProgress, setUploadProgress] = useState("Preparing upload");
  const [matchedKey, setMatchedKey] = useState(""),
    [matchError, setMatchError] = useState(""),
    [matchAttempt, setMatchAttempt] = useState(0);
  const lock = useRef(false),
    pending = useRef<File[] | null>(null),
    alive = useRef(true),
    latest = useRef(p);
  latest.current = p;
  const photoScope = `${s.businessGroup.id}:${auth.user?.id || s.activeUser.id}:${doc.h.company_entity_id}:${doc.id}`;
  const previewUrls = useRef(new Map<string, string>());
  const preview = (row: PurchasePhoto) => {
    if (row.asset) return row.asset.url;
    const file = row.file || row.invoiceFiles?.[0];
    if (!file || file.type === "application/pdf") return "";
    let url = previewUrls.current.get(row.id);
    if (!url) {
      url = URL.createObjectURL(file);
      previewUrls.current.set(row.id, url);
    }
    return url;
  };
  const applyPhoto = (row: PurchasePhoto, restoring = false) => {
    if (!alive.current) return;
    const url = preview(row);
    latest.current.update((d) => {
      const line = d.lines.find((l) => l.id === row.lineId);
      if (!line || (!restoring && line.photoUploadId !== row.id)) return;
      Object.assign(line, {
        photoUploadId: row.id,
        photo: url,
        visualUploadStatus: row.asset
          ? "stored"
          : row.status === "failed"
            ? "failed"
            : "uploading",
      });
      if (row.asset) line.visualImageId = row.asset.id;
      else delete line.visualImageId;
    });
  };
  useEffect(() => {
    let cancelled = false;
    if (doc.confirmed) {
      void removePurchasePhotos(photoScope).catch(() => undefined);
      return;
    }
    void purchasePhotos(photoScope)
      .then((rows) => {
        if (cancelled) return;
        const newest = new Map<string, PurchasePhoto>();
        rows
          .sort((a, b) => a.createdAt - b.createdAt)
          .forEach((row) => newest.set(row.lineId, row));
        newest.forEach((row) => {
          if (row.target.mode === "invoice") {
            applyInvoiceUpload(row);
            if (!row.invoiceRun && row.status === "pending")
              void sendInvoice(row);
            return;
          }
          if (!latest.current.doc.lines.some((l) => l.id === row.lineId))
            return;
          applyPhoto(row, true);
          if (!row.asset && row.status === "pending") void uploadItem(row);
        });
      })
      .catch(() => {
        if (!cancelled)
          setNotice(
            "Device photos could not be restored. Do not clear browser data; retry opening this draft.",
          );
      });
    return () => {
      cancelled = true;
    };
    // Scope changes remount the purchase; do not restart uploads on each line edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoScope, doc.confirmed]);
  const enterManually = () => {
    if (pending.current) {
      setNotice(
        "This photo has not been saved. Retry saving or explicitly discard it before entering manually.",
      );
      return;
    }
    setManual(true);
    setCamera(null);
    setNotice("");
    p.update((d) => {
      d.h.purchase_manual_entry = true;
      if (!d.h.party) d.h.purchase_supplier_state = "new";
    });
  };
  useEffect(() => {
    if (manual)
      latest.current.update((d) => {
        d.h.purchase_manual_entry = true;
        if (!d.h.party) d.h.purchase_supplier_state = "new";
      });
  }, [manual]);
  const run = String(doc.h.capture_run || ""),
    applied = String(doc.h.capture_applied_run || ""),
    posted = Boolean(doc.confirmed);
  const t = calculate(doc, invoiceInterstate(doc)),
    errors = posted ? [] : purchaseEntryErrors(doc);
  if (
    !posted &&
    ((invoiceUpload && !invoiceUpload.invoiceRun) ||
      (doc.h.purchase_invoice_upload && !run))
  )
    errors.push(
      "Finish uploading the saved invoice before posting. You can save this draft and leave.",
    );
  if (!posted && !["owner", "admin", "manager"].includes(auth.user?.role || ""))
    errors.push(
      "An owner or manager must post this purchase. Save the draft for review.",
    );
  const supplier = s.parties.find((x) => x.id === doc.h.party);
  const matchKey =
    (doc.h.party || doc.h.supplier_gstin) &&
    !posted &&
    doc.h.purchase_stage !== "received"
      ? JSON.stringify([
          doc.h.company_entity_id,
          doc.h.party,
          doc.lines.map((l) => supplierItemKey(l.supplierCode)),
          doc.h.supplier_gstin || "",
        ])
      : "";
  if (matchKey && matchedKey !== matchKey)
    errors.push(matchError || "Checking saved supplier item codes…");
  useEffect(() => {
    if (!matchKey) {
      setMatchError("");
      return;
    }
    let cancelled = false;
    const [entity, supplier, codes, gstin] = JSON.parse(matchKey);
    setMatchError("");
    void captureJSON("/api/purchase-invoices/match", {
      entity,
      supplier,
      codes,
      gstin,
    })
      .then((result) => {
        if (cancelled) return;
        const matches = result.matches as Array<{
          supplier_item_code: string;
          business_code: string;
          product_id: string;
        }>;
        latest.current.update((d) => {
          if (d.h.party !== supplier) return;
          const resolved = result.supplier as {
            id: string;
            name: string;
            gstin: string;
            location: string;
          } | null;
          if (resolved)
            Object.assign(d.h, {
              party: resolved.id,
              supplier_name: resolved.name,
              supplier_gstin: resolved.gstin,
              purchase_supplier_state: "matched",
            });
          for (const l of d.lines) {
            const match = matches.find(
              (m) => m.supplier_item_code === supplierItemKey(l.supplierCode),
            );
            if (match)
              Object.assign(l, {
                pid: match.product_id,
                code: match.business_code,
                purchaseNewItem: false,
                needsSetup: false,
              });
          }
        });
        setMatchedKey(matchKey);
      })
      .catch((e) => {
        if (!cancelled) setMatchError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [matchKey, matchAttempt]);
  const supplierIdentity =
    String(doc.h.party || "") +
    ":" +
    String(doc.h.purchase_supplier_state || "");
  const priorSupplier = useRef(supplierIdentity);
  useEffect(() => {
    if (
      priorSupplier.current === supplierIdentity ||
      posted ||
      doc.h.purchase_stage === "received"
    )
      return;
    priorSupplier.current = supplierIdentity;
    p.update((d) => mapPurchaseItems(d, s));
  }, [supplierIdentity, posted, doc.h.purchase_stage, p, s]);
  const uncertain = doc.h.purchase_supplier_state === "uncertain";
  useEffect(() => {
    alive.current = true;
    const urls = previewUrls.current;
    return () => {
      alive.current = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);
  useEffect(() => {
    if (!working) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [working]);
  useEffect(() => {
    if (!run || run === applied || posted || manual) return;
    let cancelled = false,
      timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    let lastResume = 0;
    setCamera(null);
    const poll = async () => {
      try {
        const row = await captureJSON(
          `/api/capture/runs/${run}`,
          undefined,
          15_000,
        );
        if (cancelled) return;
        setStage(String(row.stage));
        if (row.status === "completed") {
          setFailed(false);
          latest.current.onRead(row.result as Record<string, unknown>);
          setCamera({ index: 0 });
          setStage("");
          return;
        }
        if (["failed", "stale", "cancelled"].includes(String(row.status))) {
          setFailed(true);
          setNotice(
            String(
              row.error ||
                "Invoice reading needs another try. Saved pages are retained.",
            ),
          );
          return;
        }
        if (Date.now() - started > 210_000) {
          setFailed(true);
          setNotice(
            "Reading is taking too long. Your original is saved. Retry the saved invoice, enter manually, or save and leave.",
          );
          return;
        }
        // Explicit resume POST starts/reclaims this invoice only; GET stays read-only.
        // The SQL lease rejects duplicate dispatches and still-active owners.
        if (
          ["queued", "processing"].includes(String(row.status)) &&
          Date.now() - lastResume > 30_000
        ) {
          lastResume = Date.now();
          await captureJSON(
            `/api/capture/runs/${run}`,
            { action: "resume" },
            15_000,
          );
          if (cancelled) return;
        }
        timer = setTimeout(() => void poll(), 1800);
      } catch (e) {
        if (!cancelled) {
          setFailed(true);
          setNotice(
            e instanceof Error
              ? e.message
              : "Could not check invoice progress.",
          );
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [run, applied, posted, pollKey, manual]);
  // File sharing must start in a user gesture; prepare files in advance.
  const bundleKey = JSON.stringify(doc);
  useEffect(() => {
    setBundle(null);
    setOpened(false);
    setShareError("");
    if (
      !posted ||
      !doc.lines.length ||
      doc.lines.some((l) => !l.photo || String(l.photo).startsWith("blob:"))
    )
      return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void preparePurchaseShare(doc)
        .then((b) => {
          if (!cancelled) setBundle(b);
        })
        .catch((e) => {
          if (!cancelled) setShareError(e.message);
        });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // The signature includes every field appearing in the exported invoice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundleKey]);

  async function saveInvoice(files: File[]) {
    if (lock.current) return;
    try {
      files = invoiceFiles(files);
    } catch (e) {
      setNotice(
        e instanceof Error ? e.message : "Choose a supported invoice document.",
      );
      return;
    }
    lock.current = true;
    setWorking(true);
    setNotice("");
    pending.current = files;
    try {
      const target = {
        entity: String(doc.h.company_entity_id || s.activeEntityId),
        mode: "invoice" as const,
        targetType: "draft" as const,
        targetId: doc.id,
      };
      const row: PurchasePhoto = {
        id: crypto.randomUUID(),
        scope: photoScope,
        lineId: "__invoice__",
        createdAt: Date.now(),
        target,
        invoiceFiles: files,
        status: "pending",
      };
      await storePurchasePhoto(row);
      p.update((d) => {
        d.h.purchase_invoice_upload = row.id;
        d.h.purchase_manual_entry = false;
      });
      setManual(false);
      pending.current = null;
      setCamera(null);
      setFailed(false);
      setInvoiceUpload(row);
      void sendInvoice(row);
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : "Upload failed. Keep this screen open and retry.",
      );
    } finally {
      lock.current = false;
      if (alive.current) setWorking(false);
    }
  }
  function applyInvoiceUpload(row: PurchasePhoto) {
    if (!alive.current) return;
    setInvoiceUpload(row);
    if (!latest.current.doc.lines.length) setCamera(null);
    if (row.invoiceRun) {
      latest.current.update((d) => {
        const pages = row.invoicePages || [];
        d.h.capture_pages = JSON.stringify(pages);
        d.h.capture_run = row.invoiceRun!.id;
        d.h.purchase_capture_flow = true;
        if (pages[0]) {
          d.sourceUrl = pages[0].url;
          d.source = pages[0].mime === "application/pdf" ? "pdf" : "photo";
        }
      });
      setStage(row.invoiceRun.stage);
    }
  }
  async function sendInvoice(row: PurchasePhoto) {
    if (alive.current)
      setInvoiceUpload({ ...row, status: "pending", error: undefined });
    try {
      applyInvoiceUpload(
        await uploadPurchaseInvoice(row, undefined, (message) => {
          if (alive.current) setUploadProgress(message);
        }),
      );
    } catch {
      const saved = (await purchasePhotos(row.scope).catch(() => [])).find(
        (x) => x.id === row.id,
      );
      if (alive.current)
        setInvoiceUpload(
          saved || {
            ...row,
            status: "failed",
            error: "Upload paused. The original is saved on this device.",
          },
        );
    }
  }
  async function saveItem(files: File[], index: number) {
    if (lock.current || !files[0]) return;
    lock.current = true;
    setWorking(true);
    setNotice("");
    pending.current = files;
    const item = doc.lines[index];
    try {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(files[0].type) ||
        files[0].size > 25 * 1024 * 1024
      )
        throw Error("Choose a JPEG, PNG or WebP photo up to 25 MB.");
      const target = {
        entity: String(doc.h.company_entity_id || s.activeEntityId),
        mode: "product" as const,
        targetType: "draft" as const,
        targetId: doc.id,
        lineId: item.id,
      };
      const row: PurchasePhoto = {
        id: crypto.randomUUID(),
        scope: photoScope,
        lineId: item.id,
        createdAt: Date.now(),
        target,
        file: files[0],
        status: "pending",
      };
      await storePurchasePhoto(row);
      applyPhoto(row, true);
      pending.current = null;
      if (camera?.retake || index === doc.lines.length - 1) setCamera(null);
      else setCamera({ index: index + 1 });
      void uploadItem(row);
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : "Photo not saved. Keep this screen open and retry.",
      );
    } finally {
      lock.current = false;
      if (alive.current) setWorking(false);
    }
  }
  async function uploadItem(row: PurchasePhoto) {
    if (!row.file || row.asset) return;
    try {
      if (alive.current)
        latest.current.update((d) => {
          const l = d.lines.find((x) => x.id === row.lineId);
          if (l?.photoUploadId === row.id) l.visualUploadStatus = "uploading";
        });
      await queuePurchasePhoto(row.id, async () => {
        try {
          const asset = await saveAcquiredSource(row.file!, row.target);
          // Completion survives leaving the screen; keep its small record until posting.
          await storePurchasePhoto({
            ...row,
            file: undefined,
            asset,
            status: "stored",
            error: undefined,
          });
          void (async () => {
            const created = await captureJSON("/api/capture/profiles", {
              ...row.target,
              category: "unknown",
            });
            const profile = created.profile as ClothingProfile;
            const attached = await captureJSON(
              `/api/capture/profiles/${profile.profile_id}`,
              {
                action: "attach",
                revision: profile.revision,
                assetId: asset.id,
                role: "overview",
                componentId: profile.components[0].component_id,
              },
            );
            if (alive.current)
              latest.current.update((d) => {
                const l = d.lines.find((x) => x.id === row.lineId);
                if (l?.photoUploadId === row.id)
                  l.clothingProfileId = profile.profile_id;
              });
            await captureJSON("/api/capture/runs", {
              assetIds: currentViews(attached.profile as ClothingProfile).map(
                (x) => x.asset_id,
              ),
              profileId: profile.profile_id,
            });
          })().catch(() => undefined);
        } catch (e) {
          await storePurchasePhoto({
            ...row,
            status: "failed",
            error: "Upload failed. The original is saved on this device.",
          });
          throw e;
        }
      });
      const saved = (await purchasePhotos(row.scope)).find(
        (x) => x.id === row.id,
      );
      if (saved) applyPhoto(saved);
    } catch {
      if (alive.current)
        latest.current.update((d) => {
          const l = d.lines.find((x) => x.id === row.lineId);
          if (l?.photoUploadId === row.id) l.visualUploadStatus = "failed";
        });
    }
  }
  async function share(kind: "all" | "invoice" | "photos") {
    if (!bundle || shareBusy) return;
    setShareBusy(true);
    setShareError("");
    try {
      await openPurchaseShare(bundle, kind);
      setOpened(true);
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError")
        setShareError(
          "Sharing cancelled. The purchase is posted; you can share again.",
        );
      else
        setShareError(
          e instanceof Error
            ? e.message
            : "Sharing unavailable. Download the files instead.",
        );
    } finally {
      setShareBusy(false);
    }
  }
  async function postAndShare() {
    if (lock.current || p.busy || errors.length) return;
    lock.current = true;
    setNotice("");
    try {
      const result = posted ? doc : await p.onPost();
      if (!result) return;
      setSharing(
        true,
      ); /* Explicit second tap when posting has consumed browser user activation. */
    } finally {
      lock.current = false;
    }
  }
  const setH = (key: string, value: string) =>
    p.update((d) => {
      d.h[key] = value;
      d.conf[key] = "u";
    });
  const field = (key: string, label: string, type = "text") => (
    <label key={key}>
      {label}
      <input
        readOnly={
          Boolean(doc.h.party) &&
          ["supplier_name", "supplier_gstin"].includes(key)
        }
        value={String(doc.h[key] ?? "")}
        type={type}
        step={type === "number" ? "any" : undefined}
        onChange={(e) => setH(key, e.target.value)}
      />
    </label>
  );
  if (invoiceUpload && !invoiceUpload.invoiceRun && !manual && !posted)
    return (
      <section className="pe-screen pe-design">
        <header className="pe-top">
          <button onClick={p.onClose}>
            <ChevronLeft />
            Save & leave
          </button>
        </header>
        <div className="pe-reading">
          <h1>Scanning invoice</h1>
          <InvoiceScanPreview
            file={invoiceUpload.invoiceFiles?.[0]}
            url={invoiceUpload.invoicePages?.[0]?.url}
            pdf={(invoiceUpload.invoiceFiles?.[0]?.type || invoiceUpload.invoicePages?.[0]?.mime) === "application/pdf"}
            paused={invoiceUpload.status === "failed"}
          />
          <p role="status" className="pe-reading-status">
            {invoiceUpload.status !== "failed" ? <LoaderCircle className="pe-spin" size={18} /> : null}
            {invoiceUpload.status === "failed"
              ? "Upload paused"
              : uploadProgress}
          </p>
          {invoiceUpload.status === "failed" ? <p>Your original is safe on this device. Retry to continue.</p> : null}
          {invoiceUpload.error ? (
            <p role="alert">{invoiceUpload.error}</p>
          ) : null}
          {invoiceUpload.status === "failed" ? (
            <button
              className="pe-primary"
              onClick={() => void sendInvoice(invoiceUpload)}
            >
              Retry upload
            </button>
          ) : null}
          <button className="pe-link" onClick={enterManually}>
            Enter manually
          </button>
        </div>
      </section>
    );
  if (camera)
    return (
      <>
        <PurchaseCamera
          key={`${camera.index ?? "invoice"}:${camera.upload}`}
          line={
            camera.index === undefined ? undefined : doc.lines[camera.index]
          }
          index={camera.index}
          total={doc.lines.length}
          busy={working}
          error={notice}
          retake={camera.retake}
          initialUpload={camera.upload}
          onManual={enterManually}
          onClose={() => {
            if (pending.current) {
              setNotice(
                "This photo has not been saved. Retry or choose another photo before leaving.",
              );
              return;
            }
            if (!doc.lines.length) p.onClose();
            else if (!camera.retake && (camera.index ?? 0) > 0)
              setCamera({ index: camera.index! - 1 });
            else setCamera(null);
          }}
          onFiles={(files) =>
            void (camera.index === undefined
              ? saveInvoice(files)
              : saveItem(files, camera.index))
          }
        />
        {pending.current && !working ? (
          <div className="pe-design pe-footer">
            <button
              className="pe-primary"
              onClick={() =>
                void (camera.index === undefined
                  ? saveInvoice(pending.current!)
                  : saveItem(pending.current!, camera.index))
              }
            >
              Retry saving photo
            </button>
            <button
              className="pe-link"
              onClick={() => {
                pending.current = null;
                setNotice(
                  "Unsaved photo discarded. Previously saved photos are kept.",
                );
              }}
            >
              Discard unsaved photo
            </button>
          </div>
        ) : null}
      </>
    );
  if (run && run !== applied && !posted && !manual)
    return (
      <section className="pe-screen pe-design">
        <header className="pe-top">
          <button onClick={p.onClose}>
            <ChevronLeft />
            Save & leave
          </button>
        </header>
        <div className="pe-reading">
          <h1>Scanning invoice</h1>
          <InvoiceScanPreview
            file={invoiceUpload?.invoiceFiles?.[0]}
            url={doc.sourceUrl}
            pdf={doc.source === "pdf"}
            paused={failed}
          />
          <p className="pe-reading-status" role="status">
            {failed ? null : <LoaderCircle className="pe-spin" size={18} />}{" "}
            {failed
              ? "Reading paused"
              : stage === "waiting_for_worker"
                ? "Queued for reading"
                : "Reading supplier, items, totals and transport"}
          </p>
          {notice ? <p role="alert">{notice}</p> : null}
          {failed ? (
            <button
              className="pe-primary"
              onClick={() => {
                setFailed(false);
                setPollKey((x) => x + 1);
                void captureJSON(`/api/capture/runs/${run}`, {}).catch((e) => {
                  setNotice(e.message);
                  setFailed(true);
                });
              }}
            >
              Retry saved invoice
            </button>
          ) : null}
          <button className="pe-link" onClick={enterManually}>
            Enter manually
          </button>
        </div>
      </section>
    );
  return (
    <section className="pe-screen pe-design">
      <header className="pe-top">
        <button
          aria-label="Save draft and leave"
          disabled={p.busy}
          onClick={p.onClose}
        >
          <ChevronLeft size={20} />
        </button>
        <div>
          <strong>Check invoice</strong>
          <small>
            {posted ? "Posted · ready to share again" : "Tap a photo to retake"}
          </small>
        </div>
        <small role="status">{posted ? "Posted" : p.saveStatus}</small>
      </header>
      {p.error || notice ? (
        <div className="pe-notice" role="alert">
          {p.error || notice}
        </div>
      ) : null}
      {matchError ? (
        <div className="pe-notice" role="alert">
          {matchError}
          <button
            className="pe-link"
            onClick={() => setMatchAttempt((n) => n + 1)}
          >
            Retry item lookup
          </button>
        </div>
      ) : null}
      {p.draftError && !posted ? (
        <div className="pe-notice">
          {p.draftError}
          <button className="pe-link" onClick={p.onRetryDraft}>
            Retry cloud save
          </button>
        </div>
      ) : null}
      <div className="pe-review">
        <article className="pe-paper">
          <div className="pe-paper-head">
            <div className="pe-wordmark">
              thread<span>flo</span>
            </div>
            <h2>Purchase invoice</h2>
          </div>
          <div className="pe-invoice-meta">
            <div>
              <span className="pe-sublabel">SUPPLIER</span>
              <button
                className="pe-edit"
                disabled={posted}
                onClick={() => setEditor("supplier")}
              >
                <strong>
                  {String(doc.h.supplier_name || supplier?.name || "Supplier")}
                </strong>
                <p>{String(doc.h.supplier_address || "")}</p>
                <small>GSTIN {String(doc.h.supplier_gstin || "—")}</small>
              </button>
              {!uncertain ? (
                <span
                  className={`pe-tag ${doc.h.party && doc.h.purchase_supplier_state !== "new" ? "matched" : ""}`}
                >
                  {doc.h.party && doc.h.purchase_supplier_state !== "new"
                    ? "Matched"
                    : "New supplier"}
                </span>
              ) : null}
            </div>
            <button
              className="pe-edit pe-invoice-fields"
              disabled={posted}
              onClick={() => setEditor("invoice")}
            >
              <small>Invoice</small>
              <strong>{String(doc.h.bill_no || "Enter invoice no.")}</strong>
              <small>Date</small>
              <span>
                {doc.h.date
                  ? new Date(`${doc.h.date}T12:00:00`).toLocaleDateString(
                      "en-GB",
                      { day: "numeric", month: "short", year: "numeric" },
                    )
                  : "—"}
              </span>
              <small>Terms</small>
              <span>{String(doc.h.payment_terms || "—")}</span>
            </button>
            {uncertain ? (
              <div className="pe-uncertain">
                Is this{" "}
                {String(
                  doc.h.purchase_supplier_candidate_name ||
                    "the existing supplier",
                )}
                ?
                <div>
                  <button
                    onClick={() => {
                      if (!doc.h.purchase_supplier_candidate) {
                        setEditor("supplier");
                        return;
                      }
                      p.update((d) => {
                        d.h.party = String(
                          d.h.purchase_supplier_candidate || "",
                        );
                        d.h.purchase_supplier_state = "matched";
                        const chosen = s.parties.find(
                          (x) => x.id === d.h.party,
                        );
                        if (chosen) {
                          d.h.supplier_name = chosen.name;
                          d.h.supplier_gstin =
                            chosen.gstin || d.h.supplier_gstin;
                        }
                      });
                    }}
                  >
                    Yes
                  </button>
                  <button
                    onClick={() =>
                      p.update((d) => {
                        d.h.party = "";
                        d.h.purchase_supplier_state = "new";
                      })
                    }
                  >
                    New
                  </button>
                </div>
              </div>
            ) : null}
          </div>
          <div className="pe-table-head">
            <span>Item</span>
            <span>Amount</span>
          </div>
          {t.lines.map((item, index) => (
            <div className="pe-item" key={item.id}>
              <button
                className="pe-item-photo"
                aria-label={`${item.photo ? "Retake" : "Add"} photo for ${item.name}`}
                disabled={posted}
                onClick={() => setCamera({ index, retake: true })}
              >
                {item.photo ? (
                  <img
                    src={
                      previewUrls.current.get(String(item.photoUploadId)) ||
                      `${item.photo}${item.photo.startsWith("/api/capture/assets/") ? "?view=thumbnail" : ""}`
                    }
                    alt={item.name}
                    loading="lazy"
                  />
                ) : null}
                <Camera size={16} />
              </button>
              <button
                className="pe-edit pe-item-info"
                disabled={posted}
                onClick={() => setEditor(`line:${index}`)}
              >
                <div className="pe-item-code">
                  {item.code || "Business code needed"}
                </div>
                <strong>{item.name}</strong>
                <small>
                  {String(item.supplierCode || "—")} · {number(item.qty)}{" "}
                  {String(item.unit || "pcs")} × {money(number(item.rate))}
                </small>
              </button>
              <div className="pe-item-right">
                {item.pid ? <PassportButton productId={String(item.pid)}/> : null}
                <span className="pe-item-amount">{money(item.taxable)}</span>
                {item.visualUploadStatus === "uploading" ? (
                  <small>Saved on device · uploading</small>
                ) : null}
                {item.visualUploadStatus === "failed" ? (
                  <button
                    className="pe-link"
                    onClick={() => {
                      void purchasePhotos(photoScope)
                        .then((rows) => {
                          const row = rows.find(
                            (x) => x.id === item.photoUploadId,
                          );
                          if (row) void uploadItem(row);
                          else
                            setNotice(
                              "This photo is unavailable on this device. Please retake it.",
                            );
                        })
                        .catch(() =>
                          setNotice(
                            "Device photos unavailable. Retry without clearing browser data.",
                          ),
                        );
                    }}
                  >
                    Retry photo upload
                  </button>
                ) : null}
                <span
                  className={`pe-tag ${item.purchaseNewItem ? "" : "matched"}`}
                >
                  {item.purchaseNewItem ? "New item" : "Existing"}
                </span>
              </div>
            </div>
          ))}
          {!posted ? (
            <button
              className="pe-link"
              onClick={() =>
                p.update((d) => {
                  d.lines.push({
                    id: crypto.randomUUID(),
                    pid: "",
                    name: "New item",
                    code: "",
                    supplierCode: "",
                    qty: 1,
                    rate: 0,
                    unit: "pcs",
                    gst: 5,
                    purchaseNewItem: true,
                  });
                })
              }
            >
              + Add item
            </button>
          ) : null}
          <button
            className="pe-edit pe-transport"
            disabled={posted}
            onClick={() => setEditor("transport")}
          >
            <strong>Transport and delivery</strong>
            <dl>
              {transport.map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{String(doc.h[key] || "—")}</dd>
                </div>
              ))}
            </dl>
          </button>
          <button
            className="pe-edit"
            disabled={posted}
            onClick={() => setEditor("totals")}
          >
            <div className="pe-totals">
              <div className="pe-total-row">
                <span>Items amount</span>
                <span>{money(t.goodsTaxable)}</span>
              </div>
              {[
                ["Freight", number(doc.h.freight)],
                ["Packing", number(doc.h.packing)],
                ["Other charges", number(doc.h.other_ch)],
                ["Overall discount", -number(doc.h.discount_ch)],
              ].map(([label, value]) =>
                value || label === "Freight" ? (
                  <div className="pe-total-row" key={label}>
                    <span>{label}</span>
                    <span>{money(Number(value))}</span>
                  </div>
                ) : null,
              )}
              <div className="pe-total-row taxable">
                <span>Taxable value</span>
                <span>{money(t.taxable)}</span>
              </div>
              {(invoiceInterstate(doc)
                ? [["IGST", t.igst]]
                : [
                    ["CGST", t.cgst],
                    ["SGST", t.sgst],
                  ]
              ).map(([label, value]) => (
                <div className="pe-total-row" key={label}>
                  <span>{label}</span>
                  <span>{money(Number(value))}</span>
                </div>
              ))}
              <div className="pe-total-row">
                <span>Round off</span>
                <span>{money(t.round)}</span>
              </div>
              <div className="pe-total-row pe-net">
                <span>Net amount</span>
                <span>{money(t.net)}</span>
              </div>
            </div>
          </button>
        </article>
        {doc.sourceUrl ? (
          <a
            className="pe-link"
            href={doc.sourceUrl}
            target="_blank"
            rel="noreferrer"
          >
            View original invoice
          </a>
        ) : null}
      </div>
      <footer className="pe-footer">
        <p role="status">
          {posted
            ? opened
              ? "Posted · sharing opened (delivery not confirmed)"
              : "Posted · saved in Threadflo"
            : errors.length
              ? `${errors.length} to check before posting`
              : "Everything checked"}
        </p>
        {!posted && errors.length ? (
          <details>
            <summary>Review required details</summary>
            {errors.map((e) => (
              <p key={e}>{e}</p>
            ))}
          </details>
        ) : null}
        {posted ? (
          <div className="pe-actions">
            <button className="pe-secondary" onClick={() => setSharing(true)}>
              Share again
            </button>
            <button className="pe-primary" onClick={p.onClose}>
              Go home
            </button>
          </div>
        ) : (
          <>
            <button
              className="pe-primary"
              disabled={p.busy || errors.length > 0}
              onClick={() => void postAndShare()}
            >
              {p.busy ? "Posting…" : `Share & Post · ${money(t.net)}`}
            </button>
            <button className="pe-link" disabled={p.busy} onClick={p.onClose}>
              Save draft & leave
            </button>
          </>
        )}
      </footer>
      {editor ? (
        <Sheet
          title={
            editor.startsWith("line:")
              ? "Item details"
              : editor === "totals"
                ? "Invoice amounts"
                : editor === "invoice"
                  ? "Invoice details"
                  : editor === "supplier"
                    ? "Supplier"
                    : "Transport and delivery"
          }
          onClose={() => setEditor(null)}
        >
          <div className="pe-design pe-editor">
            {editor === "supplier" ? (
              <>
                {field("supplier_name", "Supplier name")}
                {field("supplier_gstin", "GSTIN")}
                {field("supplier_address", "Address")}
                {field("supplier_phone", "Phone")}
                <label>
                  Saved supplier
                  <select
                    value={String(doc.h.party || "")}
                    onChange={(e) =>
                      p.update((d) => {
                        const chosen = s.parties.find(
                          (x) => x.id === e.target.value,
                        );
                        d.h.party = chosen?.id || "";
                        d.h.purchase_supplier_state = chosen
                          ? "matched"
                          : "new";
                        if (chosen)
                          Object.assign(d.h, {
                            supplier_name: chosen.name,
                            supplier_gstin: chosen.gstin || "",
                            supplier_address: chosen.location || "",
                          });
                      })
                    }
                  >
                    <option value="">New supplier</option>
                    {s.parties
                      .filter((x) =>
                        ["supplier", "manufacturer"].includes(x.party_type),
                      )
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            ) : null}
            {editor === "invoice" ? (
              <>
                {field("bill_no", "Invoice no.")}
                {field("date", "Date", "date")}
                {field("payment_terms", "Terms")}
                {field("buyer_gstin", "Buyer GSTIN")}
                <label>
                  Receive at
                  <select
                    value={String(doc.h.godown || "")}
                    onChange={(e) => setH("godown", e.target.value)}
                  >
                    {s.locations
                      .filter(
                        (x) => x.company_entity_id === doc.h.company_entity_id,
                      )
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            ) : null}
            {editor === "transport"
              ? transport.map(([key, label]) =>
                  field(key, label, key === "lr_date" ? "date" : "text"),
                )
              : null}
            {editor === "totals" ? (
              <>
                {[
                  ["freight", "Freight"],
                  ["packing", "Packing"],
                  ["other_ch", "Other charges"],
                  ["discount_ch", "Overall discount"],
                  ["round_off", "Round off (optional, -1 to 1)"],
                ].map(([key, label]) => field(key, label, "number"))}
                <label>
                  Supplier invoice total
                  <input
                    type="number"
                    step="any"
                    value={doc.sourceTotal ?? ""}
                    onChange={(e) =>
                      p.update((d) => {
                        d.sourceTotal =
                          e.target.value === ""
                            ? undefined
                            : Number(e.target.value);
                      })
                    }
                  />
                </label>
                <p>
                  Calculated total: {money(t.net)}. Tax and rounding use the
                  existing purchase rules.
                </p>
              </>
            ) : null}
            {editor.startsWith("line:")
              ? (() => {
                  const i = Number(editor.split(":")[1]),
                    l = doc.lines[i];
                  return l ? (
                    <>
                      {[
                        ["name", "Item name"],
                        ["supplierCode", "Supplier code"],
                        ["code", "Business code"],
                        ["qty", "Quantity"],
                        ["rate", "Rate"],
                        ["unit", "Unit"],
                        ["hsn", "HSN"],
                        ["gst", "GST %"],
                      ].map(([key, label]) => (
                        <label key={key}>
                          {label}
                          <input
                            readOnly={key === "code" && Boolean(l.pid)}
                            value={String(l[key] ?? "")}
                            type={
                              ["qty", "rate", "gst"].includes(key)
                                ? "number"
                                : "text"
                            }
                            step="any"
                            onChange={(e) =>
                              p.update((d) => {
                                d.lines[i][key] = e.target.value;
                                if (key === "supplierCode") {
                                  const one = { ...d, lines: [d.lines[i]] };
                                  mapPurchaseItems(one, s);
                                }
                                if (["qty", "rate"].includes(key))
                                  delete d.lines[i].ocrUnresolved;
                              })
                            }
                          />
                        </label>
                      ))}
                    </>
                  ) : null;
                })()
              : null}
            <button className="pe-primary" onClick={() => setEditor(null)}>
              Done
            </button>
          </div>
        </Sheet>
      ) : null}
      {sharing ? (
        <Sheet
          title="Posted · share purchase"
          onClose={() => setSharing(false)}
        >
          <div className="pe-design pe-editor">
            <p>
              <Check size={16} /> Saved in Threadflo. Sharing again will not
              post another purchase.
            </p>
            <p>
              Choose WhatsApp and your recipient, then tap Send. Some phones
              require the PDF and photos to be shared separately.
            </p>
            {shareError ? <p role="alert">{shareError}</p> : null}
            {!bundle && shareError ? (
              <details>
                <summary>Download separately</summary>
                <button
                  className="pe-link"
                  onClick={() =>
                    void preparePurchaseShare(doc, false)
                      .then((b) => downloadShareFile(b.invoice))
                      .catch((e) => setShareError(e.message))
                  }
                >
                  Prepare invoice PDF only
                </button>
                {doc.lines.map((l, i) => (
                  <a
                    className="pe-link"
                    key={l.id}
                    href={l.photo}
                    download={`${l.code}.jpg`}
                  >
                    Download photo {i + 1} · {l.code}
                  </a>
                ))}
              </details>
            ) : null}
            {!bundle ? (
              <button
                className="pe-secondary"
                onClick={() => {
                  setShareError("");
                  void preparePurchaseShare(doc)
                    .then(setBundle)
                    .catch((e) => setShareError(e.message));
                }}
              >
                Prepare attachments / retry
              </button>
            ) : (
              <>
                <button
                  className="pe-primary"
                  disabled={shareBusy}
                  onClick={() => void share("all")}
                >
                  Share invoice & photos
                </button>
                <div className="pe-actions">
                  <button
                    className="pe-secondary"
                    disabled={shareBusy}
                    onClick={() => void share("invoice")}
                  >
                    Share invoice
                  </button>
                  <button
                    className="pe-secondary"
                    disabled={shareBusy}
                    onClick={() => void share("photos")}
                  >
                    Share photos
                  </button>
                </div>
                <details>
                  <summary>Download files instead</summary>
                  <button
                    className="pe-link"
                    onClick={() => downloadShareFile(bundle.invoice)}
                  >
                    Download invoice PDF
                  </button>
                  {bundle.photos.map((f, i) => (
                    <button
                      className="pe-link"
                      key={i}
                      onClick={() => downloadShareFile(f)}
                    >
                      Download {f.name}
                    </button>
                  ))}
                </details>
              </>
            )}
          </div>
        </Sheet>
      ) : null}
    </section>
  );
}
