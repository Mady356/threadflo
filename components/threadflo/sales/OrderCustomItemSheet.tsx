"use client";
import { useState } from "react";
import type { SalesOrderLine } from "@/lib/threadflo/sales-order";
import { validateSalesOrderLine } from "@/lib/threadflo/sales-order";
import { Sheet, Button, Photo, IconButton, money } from "../ui";
import {
  OrderReferencePhotos,
  orderReferenceUrl,
} from "./OrderReferencePhotos";
export function OrderCustomItemSheet({
  entity,
  order,
  line,
  setLine,
  onSave,
  onClose,
}: {
  entity: string;
  order: string;
  line: SalesOrderLine;
  setLine: (line: SalesOrderLine) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const [view, setView] = useState<"item" | "reference" | "details">("item"),
    [error, setError] = useState(""),
    [uploading, setUploading] = useState(false),
    [editingPrice, setEditingPrice] = useState(false);
  function save() {
    try {
      validateSalesOrderLine(line);
      onSave();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <div
      className="sales-v2-custom-item"
      data-figma-node={
        line.fulfilment === "Source" ? "2464:13990" : "2464:13831"
      }
    >
      <Sheet
        paused={uploading}
        title={
          view === "item"
            ? "Custom item"
            : view === "reference"
              ? "Reference design"
              : "Details & attachments"
        }
        onClose={view === "item" ? onClose : () => setView("item")}
      >
        {error ? (
          <p className="sales-v2-warning" role="alert">
            {error}
          </p>
        ) : null}
        {view === "item" ? (
          <>
            <div className="sales-v2-custom-quantity">
              <label>
                <input
                  aria-label="Custom item name"
                  value={line.name}
                  maxLength={500}
                  placeholder="Item name"
                  onChange={(e) => setLine({ ...line, name: e.target.value })}
                />
                <small>Quantity</small>
              </label>
              <div>
                <IconButton
                  icon="minus"
                  label="Decrease custom quantity"
                  disabled={line.quantity <= 1}
                  onClick={() =>
                    setLine({ ...line, quantity: line.quantity - 1 })
                  }
                />
                <input
                  aria-label="Custom quantity"
                  type="number"
                  min="1"
                  value={line.quantity}
                  onChange={(e) =>
                    setLine({ ...line, quantity: Number(e.target.value) })
                  }
                />
                <IconButton
                  icon="plus"
                  label="Increase custom quantity"
                  onClick={() =>
                    setLine({ ...line, quantity: line.quantity + 1 })
                  }
                />
              </div>
            </div>
            <button
              className="sales-v2-custom-reference"
              onClick={() => setView("reference")}
            >
              <span>
                {line.referenceAssets?.[0] ? (
                  <Photo
                    src={orderReferenceUrl(
                      entity,
                      order,
                      line.id,
                      line.referenceAssets[0],
                    )}
                  />
                ) : (
                  <span className="so-neutral-preview">REF</span>
                )}
              </span>
              <span>
                <strong>Reference design</strong>
                <small>
                  {line.code || "No reference code"} ·{" "}
                  {line.referenceAssets?.length || 0} photos attached
                </small>
              </span>
              <small>Edit ›</small>
            </button>
            <div className="sales-v2-custom-changes">
              <label>
                <small>Requested changes</small>
                <textarea
                  aria-label="Requested changes"
                  value={line.instructions}
                  maxLength={10000}
                  placeholder="Customer instructions"
                  onChange={(e) =>
                    setLine({ ...line, instructions: e.target.value })
                  }
                />
              </label>
              <button onClick={() => setView("details")}>
                Details &amp; attachments ›
              </button>
            </div>
            <div className="sales-v2-custom-fulfil">
              <small>Fulfil through</small>
              <div
                className="sales-v2-channel"
                role="group"
                aria-label="Fulfil through"
              >
                {(["Make", "Source", "Later"] as const).map((mode) => (
                  <button
                    key={mode}
                    aria-pressed={line.fulfilment === mode}
                    onClick={() => setLine({ ...line, fulfilment: mode })}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>
            <label className="sales-v2-custom-price">
              <span>Quoted price</span>
              <input
                aria-label="Quoted price"
                type="text"
                inputMode="decimal"
                value={
                  editingPrice ? line.estimatedRate : money(line.estimatedRate)
                }
                onFocus={() => setEditingPrice(true)}
                onBlur={() => setEditingPrice(false)}
                onChange={(e) =>
                  setLine({
                    ...line,
                    estimatedRate: Number(e.target.value.replace(/[₹,]/g, "")),
                  })
                }
              />
            </label>
            <Button variant="primary" disabled={uploading} onClick={save}>
              Save custom item
            </Button>
          </>
        ) : view === "reference" ? (
          <div className="sales-v2-custom-details">
            <label>
              Reference code
              <input
                aria-label="Reference code"
                disabled={uploading}
                value={line.code}
                maxLength={100}
                onChange={(e) => setLine({ ...line, code: e.target.value })}
              />
            </label>
            <OrderReferencePhotos
              onBusyChange={setUploading}
              entity={entity}
              order={order}
              line={line.id}
              assets={line.referenceAssets || []}
              onChange={(referenceAssets) =>
                setLine({ ...line, referenceAssets })
              }
            />
            <Button
              variant="primary"
              disabled={uploading}
              onClick={() => setView("item")}
            >
              Done
            </Button>
          </div>
        ) : (
          <div className="sales-v2-custom-details">
            <label>
              Colour
              <input
                aria-label="Requested colour"
                disabled={uploading}
                value={line.colour}
                maxLength={100}
                onChange={(e) => setLine({ ...line, colour: e.target.value })}
              />
            </label>
            <label>
              Size
              <input
                aria-label="Requested size"
                disabled={uploading}
                value={line.size || ""}
                maxLength={100}
                onChange={(e) => setLine({ ...line, size: e.target.value })}
              />
            </label>
            <label>
              Unit
              <select
                aria-label="Custom unit"
                disabled={uploading}
                value={line.unit}
                onChange={(e) => setLine({ ...line, unit: e.target.value })}
              >
                {["pcs", "set", "m", "mtr", "kg"].map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </label>
            <OrderReferencePhotos
              onBusyChange={setUploading}
              entity={entity}
              order={order}
              line={line.id}
              assets={line.referenceAssets || []}
              onChange={(referenceAssets) =>
                setLine({ ...line, referenceAssets })
              }
            />
            <Button
              variant="primary"
              disabled={uploading}
              onClick={() => setView("item")}
            >
              Done
            </Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
