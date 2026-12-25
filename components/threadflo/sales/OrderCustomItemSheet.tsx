"use client";
import { useState } from "react";
import type { SalesOrderLine } from "@/lib/threadflo/sales-order";
import { validateSalesOrderLine } from "@/lib/threadflo/sales-order";
import { Sheet, Button, DirectoryRecord, EditableField, money } from "../ui";
import { FullScreenTask } from "../FullScreenTask";
import { OrderInstructions } from "./OrderInstructions";
import { OrderReferencePhotos } from "./OrderReferencePhotos";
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
  if (view === "item") {
    const photos = line.referenceAssets?.length || 0;
    return (
      <FullScreenTask
        title="Custom item"
        context="New Sales Order"
        onBack={onClose}
        locked={uploading}
        className="checkout-native-task sales-custom-task"
        node={line.fulfilment === "Source" ? "2957:28362" : "2957:28305"}
        footer={
          <>
            <Button variant="primary" disabled={uploading} onClick={save}>
              Save custom item
            </Button>
            <Button variant="secondary" disabled={uploading} onClick={onClose}>
              Cancel
            </Button>
          </>
        }
      >
        {error && (
          <p className="sales-v2-warning" role="alert">
            {error}
          </p>
        )}
        <EditableField label="Item name">
          <input
            aria-label="Custom item name"
            value={line.name}
            maxLength={500}
            placeholder="Item name"
            onChange={(e) => setLine({ ...line, name: e.target.value })}
          />
        </EditableField>
        <EditableField label="Quantity">
          <input
            aria-label="Custom quantity"
            type="number"
            min="1"
            value={line.quantity}
            onChange={(e) =>
              setLine({ ...line, quantity: Number(e.target.value) })
            }
          />
        </EditableField>
        <DirectoryRecord
          name="Reference design"
          detail={`${line.code || "No reference code"} · ${photos} ${photos === 1 ? "photo" : "photos"} attached`}
          onClick={() => setView("reference")}
        />
        <EditableField label="Requested changes">
          <textarea
            rows={1}
            aria-label="Requested changes"
            value={line.instructions}
            maxLength={10000}
            placeholder="Customer instructions"
            onChange={(e) => setLine({ ...line, instructions: e.target.value })}
          />
        </EditableField>
        <DirectoryRecord
          name="Details and attachments"
          detail="Photos, video, voice or note"
          onClick={() => setView("details")}
        />
        <fieldset>
          <legend>How will you get it?</legend>
          <div className="sales-custom-methods">
            {(["Make", "Source", "Later"] as const).map((mode) => (
              <button
                type="button"
                key={mode}
                aria-pressed={line.fulfilment === mode}
                onClick={() => setLine({ ...line, fulfilment: mode })}
              >
                {{ Make: "Make it", Source: "Buy it", Later: "Decide later" }[mode]}
              </button>
            ))}
          </div>
        </fieldset>
        <EditableField label="Price">
          <input
            aria-label="Price"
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
        </EditableField>
      </FullScreenTask>
    );
  }
  return (
    <div
      className={`sales-v2-custom-item${view === "details" ? " sales-v2-instructions" : ""}`}
      data-figma-node={view === "details" ? "2464:13915" : undefined}
    >
      <Sheet
        paused={uploading}
        title={view === "reference" ? "Reference design" : "Instructions"}
        onClose={() => setView("item")}
      >
        {view === "reference" ? (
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
                {["pcs", "set", "m", "mtr", "kg"].map((unit) => (
                  <option key={unit}>{unit}</option>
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
        ) : (
          <OrderInstructions
            entity={entity}
            order={order}
            line={line}
            onBusyChange={setUploading}
            onSave={(next) => {
              setLine(next);
              setView("item");
            }}
          />
        )}
      </Sheet>
    </div>
  );
}
