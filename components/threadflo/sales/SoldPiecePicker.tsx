"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { selectedReturnValue } from "@/lib/threadflo/sales-return-value";
import { FullScreenTask } from "../FullScreenTask";
import { Button, RecordIdentity, SearchInput, money } from "../ui";

const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (m) => m.ProductCodeScannerDialog,
  ),
);
type SourceLine = NonNullable<VisitRecord["lines"]>[number];

export function SoldPiecePicker({
  record,
  lines,
  locked,
  close,
  add,
}: {
  record: VisitRecord;
  lines: SourceLine[];
  locked: boolean;
  close: () => void;
  add: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState(""),
    [scanning, setScanning] = useState(false);
  const [marked, setMarked] = useState<string[]>([]);
  const selected = lines.filter((line) => marked.includes(line.id));
  const value = selectedReturnValue(record, selected.map(line => [line.id, {quantity:1}]));
  const visible = lines.filter(({ snapshot }) =>
    [
      snapshot.stockBarcode,
      snapshot.code,
      snapshot.name,
      snapshot.pieceColour,
      snapshot.pieceSize,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <FullScreenTask
      title="Select return pieces"
      context={[record.invoice_number, record.document.document.h.customer_name]
        .filter(Boolean)
        .join(" · ")}
      node="2960:32991"
      className="checkout-native-task sold-piece-picker"
      onBack={close}
      footer={
        <>
          <Button
            variant="primary"
            disabled={locked || !selected.length || Boolean(value.issue)}
            onClick={() => add(selected.map((line) => line.id))}
          >
            Add selected items
          </Button>
          <Button onClick={close}>Cancel</Button>
        </>
      }
    >
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder="Search or scan sold piece"
        onScan={() => setScanning(true)}
        scanLabel="Scan sold piece"
      />
      <h2>Items on invoice</h2>
      {visible.map((line) => {
        const { snapshot } = line,
          checked = marked.includes(line.id);
        const variant = [snapshot.pieceColour, snapshot.pieceSize]
          .filter(Boolean)
          .join(" / ");
        return (
          <button
            type="button"
            className="tf-directory-row"
            key={line.id}
            aria-pressed={checked}
            disabled={locked}
            onClick={() =>
              setMarked((old) =>
                old.includes(line.id)
                  ? old.filter((id) => id !== line.id)
                  : [...old, line.id],
              )
            }
          >
            <span aria-hidden="true" className="checkout-choice-dot" />
            <RecordIdentity
              name={String(snapshot.stockBarcode)}
              detail={[snapshot.name, variant, "sold " + money(line.total)]
                .filter(Boolean)
                .join(" · ")}
            />
            <span className="tf-directory-value">1 pc</span>
          </button>
        );
      })}
      {!visible.length && (
        <p role="status">No matching sold piece on this invoice.</p>
      )}
      <div className="tf-review-value">
        <span>Selected</span>
        <span>
          {selected.length} {selected.length === 1 ? "pc" : "pcs"} ·{" "}
          {value.issue ? "Value unavailable" : money(value.amount)}
        </span>
      </div>
      {value.issue && <p role="alert">{value.issue}</p>}
      {scanning && (
        <Scanner
          open
          title="Scan sold piece"
          manualPlaceholder="Type the permanent piece ID"
          onClose={() => setScanning(false)}
          onScanValue={async (value) => {
            const code = value.trim();
            setQuery(code);
            const match = lines.find(
              (line) =>
                String(line.snapshot.stockBarcode).toLowerCase() ===
                code.toLowerCase(),
            );
            if (match && !locked)
              setMarked((old) =>
                old.includes(match.id) ? old : [...old, match.id],
              );
            setScanning(false);
            return true;
          }}
        />
      )}
    </FullScreenTask>
  );
}
