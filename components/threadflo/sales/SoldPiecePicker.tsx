"use client";
import { sameLabel } from "@/lib/scanner/identity";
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
  accountContext = false,
  close,
  add,
}: {
  record: VisitRecord;
  lines: SourceLine[];
  locked: boolean;
  accountContext?: boolean;
  close: () => void;
  add: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState(""),
    [scanning, setScanning] = useState(false);
  const [marked, setMarked] = useState<string[]>([]);
  const selected = lines.filter((line) => marked.includes(line.id));
  const value = selectedReturnValue(
    record,
    selected.map((line) => [line.id, { quantity: 1 }]),
  );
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
  const first = lines[0]?.snapshot;
  const sameProduct = (line: SourceLine) =>
    Boolean(
      first &&
      line.snapshot.pid === first.pid &&
      line.snapshot.name === first.name &&
      !line.snapshot.serviceOnly,
    );
  const singleProduct = first && lines.every(sameProduct);
  const soldQuantity = singleProduct
    ? record.lines
        ?.filter(sameProduct)
        .reduce((n, line) => n + line.quantity, 0)
    : undefined;
  const search = (
    <SearchInput
      value={query}
      onChange={setQuery}
      placeholder="Search or scan sold piece"
      onScan={() => setScanning(true)}
      scanLabel="Scan sold piece"
    />
  );
  return (
    <FullScreenTask
      title={accountContext || !selected.length ? "Return goods" : "Select return pieces"}
      context={[record.invoice_number, record.document.document.h.customer_name]
        .filter(Boolean)
        .join(" · ")}
      node={accountContext ? "2967:39261" : selected.length ? "2960:32991" : "2959:29539"}
      className={
        "checkout-native-task sold-piece-picker" +
        (accountContext ? " more-account-task" : "")
      }
      onBack={close}
      footer={
        <>
          <Button
            variant="primary"
            disabled={locked || !selected.length || Boolean(value.issue)}
            onClick={() => add(selected.map((line) => line.id))}
          >
            {accountContext
              ? selected.length > 1
                ? "Add selected pieces"
                : "Add selected piece"
              : "Add selected items"}
          </Button>
          <Button onClick={close}>Cancel</Button>
        </>
      }
    >
      {!accountContext && search}
      <h2>
        {accountContext && singleProduct && soldQuantity
          ? first.name + " · " + soldQuantity + " sold"
          : "Items on invoice"}
      </h2>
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
              detail={(accountContext
                ? [
                    !singleProduct && snapshot.name,
                    variant,
                    money(line.total),
                    "original sold piece",
                  ]
                : [snapshot.name, variant, "sold " + money(line.total)]
              )
                .filter(Boolean)
                .join(" · ")}
            />
            {!accountContext && selected.length > 0 && (
              <span className="tf-directory-value">1 pc</span>
            )}
          </button>
        );
      })}
      {!visible.length && (
        <p role="status">No matching sold piece on this invoice.</p>
      )}
      {accountContext ? (
        <>
          <p className="checkout-note">
            Only the selected original{" "}
            {selected.length > 1 ? "pieces are" : "piece is"} returned. Service
            charges use amount correction.
          </p>
          <details className="sold-piece-search">
            <summary>Search or scan</summary>
            {search}
          </details>
        </>
      ) : !selected.length ? (
        <p className="checkout-note">Select the physical piece being returned. Only eligible pieces from this invoice can be returned.</p>
      ) : (
        <div className="tf-review-value">
          <span>Selected</span>
          <span>
            {selected.length} {selected.length === 1 ? "pc" : "pcs"} ·{" "}
            {value.issue ? "Value unavailable" : money(value.amount)}
          </span>
        </div>
      )}
      {value.issue && <p role="alert">{value.issue}</p>}
      {scanning && (
        <Scanner
          open
          title="Scan sold piece"
          manualPlaceholder="Type the permanent piece ID"
          onClose={() => setScanning(false)}
          onScanValue={async (value) => {
            setQuery(value);
            const matches=lines.filter(line=>sameLabel(line.snapshot.stockBarcode,value));
            if(matches.length>1)return {kind:"ambiguous" as const,title:"Several sold pieces match",detail:"Select the exact original line."};
            const match=matches[0];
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
