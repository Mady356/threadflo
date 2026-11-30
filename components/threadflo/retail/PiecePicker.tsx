"use client";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Sheet, Button } from "../ui";
import { stagePiece, type RetailPiece } from "@/lib/threadflo/retail-workflow";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import { ColourChoices } from "./ColourChoices";
import { pieceMatchesRequested } from "@/lib/threadflo/sales-variant";
import { loadSalePieces } from "@/lib/threadflo/sales-piece-source";
export function PiecePicker({
  line,
  entity,
  location,
  existing,
  initialPiece,
  onSelect,
  onClose,
  onScan,
}: {
  line: VoucherLine;
  entity: string;
  location: string;
  existing: VoucherLine[];
  initialPiece?: RetailPiece;
  onSelect: (line: VoucherLine) => void;
  onClose: () => void;
  onScan?: () => void;
}) {
  const [pieces, setPieces] = useState<RetailPiece[]>([]),
    [selected, setSelected] = useState<RetailPiece | null>(
      initialPiece || null,
    ),
    [loading, setLoading] = useState(!initialPiece),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [more, setMore] = useState(false),
    [cursor, setCursor] = useState<{
      after: string;
      snapshot: string;
      fulfilmentRevision: number;
    } | null>(null);
  const verifyLabel = useWorkspaceBootstrap().data?.sourceMigrationEnabled === true;
  const [attachedCode, setAttachedCode] = useState(initialPiece?.barcode || "");
  function labelMatches(piece: RetailPiece) {
    if (!verifyLabel || !piece.serialized || (piece.barcode && attachedCode.trim() === piece.barcode)) return true;
    setError("Scan or enter the code from the label attached to the actual garment.");
    return false;
  }
  const pageRequest = useRef<AbortController | null>(null),
    livePage = useRef(true),
    pageLock = useRef(false);
  const productId = line.pid,
    sourceSalesOrderId = line.sourceSalesOrderId,
    sourceSalesOrderLineId = line.sourceSalesOrderLineId,
    sourceSalesOrderRevision = line.sourceSalesOrderRevision;
  useEffect(() => {
    let live = true;
    livePage.current = true;
    const controller = new AbortController();
    setLoading(true);
    setPieces([]);
    setCursor(null);
    setError("");
    void loadSalePieces(
      {
        pid: productId,
        sourceSalesOrderId,
        sourceSalesOrderLineId,
        sourceSalesOrderRevision,
      },
      entity,
      location,
      { signal: controller.signal },
    )
      .then((b) => {
        if (live) {
          setPieces(b.pieces);
          setMore(b.hasMore);
          setCursor(
            "next" in b &&
              b.next &&
              "snapshot" in b &&
              typeof b.snapshot === "string" &&
              "fulfilmentRevision" in b
              ? {
                  after: b.next,
                  snapshot: b.snapshot,
                  fulfilmentRevision: b.fulfilmentRevision,
                }
              : null,
          );
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      livePage.current = false;
      controller.abort();
      pageRequest.current?.abort();
    };
  }, [
    entity,
    location,
    productId,
    sourceSalesOrderId,
    sourceSalesOrderLineId,
    sourceSalesOrderRevision,
    attempt,
  ]);
  async function loadMore() {
    if (!cursor || loading || pageLock.current) return;
    pageLock.current = true;
    const controller = new AbortController();
    pageRequest.current = controller;
    setLoading(true);
    setError("");
    try {
      const next = await loadSalePieces(line, entity, location, {
        ...cursor,
        signal: controller.signal,
      });
      if (!livePage.current || controller.signal.aborted) return;
      if (
        !("snapshot" in next) ||
        next.snapshot !== cursor.snapshot ||
        !("fulfilmentRevision" in next) ||
        next.fulfilmentRevision !== cursor.fulfilmentRevision ||
        next.pieces.some((p) => pieces.some((old) => old.id === p.id))
      )
        throw Error(
          "Original stock changed between pages. Check availability again before selecting.",
        );
      setPieces([...pieces, ...next.pieces]);
      setMore(next.hasMore);
      setCursor(
        next.next
          ? {
              after: next.next,
              snapshot: next.snapshot,
              fulfilmentRevision: next.fulfilmentRevision,
            }
          : null,
      );
    } catch (e) {
      if (livePage.current && !controller.signal.aborted)
        setError((e as Error).message);
    } finally {
      pageLock.current = false;
      if (livePage.current && !controller.signal.aborted) setLoading(false);
    }
  }
  function choose(piece: RetailPiece, colour?: string) {
    try {
      if (!labelMatches(piece)) return;
      if (Number(line.qty) > piece.quantity && !piece.serialized)
        throw Error(
          "This lot has less stock. Adjust the cart quantity or choose another lot.",
        );
      onSelect(
        stagePiece(
          line,
          piece,
          existing.filter((l) => l.id !== line.id),
          colour,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Select the exact piece.");
    }
  }
  return (
    <Sheet
      title={
        selected?.serialized && !selected.colour
          ? "Choose colour"
          : "Select piece or lot"
      }
      onClose={onClose}
    >
      <div className="retail-form">
        <strong>{line.name}</strong>
        {error ? (
          <p role="alert" className="retail-error">
            {error}
            <Button onClick={() => setAttempt((n) => n + 1)}>
              Check availability
            </Button>
          </p>
        ) : null}
        {selected?.serialized && !selected.colour ? (
          <>
            <small className="retail-muted">{selected.barcode}</small>
            <ColourChoices
              product={line.pid}
              entity={entity}
              select={(colour) => choose(selected, colour)}
            />
            <Button onClick={() => setSelected(null)}>
              Choose another piece
            </Button>
          </>
        ) : (
          <>
            {loading ? <p role="status">Checking pieces…</p> : null}
            {onScan ? (
              <Button onClick={onScan}>Scan exact barcode</Button>
            ) : null}
            {verifyLabel && <label>Code on the attached garment label
              <input aria-label="Attached garment label code" value={attachedCode} onChange={event => { setAttachedCode(event.target.value); setError(""); }} />
            </label>}
            {cursor ? (
              <Button
                disabled={loading || Boolean(error)}
                onClick={() => void loadMore()}
              >
                Load more eligible pieces
              </Button>
            ) : more ? (
              <p className="retail-muted">
                Showing the first 100 pieces. Scan a barcode to choose another.
              </p>
            ) : null}
            {!loading && !pieces.length && !error ? (
              <p>No saleable pieces at this location.</p>
            ) : null}
            {pieces.map((piece) => (
              <button
                className="retail-row"
                key={piece.id}
                disabled={
                  loading ||
                  Boolean(error) ||
                  piece.quantity -
                    existing
                      .filter((l) => l.id !== line.id && l.stockId === piece.id)
                      .reduce((n, l) => n + Number(l.qty), 0) <
                    (piece.serialized ? 1 : Number(line.qty)) ||
                  !pieceMatchesRequested(
                    line,
                    piece,
                    piece.serialized && !piece.colour
                      ? String(line.requestedColour || "")
                      : undefined,
                  ) ||
                  existing.some(
                    (l) =>
                      l.id !== line.id &&
                      piece.serialized &&
                      (l.stockId === piece.id ||
                        l.stockBarcode === piece.barcode),
                  )
                }
                onClick={() => {
                  if (!labelMatches(piece)) return;
                  if (piece.serialized && !piece.colour) setSelected(piece);
                  else choose(piece);
                }}
              >
                <span>
                  <strong>
                    {piece.barcode || `Lot · ${piece.id.slice(-8)}`}
                  </strong>
                  <small>
                    {[
                      piece.colour,
                      piece.size,
                      `${piece.quantity} ${piece.unit}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                <ChevronRight size={18} />
              </button>
            ))}
          </>
        )}
      </div>
    </Sheet>
  );
}
