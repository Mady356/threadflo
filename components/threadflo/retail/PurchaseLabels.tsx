"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, EditableField, TaskHeader } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import { LabelPreview } from "../../bridge/LabelPreview";
import { getCode128Bars } from "@/lib/scannable-codes";
import {
  type LabelLayout,
  productLabelV1,
  fitLabelText,
  labelIdentityFits,
  PRODUCT_LABEL_PAPERS,
  type ProductLabelPaper,
} from "@/lib/bridge/labels";
import { countableGarment } from "@/lib/threadflo/retail-workflow";
import { number, type VoucherDocument } from "@/lib/threadflo/voucher-config";
import "./purchase-labels.css";

type Unit = {
  id: string;
  barcode: string;
  /** The short code printed on the label. */
  pieceCode: string;
  name: string;
  code: string;
  supplierCode?: string;
  colour: string;
  size: string;
};
type Printer = {
  id: string;
  display_name?: string;
  os_name?: string;
  name?: string;
  purpose?: string;
  location_id?: string;
  dpi?: number;
};
type Paper = ProductLabelPaper;
type Selection = {
  ids: string[];
  printer: string;
  layout?: LabelLayout;
  paper?: Paper;
  scopeVersion?: string;
};
type Job = {
  id: string;
  status: string;
  payload?: { fields: { barcode?: string } }[];
  printer_id?: string;
};

/** Dynamic, scannable identity, never the illustrative Figma barcode asset. */
function PieceCode({ value }: { value: string }) {
  const code = useMemo(() => getCode128Bars(value), [value]);
  return (
    <svg className="purchase-label-barcode" viewBox={`-12 0 ${code.width + 24} 52`} preserveAspectRatio="none" role="img" aria-label={`Piece code ${value}`}>
      {code.bars.map((bar, index) => <rect key={index} x={bar.x} width={bar.width} height="52" fill="currentColor" />)}
    </svg>
  );
}

