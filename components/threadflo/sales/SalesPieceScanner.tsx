"use client";

import type { ComponentProps } from "react";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { RetailPiece } from "@/lib/threadflo/retail-workflow";
import type { CatalogueItem } from "./useSalesCatalogue";
import { Code128Svg } from "@/components/os/ProductPassportLabel";
import { Button, EditableField } from "../ui";
import { FullScreenTask } from "../FullScreenTask";

const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (m) => m.ProductCodeScannerDialog,
  ),
);

export type SalesLabelMatch = {
  value: string;
  item: CatalogueItem;
  piece?: RetailPiece & { productId: string };
};

function matchText({ item, piece }: SalesLabelMatch) {
  return [
    piece?.barcode,
    item.line.code || item.line.name,
    piece?.size && "Size " + piece.size,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function SalesPieceScanner({
  find,
  add,
  close,
}: {
  find: (value: string) => Promise<SalesLabelMatch | null>;
  add: (match: SalesLabelMatch) => boolean;
  close: () => void;
}) {
  const [match, setMatch] = useState<SalesLabelMatch | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useRef(0),
    committing = useRef(false);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  function clear() {
    generation.current++;
    setMatch(null);
    setNotice("");
  }
  async function review(value: string) {
    if (committing.current) return false;
    clear();
    const version = generation.current;
    const found = await find(value);
    if (version !== generation.current || !found) return false;
    setMatch(found);
    return true;
  }
  async function confirm() {
    if (!match || committing.current) return;
    committing.current = true;
    setBusy(true);
    const version = ++generation.current;
    try {
      const fresh = await find(match.value);
      if (version !== generation.current) return;
      if (
        !fresh ||
        fresh.item.product.id !== match.item.product.id ||
        fresh.piece?.id !== match.piece?.id ||
        fresh.piece?.revision !== match.piece?.revision
      )
        throw Error("This label changed. Find the piece again.");
      if (!add(fresh))
        throw Error("Review this item in the catalogue before adding it.");
      setNotice("Added " + matchText(fresh));
    } catch (error) {
      if (version === generation.current)
        setNotice(
          error instanceof Error
            ? error.message
            : "Could not add the piece. Find it again.",
        );
    } finally {
      committing.current = false;
      if (version === generation.current) {
        setMatch(null);
        setBusy(false);
      }
    }
  }
  const render: NonNullable<
    ComponentProps<typeof Scanner>["renderPresentation"]
  > = ({
    cameraArea,
    cameraIdle,
    startCamera,
    status,
    manualCode,
    setManualCode,
    lookup,
  }) => (
    <FullScreenTask
      title="Scan piece"
      context="Use the permanent label on the piece"
      onBack={close}
      node="2956:28109"
      className="sales-piece-scanner"
      footer={
        <Button variant="primary" onClick={close}>
          Done scanning
        </Button>
      }
    >
      <section className="sales-scanner-card">
        <h2>Camera</h2>
        {cameraIdle ? (
          <>
            {match?.piece?.barcode && /^[ -~]+$/.test(match.piece.barcode) ? (
              <figure className="sales-scanner-matched-label">
                <figcaption>Matched label</figcaption>
                <Code128Svg value={match.piece.barcode} height={40} />
              </figure>
            ) : <small>Camera preview</small>}
            <Button
              className="sales-scanner-camera-start"
              onClick={() => void startCamera()}
            >
              Start camera
            </Button>
          </>
        ) : (
          cameraArea
        )}
      </section>
      <p className="sales-scanner-notice" role="status">
        {match ? "Matched " + matchText(match) : notice || status}
      </p>
      <section className="sales-scanner-card">
        <EditableField label="Type permanent ID instead">
          <input
            aria-label="Type permanent ID instead"
            autoComplete="off"
            value={match?.value ?? manualCode}
            disabled={busy}
            onChange={(event) => {
              clear();
              setManualCode(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (match) void confirm();
                else void lookup();
              }
            }}
          />
        </EditableField>
        <Button
          disabled={busy || (!match && !manualCode.trim())}
          onClick={() => (match ? void confirm() : void lookup())}
        >
          {busy
            ? "Checking…"
            : match
              ? match.piece
                ? "Add piece"
                : "Add item"
              : "Find label"}
        </Button>
      </section>
      <button className="sales-scanner-back" onClick={close}>
        Back to catalogue
      </button>
    </FullScreenTask>
  );
  return (
    <Scanner
      open
      reviewOnly
      onClose={close}
      onScanValue={review}
      renderPresentation={render}
    />
  );
}
