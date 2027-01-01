"use client";
import { useRef } from "react";
import {
  ProductCodeScannerDialog,
  resolutionPanel,
  type ScanPanel,
} from "@/components/os/ProductCodeScannerDialog";
import { lookupLabel, type ScanRecord } from "@/lib/scanner/identity";
import {
  loadSalePieces,
  loadSelectedSalePiece,
} from "@/lib/threadflo/sales-piece-source";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import { ScannerDraftSaveUnconfirmed } from "@/lib/threadflo/sales-visit-recovery";
import type { RetailPiece } from "@/lib/threadflo/retail-workflow";

type Props = {
  entity: string;
  location: string;
  lines: VoucherLine[];
  target?: VoucherLine;
  close: () => void;
  savedLines: VoucherLine[];
  checkSaved: (
    stockId: string,
    retry: boolean,
  ) => Promise<"saved" | "retryable" | "unconfirmed">;
  add: (
    productId: string,
    piece: RetailPiece,
    colour: string,
    signal: AbortSignal,
  ) => Promise<void>;
  /** Find from a photo, for a business that has it: takes the picture the camera shows, or null when it shows none. */
  photo?: (picture: string | null) => void;
};
const denied = (record: ScanRecord, reason: string): ScanPanel => ({
  kind: "ineligible",
  eyebrow: "Not available for this sale",
  title: record.name,
  detail: record.code,
  meta: reason,
});
export function SalesPieceScanner(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const { entity, location, target, savedLines } = props;
  const savedStock = savedLines.filter(
    (line) => !line.reference && !line.service,
  );
  const count = savedStock.reduce(
    (total, line) => total + Number(line.qty || 0),
    0,
  );
  const countText = count + " " + (count === 1 ? "piece" : "pieces");
  const duplicate = (piece: RetailPiece) =>
    piece.serialized &&
    latest.current.lines.some(
      (l) =>
        l.stockId === piece.id ||
        (Boolean(piece.barcode) && l.stockBarcode === piece.barcode),
    );
  function recovery(
    piece: RetailPiece,
    message: string,
    retry = false,
  ): ScanPanel {
    return {
      kind: "save_problem",
      title: "Check saved draft",
      detail: piece.barcode || piece.id,
      meta: message,
      actions: [
        {
          label: retry ? "Retry draft save" : "Check saved result",
          run: async () => {
            try {
              const status = await latest.current.checkSaved(piece.id, retry);
              if (status === "saved")
                return {
                  kind: "added",
                  title: "Added",
                  detail: piece.barcode || piece.id,
                };
              return recovery(
                piece,
                status === "retryable"
                  ? "The saved draft does not contain this change."
                  : "The save is still unconfirmed. Check your connection or return to the draft.",
                status === "retryable",
              );
            } catch (e) {
              return recovery(
                piece,
                e instanceof Error
                  ? e.message
                  : "Could not check the saved draft.",
              );
            }
          },
        },
      ],
    };
  }
  const already = (p: RetailPiece): ScanPanel =>
    latest.current.savedLines.some((l) => l.stockId === p.id)
      ? {
          kind: "duplicate",
          title: "Already in sale",
          detail: p.barcode || p.id,
          meta: "The draft quantity is unchanged.",
        }
      : recovery(
          p,
          "This piece is staged on this device. Check its saved result.",
        );
  const load = (productId: string, signal: AbortSignal, barcode?: string) =>
    loadSalePieces(target || { pid: productId }, entity, location, {
      signal,
      barcode,
    });
  function confirm(record: ScanRecord, piece: RetailPiece): ScanPanel {
    if (duplicate(piece)) return already(piece);
    let colour = "";
    return {
      kind: "match",
      eyebrow: piece.serialized ? "Piece found" : "Stock lot selected",
      title: record.name,
      detail: [
        piece.serialized ? "Piece" : "Stock lot",
        piece.barcode || piece.id,
        piece.size && "Size " + piece.size,
      ]
        .filter(Boolean)
        .join(" · "),
      itemCode: record.itemCode,
      meta: record.location && "Available · " + record.location,
      colour:
        piece.serialized && !piece.colour
          ? {
              value: "",
              set: (v) => {
                colour = v.trim();
              },
            }
          : undefined,
      actions: [
        {
          label: "Add to sale",
          run: async (signal) => {
            if (duplicate(piece)) return already(piece);
            const found = await lookupLabel(
              "sales",
              entity,
              record.code,
              signal,
              location,
            );
            if (
              found.kind !== "match" ||
              found.record.id !== record.id ||
              found.record.productId !== record.productId
            )
              return denied(
                record,
                "This label changed. Check the item again.",
              );
            if (found.record.reason && !target?.sourceSalesOrderId)
              return denied(found.record, found.record.reason);
            const fresh = await loadSelectedSalePiece(
              {
                ...target,
                pid: record.productId,
                stockId: piece.id,
                stockBarcode: piece.barcode,
              } as VoucherLine,
              entity,
              location,
              { signal },
            );
            if (
              !fresh ||
              fresh.revision !== piece.revision ||
              fresh.serialized !== piece.serialized ||
              fresh.barcode !== piece.barcode
            )
              return denied(
                record,
                "Stock changed. Select the physical stock again.",
              );
            if (duplicate(fresh)) return already(fresh);
            if (fresh.serialized && !fresh.colour && !colour)
              throw Error(
                "Enter the colour on the physical piece before adding.",
              );
            signal.throwIfAborted();
            try {
              await latest.current.add(record.productId, fresh, colour, signal);
            } catch (e) {
              if (!(e instanceof ScannerDraftSaveUnconfirmed))
                return denied(
                  record,
                  e instanceof Error
                    ? e.message
                    : "Review the current draft and selected stock.",
                );
              return recovery(
                fresh,
                e instanceof Error
                  ? e.message
                  : "Could not confirm the saved draft.",
              );
            }
            return {
              kind: "added",
              eyebrow: "Added to sale",
              title: record.name,
              detail: "Last label · " + record.code,
              meta: "Added · " + (fresh.barcode || fresh.id),
            };
          },
        },
      ],
    };
  }
  async function resolve(
    code: string,
    signal: AbortSignal,
  ): Promise<ScanPanel> {
    const result = await lookupLabel("sales", entity, code, signal, location);
    if (result.kind !== "match") return resolutionPanel(result, code, resolve);
    const record = result.record;
    if (target && record.productId !== target.pid)
      return denied(record, "Choose stock for the selected cart item.");
    if (record.kind === "job" || record.kind === "master")
      return denied(record, "Choose a saleable catalogue variant.");
    if (record.reason && !target?.sourceSalesOrderId)
      return denied(record, record.reason);
    if (record.kind === "piece") {
      const rows = await load(record.productId, signal, record.code);
      const piece = rows.pieces.find((p) => p.id === record.id && p.serialized);
      return piece
        ? confirm(record, piece)
        : denied(
            record,
            record.reason ||
              "This piece is unavailable at the selected selling location.",
          );
    }
    return {
      kind: "choice",
      eyebrow: record.kind === "lot" ? "Stock lot found" : "Item found",
      title: record.name,
      detail: record.code,
      meta: "Select the physical stock for this sale.",
      actions: [
        {
          label: "Choose stock",
          run: async (signal) => {
            const page = await load(record.productId, signal);
            if (!page.pieces.length)
              return denied(
                record,
                "No eligible stock at the selected selling location.",
              );
            function selection(
              page: Awaited<ReturnType<typeof loadSalePieces>>,
              prior: RetailPiece[] = [],
            ): ScanPanel {
              const pieces = [...prior, ...page.pieces].filter(
                (p) => !duplicate(p),
              );
              const rows = pieces.map((p) => ({
                id: p.id,
                title: p.barcode || p.id,
                detail: ["Available", record.location, p.colour, p.size]
                  .filter(Boolean)
                  .join(" · "),
                action: {
                  label: p.serialized ? "Select this piece" : "Select this lot",
                  accessibleLabel: "Select " + (p.barcode || p.id),
                  run: async () => confirm(record, p),
                },
              }));
              return {
                kind: "selection",
                title: record.name + " · " + record.itemCode,
                detail: "From label " + record.code,
                meta:
                  (pieces.length
                    ? "Select the physical stock you’re selling. Nothing has been added yet."
                    : "All listed pieces are already in sale.") +
                  (page.hasMore && !page.next
                    ? " For other stock, go back and enter its full label."
                    : ""),
                rows,
                actions:
                  page.next && page.snapshot
                    ? [
                        {
                          label: "Load more stock",
                          run: async (signal) =>
                            selection(
                              await loadSalePieces(
                                target || { pid: record.productId },
                                entity,
                                location,
                                {
                                  signal,
                                  after: page.next || undefined,
                                  snapshot: page.snapshot,
                                  fulfilmentRevision: page.fulfilmentRevision,
                                },
                              ),
                              pieces,
                            ),
                        },
                      ]
                    : [],
              };
            }
            return selection(page);
          },
        },
      ],
    };
  }
  return (
    <ProductCodeScannerDialog
      open
      workflow="sales"
      entity={entity}
      resolve={resolve}
      onClose={props.close}
      sale={{
        count: countText,
        lines: savedStock.map((l) => ({
          id: l.id,
          name: l.name,
          detail: [l.stockBarcode, l.code, "Qty " + l.qty]
            .filter(Boolean)
            .join(" · "),
        })),
      }}
      context={"Current sale · " + countText}
      photo={props.photo ? { label: "Find from a photo", take: props.photo } : undefined}
    />
  );
}