export function PurchaseLabels({
  purchaseId,
  document,
  onClose,
  receiptRevision = 0,
  allReceipts = false,
}: {
  purchaseId: string;
  document: VoucherDocument;
  onClose: () => void;
  receiptRevision?: number;
  allReceipts?: boolean;
}) {
  const [units, setUnits] = useState<Unit[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [printers, setPrinters] = useState<Printer[]>([]),
    [printer, setPrinter] = useState(""),
    [paper, setPaper] = useState<Paper>("50x30"),
    [layout, setLayout] = useState<LabelLayout | null>(null),
    [reference, setReference] = useState(""),
    [scopeVersion, setScopeVersion] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [recoveryBlocked, setRecoveryBlocked] = useState(false),
    [error, setError] = useState(""),
    [job, setJob] = useState<Job | null>(null),
    [preview, setPreview] = useState(false),
    [attempt, setAttempt] = useState(0),
    [quantities, setQuantities] = useState<Record<string, string>>({});
  const identity = useRef(""),
    submitted = useRef<Selection | null>(null),
    key = `threadflo:retail-labels:${purchaseId}${allReceipts ? ":all" : receiptRevision ? `:receipt:${receiptRevision}` : ""}`;
  const groups = useMemo(() => {
    const result = new Map<
      string,
      {
        key: string;
        name: string;
        code: string;
        colour: string;
        size: string;
        units: Unit[];
      }
    >();
    for (const unit of units) {
      const groupKey = JSON.stringify([
        unit.code,
        unit.name,
        unit.supplierCode || "",
        unit.colour,
        unit.size,
      ]);
      const group = result.get(groupKey) || {
        key: groupKey,
        name: unit.name,
        code: unit.code,
        colour: unit.colour,
        size: unit.size,
        units: [],
      };
      group.units.push(unit);
      result.set(groupKey, group);
    }
    return [...result.values()].map((group) => ({
      ...group,
      units: group.units.sort((a, b) => a.barcode.localeCompare(b.barcode)),
    }));
  }, [units]);
  const articles = useMemo(() => {
    const result = new Map<string, typeof groups>();
    for (const group of groups) {
      const key = JSON.stringify([group.units[0].supplierCode, group.code, group.name]);
      const variants = result.get(key) || [];
      variants.push(group);
      result.set(key, variants);
    }
    return Array.from(result, ([key, variants]) => ({
      key, variants,
      title: variants[0].units[0].supplierCode || variants[0].code || variants[0].name,
      count: variants.reduce((sum, variant) => sum + variant.units.length, 0),
    }));
  }, [groups]);
  const garments = document.lines.filter(line => countableGarment(line.unit));
  const received = garments.reduce((sum, line) => sum + number(line.receivedQty ?? line.qty), 0);
  const pending = garments.reduce((sum, line) => sum + Math.max(0, number(line.qty) - number(line.receivedQty ?? line.qty)), 0);
  useEffect(() => {
    const abort = new AbortController();
    let live = true;
    setLoading(true);
    setError("");
    setRecoveryBlocked(false);
    identity.current = "";
    submitted.current = null;
    let retainedVersion = "";
    try {
      const pending = JSON.parse(localStorage.getItem(key) || "null");
      if (pending && allReceipts) {
        if (!/^[a-f0-9]{64}$/.test(pending.selection?.scopeVersion || ""))
          throw Error("Invalid print recovery scope");
        if (!pending.job) retainedVersion = pending.selection.scopeVersion;
      }
    } catch {
      setRecoveryBlocked(true);
      setError(
        "Print recovery could not be read. Check the original job and output in Bridge before starting another print request.",
      );
      setLoading(false);
      return () => abort.abort();
    }
    void Promise.all([
      fetch(
        `/api/retail/purchase-labels?purchase=${purchaseId}&receiptRevision=${receiptRevision}${allReceipts ? `&scope=all${retainedVersion ? `&scopeVersion=${retainedVersion}` : ""}` : ""}`,
        { cache: "no-store", signal: abort.signal },
      ),
      fetch("/api/bridge/printers", {
        cache: "no-store",
        signal: abort.signal,
      }),
    ])
      .then(async ([u, p]) => {
        const body = await u.json(),
          devices = await p.json();
        if (!u.ok) throw Error(body.error || "Could not load labels.");
        if (!p.ok) throw Error(devices.error || "Could not load printers.");
        if (!live) return;
        const rows: Unit[] = body.units || [],
          choices: Printer[] = (devices.printers || devices || []).filter(
            (row: Printer) =>
              row.purpose === "labels" &&
              (!row.location_id || row.location_id === body.locationId),
          );
        if (allReceipts && !/^[a-f0-9]{64}$/.test(body.scopeVersion || ""))
          throw Error(
            "The remaining issued identities could not be verified. Reload before printing.",
          );
        setScopeVersion(body.scopeVersion || "");
        setJob(body.job || null);
        setUnits(rows);
        setLayout(body.layout);
        setPaper(body.paper || "50x30");
        setReference(body.reference || "");
        setPrinters(choices);
        setSelected(rows.map((row) => row.id));
        setQuantities({});
        setPrinter(choices[0]?.id || "");
        if (body.job) {
          setJob(body.job);
          const barcodes = new Set(
            body.job.payload?.map(
              (row: { fields: { barcode: string } }) => row.fields.barcode,
            ) || [],
          );
          if (barcodes.size)
            setSelected(
              rows
                .filter((row) => barcodes.has(row.barcode))
                .map((row) => row.id),
            );
        }
        try {
          const pending = JSON.parse(localStorage.getItem(key) || "null");
          if (
            pending &&
            allReceipts &&
            pending.job &&
            pending.selection?.scopeVersion !== body.scopeVersion
          ) {
            // Only an acknowledged old job can be left behind when the eligible
            // stock changes. An unresolved request always keeps its exact scope.
            localStorage.removeItem(key);
          } else if (pending) {
            if (
              typeof pending.id !== "string" ||
              !Array.isArray(pending.selection?.ids) ||
              typeof pending.selection.printer !== "string"
            )
              throw Error("Invalid print recovery");
            identity.current = pending.id;
            submitted.current = pending.selection;
            setSelected(pending.selection.ids);
            setPrinter(pending.selection.printer);
            if (pending.selection.paper) setPaper(pending.selection.paper);
            if (pending.selection.layout) setLayout(pending.selection.layout);
            if (pending.job && !body.job) setJob(pending.job);
          }
        } catch {
          setRecoveryBlocked(true);
          setError(
            "Print recovery could not be read. Check the original job and output in Bridge before starting another print request.",
          );
        }
      })
      .catch((failure) => {
        if (live) setError(failure.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      abort.abort();
    };
  }, [purchaseId, key, receiptRevision, allReceipts, attempt]);
  const quantity = (group: (typeof groups)[number]) =>
    quantities[group.key] ??
    String(group.units.filter((unit) => selected.includes(unit.id)).length);
  const valid = groups.every(
    (group) =>
      /^\d+$/.test(quantity(group)) &&
      Number(quantity(group)) <= group.units.length,
  );
  function change(group: (typeof groups)[number], value: string) {
    setQuantities((current) => ({ ...current, [group.key]: value }));
    if (/^\d+$/.test(value) && Number(value) <= group.units.length)
      setSelected((current) => [
        ...current.filter((id) => !group.units.some((unit) => unit.id === id)),
        ...group.units.slice(0, Number(value)).map((unit) => unit.id),
      ]);
  }
  async function print() {
    if (busy || recoveryBlocked || !valid || !selected.length || !layout)
      return;
    setBusy(true);
    setError("");
    try {
      if (allReceipts && !/^[a-f0-9]{64}$/.test(scopeVersion))
        throw Error("Reload the remaining issued identities before printing.");
      if (!identity.current) identity.current = crypto.randomUUID();
      if (!submitted.current)
        submitted.current = {
          ids: selected,
          printer,
          layout,
          paper,
          ...(allReceipts ? { scopeVersion } : {}),
        };
      localStorage.setItem(
        key,
        JSON.stringify({
          id: identity.current,
          selection: submitted.current,
          job,
        }),
      );
      const response = await fetch("/api/retail/purchase-labels", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            purchaseId,
            receiptRevision,
            ...(allReceipts
              ? { scope: "all", scopeVersion: submitted.current.scopeVersion }
              : {}),
            requestId: identity.current,
            unitIds: submitted.current.ids,
            printerId: submitted.current.printer || undefined,
            expectedLayout: submitted.current.layout,
            productLabelPaper: submitted.current.paper,
            confirm: true,
          }),
        }),
        body = await response.json();
      if (!response.ok) {
        // This explicit pre-insert rejection is safe to review afresh. An uncertain
        // network/409/503 response otherwise retains the exact original intent.
        if (
          [400, 403, 404, 422].includes(response.status) ||
          body.code === "label_layout_changed"
        ) {
          submitted.current = null;
          identity.current = "";
          localStorage.removeItem(key);
          if (body.code === "label_layout_changed") {
            setPreview(false);
            setAttempt((value) => value + 1);
          }
        }
        throw Error(
          body.error ||
            "Printing was not confirmed. Check the original request before retrying.",
        );
      }
      setJob(body.job);
      localStorage.setItem(
        key,
        JSON.stringify({
          id: identity.current,
          selection: submitted.current,
          job: body.job,
        }),
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Check this job before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  const title = preview && !job ? "Label preview" : "Print labels";
  const fits =
    !layout ||
    units
      .filter((unit) => selected.includes(unit.id))
      .every((unit) =>
        labelIdentityFits(
          layout,
          { barcode: unit.barcode, piece_code: unit.pieceCode },
          printers.find((choice) => choice.id === printer)?.dpi || 203,
        ),
      );
  return (
    <ProductionFlow label={title} onClose={onClose} locked={busy}>
      <TaskHeader
        title={title}
        context={preview || job ? [reference, `${selected.length} labels`].filter(Boolean).join(" · ") : undefined}
        onBack={() => (preview && !job ? setPreview(false) : onClose())}
        backDisabled={busy}
        backLabel={
          preview && !job ? "Back to label quantities" : "Back to purchase"
        }
      />
      <div
        className={`purchase-labels-content${preview ? " is-preview" : job ? "" : " is-selection"}`}
        data-figma-node={preview ? "2387:7640" : pending ? "2947:26823" : "2931:22752"}
      >
        {loading ? <p role="status">Loading issued barcodes…</p> : null}
        {error ? (
          <p className="retail-error" role="alert">
            {error}
          </p>
        ) : null}
        {job ? (
          <>
            <h2>
              {job.status === "completed"
                ? "Submitted to printer"
                : job.status === "queued"
                  ? "Labels queued"
                  : job.status.replaceAll("_", " ")}
            </h2>
            <p>
              Check the queue and actual output in Threadflo Bridge before
              authorising a reprint. Reprints retain these barcodes.
            </p>
          </>
        ) : (
          <>
            {!loading && !preview && <>
              <small>{[document.h.supplier_name, document.h.bill_no || reference].filter(Boolean).join(" · ")}</small>
              <h2>{units.length} {units.length === received ? "received" : "available"} {units.length === 1 ? "piece" : "pieces"}</h2>
              <p>One permanent barcode for each received piece.</p>
              <div className="purchase-label-articles">
                {articles.map(article => {
                  const sizes = new Map<string, number>();
                  for (const variant of article.variants) {
                    if (variant.size) sizes.set(variant.size, (sizes.get(variant.size) || 0) + variant.units.length);
                  }
                  const sizesLabel = [...sizes].map(([size, count]) => `${size} ${count}`).join(", ");
                  const chosen = article.variants.reduce((sum, variant) => sum + variant.units.filter(unit => selected.includes(unit.id)).length, 0);
                  return <details key={article.key} className="purchase-label-article">
                    <summary aria-label={`Edit label quantities for ${article.title}`}>
                      <span><strong>{article.title}</strong>
                        <small>{article.count} {article.count === 1 ? "piece" : "pieces"}{sizesLabel && ` · ${sizesLabel}`}</small>
                      </span><span>{chosen}</span>
                    </summary>
                    {article.variants.map(group => (
                      <EditableField key={group.key} label={[group.name, group.colour, group.size].filter(Boolean).join(" · ")}>
                        <input aria-label={`Label quantity ${group.name} ${group.colour || ""} ${group.size || ""}`.trim()}
                          type="text" inputMode="numeric" value={quantity(group)} disabled={Boolean(submitted.current)}
                          onChange={event => change(group, event.target.value)} />
                        {(!/^\d+$/.test(quantity(group)) || Number(quantity(group)) > group.units.length) && (
                          <small role="alert">Choose 0–{group.units.length} labels for these issued pieces.</small>
                        )}
                      </EditableField>
                    ))}
                  </details>;
                })}
              </div>
              {pending > 0 && <p>{pending} pending {pending === 1 ? "piece will" : "pieces will"} be labelled when received.</p>}
            </>}
            {preview && groups.map(group => {
              const chosen = group.units.filter(unit => selected.includes(unit.id));
              if (!chosen.length) return null;
              return <article className="purchase-label-card" key={group.key}>
                <strong>{[group.name, [group.colour, group.size].filter(Boolean).join(" / ")].filter(Boolean).join(" · ")}</strong>
                <small>{group.code || "Item code not set"}</small>
                <div className="purchase-label-quantity"><span>Quantity</span><span>{chosen.length}</span></div>
                <details>
                  <summary aria-label={`Inspect ${chosen.length} unique piece labels for ${group.name} ${group.colour} ${group.size}`}>
                    <PieceCode value={chosen[0].pieceCode} />
                  </summary>
                  {chosen.map(unit => <p key={unit.id}>{unit.pieceCode}</p>)}
                </details>
              </article>;
            })}
            {!loading && !units.length ? (
              <p>
                No available issued piece barcodes in this receipt. Existing
                labels and authorised reprints stay available through Bridge.
              </p>
            ) : null}
            {!preview ? (
              <label className="purchase-label-printer"><small>Printer</small>
                <select
                  aria-label="Printer / size"
                  disabled={Boolean(submitted.current)}
                  value={printer ? `${printer}:${paper}` : ""}
                  onChange={(event) => {
                    const [id, size] = event.target.value.split(":");
                    setPrinter(id);
                    if (size) {
                      setPaper(size as Paper);
                      setLayout(productLabelV1(size as Paper));
                    }
                  }}
                >
                  <option value="">Select printer and label size</option>
                  {printers.flatMap((choice) =>
                    PRODUCT_LABEL_PAPERS.map((size) => (
                      <option
                        key={`${choice.id}:${size}`}
                        value={`${choice.id}:${size}`}
                      >
                        {choice.display_name ||
                          choice.os_name ||
                          choice.name ||
                          "Label printer"}
                        {` · ${size.replace("x", " × ")} mm`}
                      </option>
                    )),
                  )}
                </select>
              </label>
            ) : null}
            {!preview && !loading && <small>Labels carry the piece’s own barcode and no price.</small>}
            {!preview && layout && selected.length ? (
              <details className="purchase-label-paper">
                <summary>
                  Paper layout · {layout.widthMm} × {layout.heightMm} mm
                </summary>
                <p>
                  Each piece keeps its own barcode. Preview shows the first
                  selected piece.
                </p>
                {(() => {
                  const unit = units.find((row) => selected.includes(row.id));
                  return unit ? (
                    <LabelPreview
                      {...layout}
                      fields={fitLabelText(layout, {
                        barcode: unit.barcode,
                        piece_code: unit.pieceCode,
                        item_name: unit.name,
                        item_code: unit.code,
                        sku: unit.code,
                        colour: unit.colour,
                        size: unit.size,
                      })}
                      maxWidth={310}
                      maxHeight={220}
                    />
                  ) : null;
                })()}
              </details>
            ) : null}
            {!loading && !printers.length ? (
              <p>
                Set up a label printer for this receipt location in Threadflo
                Bridge. The purchase is already saved.
              </p>
            ) : null}
            {!fits ? (
              <p role="alert">
                The piece barcode cannot be printed clearly on this paper. Choose
                wider paper in Printer / size. Load that paper before printing.
              </p>
            ) : null}
            {!loading && error && !recoveryBlocked && !submitted.current ? (
              <Button
                variant="navigation"
                onClick={() => setAttempt((value) => value + 1)}
              >
                Reload labels and printers
              </Button>
            ) : null}
          </>
        )}
      </div>
      <PrimaryActionBar flow>
        {job ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
          <Button
            variant="primary"
            loading={busy}
            disabled={
              loading ||
              recoveryBlocked ||
              !valid ||
              !selected.length ||
              !layout ||
              (preview && (!printer || !fits))
            }
            onClick={() => (preview ? void print() : setPreview(true))}
          >
            {preview
              ? submitted.current
                ? "Check / retry same request"
                : "Print labels"
              : `Print ${selected.length} ${selected.length === 1 ? "label" : "labels"}`}
          </Button>
          {!preview && <Button variant="secondary" disabled={busy} onClick={onClose}>Print later</Button>}
          </>
        )}
      </PrimaryActionBar>
    </ProductionFlow>
  );
}
