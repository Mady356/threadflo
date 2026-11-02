"use client";
import { useEffect, useState } from "react";
import {
  Download,
  FileText,
  ImageIcon,
  Play,
  Printer,
  Share2,
} from "lucide-react";
import { balance, calculate, money, returnedQty, returnValue } from "./domain";
import { invoiceFiles, slipFiles, safeFilename, saveFile } from "./documents";
import { mediaBlob, uid, useReview } from "./store";
import type { Adjustment, Purchase, Sale } from "./types";
import {
  Button,
  Card,
  Empty,
  Field,
  ItemRow,
  LinkButton,
  Notice,
  Qty,
  Row,
  Select,
  Sheet,
  Tag,
} from "./ui";
export function ActivitySheet({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const { state } = useReview();
  const events = state.audit.filter((a) => a.recordId === id);
  return (
    <Sheet title="Activity history" subtitle={id} onClose={onClose}>
      <div className="rv-timeline">
        {events.map((a) => (
          <article key={a.id}>
            <strong>{a.action}</strong>
            <p className="rv-muted">{a.detail}</p>
            <p className="rv-caption">
              {a.actor} · {new Date(a.at).toLocaleString()}
            </p>
          </article>
        ))}
      </div>
      {!events.length && (
        <Empty>
          No new activity in this review. Seeded records are fictional.
        </Empty>
      )}
    </Sheet>
  );
}
export function AccountingSheet({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const { state, go } = useReview();
  const task = state.outbox.find((o) => o.sourceId === id);
  return (
    <Sheet title="Accounting status" subtitle={id} onClose={onClose}>
      <Card>
        <Row
          label="State"
          value={<Tag tone="warn">{task?.status ?? "Not connected"}</Tag>}
        />
        <Row label="Company" value={task?.company || "Not configured"} />
        <p className="rv-muted rv-mt">
          {task?.reason ?? "No verified posting exists in this local review."}
        </p>
      </Card>
      <Notice>
        This local prototype never connects to Tally. A queued event is not a
        verified accounting posting.
      </Notice>
      <Button
        className="block"
        onClick={() => {
          onClose();
          go({ module: "More", screen: "connections" });
        }}
      >
        Open connections
      </Button>
    </Sheet>
  );
}
type ShareEntry = {
  id: string;
  group: string;
  file: File | null;
  name: string;
  error?: string;
};
export function ShareFiles({
  sale,
  purchase,
  slip,
  onClose,
}: {
  sale?: Sale;
  purchase?: Purchase;
  slip?: { name: string; text: string };
  onClose: () => void;
}) {
  const { state, toast } = useReview(),
    [entries, setEntries] = useState<ShareEntry[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [preview, setPreview] = useState<{
      url: string;
      type: string;
      name: string;
    } | null>(null);
  useEffect(() => {
    let active = true;
    async function load() {
      const rows: ShareEntry[] = [];
      try {
        if (sale) {
          const files = await invoiceFiles(sale);
          files.forEach((file, i) =>
            rows.push({
              id: `doc-${i}`,
              name: file.name,
              file,
              group: "Documents",
            }),
          );
        }
        if (purchase) {
          for (const id of purchase.media) {
            const m = state.media.find((m) => m.id === id);
            if (m) {
              try {
                const blob = await mediaBlob(m);
                rows.push({
                  id,
                  name: m.name,
                  file: new File([blob], m.name, { type: m.type }),
                  group: "Documents",
                });
              } catch (e) {
                rows.push({
                  id,
                  name: m.name,
                  file: null,
                  group: "Documents",
                  error: (e as Error).message,
                });
              }
            }
          }
        }
        if (slip) {
          const files = await slipFiles(slip.name, slip.text);
          files.forEach((file, i) =>
            rows.push({
              id: `slip-${i}`,
              name: file.name,
              group: "Documents",
              file,
            }),
          );
        }
        const items =
          sale?.lines.map((l) => state.items.find((i) => i.id === l.itemId)) ??
          purchase?.lines.map((l) =>
            state.items.find((i) => i.id === l.itemId),
          ) ??
          [];
        const seen = new Set<string>();
        for (const item of items) {
          if (!item) continue;
          for (const [n, path] of item.photos.entries()) {
            if (seen.has(path)) continue;
            seen.add(path);
            let name = safeFilename(item.code) + `_${n + 1}.jpg`;
            try {
              const media = state.media.find((m) => m.id === path);
              const blob = media
                ? await mediaBlob(media)
                : await fetch(path).then((r) => {
                    if (!r.ok) throw Error("Photo unavailable");
                    return r.blob();
                  });
              const sourceType = media?.type || blob.type || "image/jpeg";
              const extension = (sourceType.split("/")[1] || "jpg")
                .replace("jpeg", "jpg")
                .replace(/[^a-z0-9]/gi, "");
              name = safeFilename(item.code) + `_${n + 1}.${extension}`;
              rows.push({
                id: `photo-${item.id}-${n}`,
                name,
                group: sourceType.startsWith("video/")
                  ? "Videos"
                  : sourceType === "application/pdf"
                    ? "Documents"
                    : "Product photos",
                file: new File([blob], name, {
                  type: sourceType,
                }),
              });
            } catch (e) {
              rows.push({
                id: `photo-${item.id}-${n}`,
                name,
                file: null,
                group: "Product photos",
                error: (e as Error).message,
              });
            }
          }
        }
        const extra = purchase?.lines.flatMap((l) => l.photos) ?? [];
        for (const id of extra) {
          const m = state.media.find((m) => m.id === id);
          if (!m || rows.some((r) => r.id === id)) continue;
          try {
            rows.push({
              id,
              name: m.name,
              group: m.type.startsWith("video/") ? "Videos" : "Product photos",
              file: new File([await mediaBlob(m)], m.name, { type: m.type }),
            });
          } catch (e) {
            rows.push({
              id,
              name: m.name,
              group: "Product photos",
              file: null,
              error: (e as Error).message,
            });
          }
        }
        if (active) {
          setEntries(rows);
          setSelected(
            rows
              .filter(
                (r) =>
                  r.file &&
                  (purchase ||
                    (r.group === "Documents" && !r.file.type.includes("pdf"))),
              )
              .map((r) => r.id),
          );
        }
      } catch (e) {
        if (active)
          setError("Could not prepare files: " + (e as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  const files = entries
    .filter((e) => selected.includes(e.id) && e.file)
    .map((e) => e.file!);
  const bytes = files.reduce((n, f) => n + f.size, 0);
  async function share() {
    setError("");
    try {
      if (!navigator.share || !navigator.canShare?.({ files })) {
        setError(
          "Multi-file sharing is unavailable in this browser. Save the selected individual files below.",
        );
        return;
      }
      await navigator.share({
        files,
        title: sale?.id ?? purchase?.id ?? slip?.name,
      });
      toast(
        "Files handed to the system share picker. Delivery is not reported by this browser.",
      );
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        setError(
          "System sharing failed: " +
            (e as Error).message +
            ". Use Save files.",
        );
    }
  }
  function show(file: File) {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview({
      url: URL.createObjectURL(file),
      type: file.type,
      name: file.name,
    });
  }
  return (
    <Sheet
      title={preview ? "File preview" : "Share files"}
      subtitle={
        preview?.name ??
        `${files.length} files selected · ${(bytes / 1048576).toFixed(2)} MB`
      }
      onClose={onClose}
      footer={
        !preview ? (
          <>
            <Button primary disabled={loading || !files.length} onClick={share}>
              <Share2 size={16} />
              Share selected files
            </Button>
            <div className="rv-spread rv-mt">
              <LinkButton
                onClick={() => {
                  files.forEach(saveFile);
                  toast(
                    "Download requested for each selected file. Your browser may ask to allow multiple downloads.",
                  );
                }}
              >
                <Download size={14} />
                Save files
              </LinkButton>
              <LinkButton
                onClick={() => {
                  const doc = entries.find(
                    (e) => e.file?.type === "application/pdf",
                  );
                  if (doc?.file) show(doc.file);
                  else
                    setError(
                      "Preview an original invoice image and use your browser print controls.",
                    );
                }}
              >
                <Printer size={14} />
                Print / Save PDF
              </LinkButton>
            </div>
          </>
        ) : (
          <Button onClick={() => setPreview(null)}>
            Back to file selection
          </Button>
        )
      }
    >
      {loading && (
        <p className="rv-muted">
          Rendering invoice pages from the confirmed PDF…
        </p>
      )}
      {error && <Notice danger>{error}</Notice>}
      {preview ? (
        <>
          {preview.type.startsWith("image/") ? (
            <img
              src={preview.url}
              alt={preview.name}
              style={{ width: "100%" }}
            />
          ) : preview.type.startsWith("video/") ? (
            <video src={preview.url} controls style={{ width: "100%" }} />
          ) : (
            <iframe
              src={preview.url}
              title={preview.name}
              style={{ width: "100%", height: "65dvh", border: 0 }}
            />
          )}
          <Button
            className="block rv-mt"
            onClick={() => {
              const file = entries.find((e) => e.name === preview.name)?.file;
              if (file) saveFile(file);
            }}
          >
            Save original file
          </Button>
        </>
      ) : (
        ["Documents", "Product photos", "Videos"].map((group) => {
          const rows = entries.filter((e) => e.group === group);
          return rows.length ? (
            <div key={group}>
              <div className="rv-section">
                <h2>{group}</h2>
                <LinkButton
                  onClick={() =>
                    setSelected([
                      ...new Set([
                        ...selected,
                        ...rows.filter((r) => r.file).map((r) => r.id),
                      ]),
                    ])
                  }
                >
                  Select all
                </LinkButton>
              </div>
              {rows.map((row) => (
                <div className="rv-row" key={row.id}>
                  <label className="rv-checkbox rv-grow">
                    <input
                      type="checkbox"
                      checked={selected.includes(row.id)}
                      disabled={!row.file}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, row.id]
                            : selected.filter((id) => id !== row.id),
                        )
                      }
                    />
                    <span style={{ overflowWrap: "anywhere" }}>
                      {row.name}
                      <small
                        className="rv-caption"
                        style={{ display: "block" }}
                      >
                        {row.file
                          ? `${row.file.type} · ${(row.file.size / 1024).toFixed(0)} KB`
                          : "Unavailable · " + row.error}
                      </small>
                    </span>
                  </label>
                  <button
                    className="rv-icon"
                    disabled={!row.file}
                    aria-label={`Preview ${row.name}`}
                    onClick={() => row.file && show(row.file)}
                  >
                    {row.file?.type.startsWith("video/") ? (
                      <Play size={16} />
                    ) : row.file?.type.startsWith("image/") ? (
                      <ImageIcon size={16} />
                    ) : (
                      <FileText size={16} />
                    )}
                  </button>
                </div>
              ))}
            </div>
          ) : null;
        })
      )}
      {!loading && !entries.length && (
        <Empty>No files available for this record.</Empty>
      )}
      {!preview && (
        <p className="rv-caption rv-mt">
          Original images and videos remain independent files. No combined media
          PDF is created.
        </p>
      )}
    </Sheet>
  );
}
export function AdjustSheet({
  sale,
  purchase,
  onClose,
}: {
  sale?: Sale;
  purchase?: Purchase;
  onClose: () => void;
}) {
  const { state, commit, toast } = useReview(),
    [kind, setKind] = useState<Adjustment["kind"] | "">(""),
    [quantities, setQuantities] = useState<Record<string, number>>({}),
    [amount, setAmount] = useState(""),
    [correctionLine, setCorrectionLine] = useState(""),
    [direction, setDirection] = useState("Amount reduction"),
    [reason, setReason] = useState(""),
    [settlement, setSettlement] = useState("Customer credit"),
    [location, setLocation] = useState(
      sale?.godown ?? purchase!.lines[0].location,
    ),
    [key] = useState(() => uid("adjust"));
  const sourceId = sale?.id ?? purchase!.id,
    lines =
      sale?.lines.map((l) => ({
        id: l.id,
        itemId: l.itemId,
        name: l.name,
        code: l.code,
        qty: l.qty,
        unit: l.unit,
        eligible: l.ownership === "owned",
      })) ??
      purchase!.lines.map((l) => ({
        id: l.itemId,
        itemId: l.itemId,
        name: l.name,
        code: state.items.find((i) => i.id === l.itemId)?.code ?? "",
        qty: l.received,
        unit: state.items.find((i) => i.id === l.itemId)?.unit ?? "pcs",
        eligible: true,
      }));
  const sourceTotal = sale?.total ?? purchase!.total;
  const prior = state.adjustments
    .filter((a) => a.sourceId === sourceId)
    .reduce((n, a) => n + a.amount, 0);
  const suggestedRows = lines.map((l) => {
    const base = sale
      ? (calculate(
          sale.lines,
          sale.billDiscount,
          sale.charges,
          sale.chargeTax,
        ).rows.find((r) => r.lineId === l.id)?.gross ?? 0)
      : Math.round(
          purchase!.total *
            (l.qty /
              (purchase!.lines.reduce((n, x) => n + x.received, 0) || 1)),
        );
    const previousForLine = state.adjustments
      .filter((a) => a.sourceId === sourceId)
      .flatMap((a) => a.lines)
      .filter((x) => x.lineId === l.id)
      .reduce((n, x) => n + x.amount, 0);
    const remaining = l.qty - returnedQty(state, sourceId, l.id);
    return {
      lineId: l.id,
      itemId: l.itemId,
      qty: quantities[l.id] || 0,
      amount: sale
        ? returnValue(
            state,
            sale,
            sale.lines.find((line) => line.id === l.id)!,
            quantities[l.id] || 0,
          )
        : Math.round(
            ((base - previousForLine) * (quantities[l.id] || 0)) /
              (remaining || 1),
          ),
    };
  });
  const suggested = suggestedRows.reduce((n, l) => n + l.amount, 0);
  function confirm() {
    const value =
      kind === "Items returned"
        ? Math.min(suggested, sourceTotal - prior)
        : Math.round(Number(amount) * 100) *
          (direction === "Amount increase" ? -1 : 1);
    const record: Adjustment = {
      id: nextIdForAdjustment(),
      sourceId,
      kind: kind as Adjustment["kind"],
      lines:
        kind === "Items returned"
          ? suggestedRows.filter((l) => l.qty > 0)
          : [
              {
                lineId: correctionLine,
                itemId:
                  lines.find((l) => l.id === correctionLine)?.itemId ?? null,
                qty: 0,
                amount: value,
              },
            ],
      amount: value,
      reason,
      settlement,
      location,
      date: new Date().toISOString(),
    };
    if (commit(key, { type: "adjust", record })) {
      toast(
        kind === "Items returned"
          ? "Return recorded once against the source invoice."
          : "Amount correction recorded. Stock did not move.",
      );
      onClose();
    }
  }
  function nextIdForAdjustment() {
    return `ADJ-${1047 + state.adjustments.length}`;
  }
  return (
    <Sheet
      title="Return / Adjust"
      subtitle={sourceId}
      onClose={onClose}
      footer={
        kind ? (
          <Button primary onClick={confirm}>
            Confirm {kind === "Items returned" ? "return" : "amount correction"}
          </Button>
        ) : undefined
      }
    >
      {!kind ? (
        <div className="rv-stack">
          <Button className="block" onClick={() => setKind("Items returned")}>
            Items returned
            <ChevronText
              text={
                purchase
                  ? "Deduct physically returned stock once."
                  : "Restore actual returned quantities once."
              }
            />
          </Button>
          <Button
            className="block"
            onClick={() => setKind("Amount correction")}
          >
            Amount correction
            <ChevronText text="Linked financial adjustment without moving stock." />
          </Button>
        </div>
      ) : (
        <>
          <Button small onClick={() => setKind("")}>
            Change adjustment type
          </Button>
          {kind === "Items returned" ? (
            <>
              {lines
                .filter((l) => l.eligible)
                .map((l) => (
                  <Card key={l.id}>
                    <strong>{l.name}</strong>
                    <p className="rv-caption">{l.code}</p>
                    <Row
                      label={`${l.qty - returnedQty(state, sourceId, l.id)} ${l.unit} returnable`}
                      value={
                        <Qty
                          value={quantities[l.id] || 0}
                          max={l.qty - returnedQty(state, sourceId, l.id)}
                          label={`Return ${l.name}`}
                          onChange={(q) =>
                            setQuantities({ ...quantities, [l.id]: q })
                          }
                        />
                      }
                    />
                  </Card>
                ))}
              <Select
                label="Receiving / return godown"
                value={location}
                onChange={setLocation}
                options={state.locations}
              />
              <Row
                label="Suggested original billed value"
                value={money(Math.min(suggested, sourceTotal - prior))}
              />
            </>
          ) : (
            <>
              <Select
                label="Original item / service line"
                value={correctionLine}
                onChange={setCorrectionLine}
                options={[
                  { value: "", label: "Select the original line" },
                  ...lines.map((l) => ({ value: l.id, label: l.name })),
                ]}
              />
              <Row
                label="Remaining invoice value"
                value={money(sourceTotal - prior)}
              />
              <Select
                label="Correction"
                value={direction}
                onChange={setDirection}
                options={["Amount reduction", "Amount increase"]}
              />
              <Field
                label={`${direction} (INR)`}
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <Notice>
                Record a separate linked financial adjustment. The issued
                invoice and physical stock remain unchanged.
              </Notice>
            </>
          )}
          <Field
            label="Reason *"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Select
            label="Settlement recorded"
            value={settlement}
            onChange={setSettlement}
            options={[
              "Customer credit",
              "Refund payable",
              "Exchange credit",
              "Reduce outstanding",
              "Supplier adjustment",
            ]}
          />
          <Notice>
            {purchase
              ? "Supplier-issued statutory notes remain separate from this internal purchase adjustment."
              : "The original issued invoice remains unchanged. Threadflo records settlement; it does not process a refund."}
          </Notice>
        </>
      )}
    </Sheet>
  );
}
function ChevronText({ text }: { text: string }) {
  return (
    <small className="rv-caption" style={{ display: "block", fontWeight: 450 }}>
      {text}
    </small>
  );
}
export function PaymentSheet({
  sale,
  onClose,
}: {
  sale: Sale;
  onClose: () => void;
}) {
  const { state, commit, toast } = useReview(),
    [amount, setAmount] = useState(Math.max(0, balance(state, sale)) / 100),
    [method, setMethod] = useState("UPI"),
    [reference, setReference] = useState(""),
    [key] = useState(() => uid("receipt"));
  return (
    <Sheet
      title="Record payment"
      subtitle={sale.id}
      onClose={onClose}
      footer={
        <Button
          primary
          onClick={() => {
            if (
              commit(key, {
                type: "payment",
                record: {
                  id: key,
                  partyId: sale.customerId,
                  recordId: sale.id,
                  amount: Math.round(amount * 100),
                  method,
                  reference,
                  at: new Date().toISOString(),
                  kind: sale.kind === "SO" ? "advance" : "receipt",
                },
              })
            ) {
              toast("Payment recorded locally.");
              onClose();
            }
          }}
        >
          Record payment
        </Button>
      }
    >
      <Row
        label="Current balance"
        value={money(Math.max(0, balance(state, sale)))}
      />
      <Field
        label="Amount received (INR)"
        type="number"
        min="0"
        step="0.01"
        value={amount}
        onChange={(e) => setAmount(Number(e.target.value))}
      />
      <Select
        label="Method"
        value={method}
        onChange={setMethod}
        options={["UPI", "Cash", "Card", "Bank"]}
      />
      <Field
        label="Reference"
        value={reference}
        onChange={(e) => setReference(e.target.value)}
      />
      <Notice>
        Record only money the employee has confirmed as received. No payment is
        processed.
      </Notice>
    </Sheet>
  );
}
