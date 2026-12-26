"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Button, InlineAddAction, IconButton } from "../ui";
import { number, type VoucherLine } from "@/lib/threadflo/voucher-config";
import {
  receivingAllocations,
  receiptQuantity,
} from "@/lib/threadflo/purchase-receiving";
import type { ReceiptPartition } from "@/lib/threadflo/receipt-partitions";
import type { Place } from "../PlaceSelect";

/** Locations are grouped visually, but every physical variant stays explicit. */
export function ReceiptAllocations({
  line,
  defaultLocation,
  locations,
  disabled,
  onChange,
  received,
}: {
  line: VoucherLine;
  defaultLocation: string;
  locations: Place[];
  disabled: boolean;
  onChange: (rows: ReceiptPartition[]) => void;
  /** Everything is in one place: the received quantity is asked for once, here. */
  received?: ReactNode;
}) {
  const rows = receivingAllocations(line, defaultLocation),
    groups = [
      ...rows.reduce((map, row) => {
        const group = map.get(row.location) || [];
        group.push(row);
        map.set(row.location, group);
        return map;
      }, new Map<string, ReceiptPartition[]>()),
    ];
  const variants = [
    ...rows
      .reduce((map, row) => {
        const key = `${row.colour}:${row.size || ""}`;
        if (!map.has(key)) map.set(key, row);
        return map;
      }, new Map<string, ReceiptPartition>())
      .values(),
  ];
  const needsVariants =
    variants.length > 1 &&
    (receiptQuantity(line) < number(line.qty) ||
      groups.length > 1 ||
      rows.some(row => row.id === `${line.id}:unspecified` && row.quantity > 0) ||
      rows.reduce((sum, row) => sum + row.quantity, 0) !==
        receiptQuantity(line));
  const [expanded, setExpanded] = useState<string[]>([]);
  const groupIds = groups.map(([, parts]) => parts[0].id).join(","),
    unresolved = rows.some(row => row.id === `${line.id}:unspecified` && row.quantity > 0) ||
      rows.reduce((sum, row) => sum + row.quantity, 0) !== receiptQuantity(line),
    needsAttention = unresolved || groups.some(([location]) => !location);
  useEffect(() => {
    // Never tuck unidentified physical stock behind a disclosure. Opening an
    // editor does not allocate a variant or change any received quantity.
    if (needsAttention) setExpanded(current => [...new Set([...current, ...groupIds.split(",")])]);
  }, [needsAttention, groupIds]);
  return (
    <div className="purchase-receipt-locations">
      {groups.map(([location, parts], index) => (
        <div key={parts[0].id}>
          <div className="purchase-location-row">
            <img
              src="/approved/icons/location-pin.svg"
              width="18"
              height="18"
              alt=""
            />
            <select
              aria-label={`${line.name} location ${index + 1}`}
              disabled={disabled}
              value={location}
              onChange={(event) =>
                onChange(
                  rows.map((row) =>
                    parts.some((part) => part.id === row.id)
                      ? { ...row, location: event.target.value }
                      : row,
                  ),
                )
              }
            >
              <option value="">Choose location</option>
              {locations.map((place) => (
                <option key={place.id} value={place.id}>
                  {place.name}
                </option>
              ))}
            </select>
            <div className="purchase-allocation-value"><small>Qty</small>
            {received ?? (needsVariants ? <button
              type="button"
              className="purchase-allocation-toggle"
              aria-label={`Edit ${line.name} variant allocations at location ${index + 1}`}
              aria-expanded={expanded.includes(parts[0].id)}
              disabled={disabled}
              onClick={() => setExpanded(current => current.includes(parts[0].id) ? current.filter(id => id !== parts[0].id) : [...current, parts[0].id])}
            >{parts.reduce((sum, row) => sum + row.quantity, 0)}</button> : <input
              aria-label={`${line.name} allocation ${index + 1}`}
              type="number"
              min="0"
              step="any"
              disabled={disabled || groups.length === 1 || parts.length > 1}
              value={parts.reduce((sum, row) => sum + row.quantity, 0)}
              onChange={(event) =>
                onChange(
                  rows.map((row) =>
                    row.id === parts[0].id
                      ? { ...row, quantity: Number(event.target.value) }
                      : row,
                  ),
                )
              }
            />)}
            </div>
            {index > 0 ? (
              <IconButton
                icon="return-close"
                label={`Remove ${line.name} location ${index + 1}`}
                disabled={disabled}
                onClick={() =>
                  onChange(
                    rows.filter(
                      (row) => !parts.some((part) => part.id === row.id),
                    ),
                  )
                }
              />
            ) : null}
          </div>
          {received && needsVariants && (unresolved || !expanded.includes(parts[0].id)) ? <div className="purchase-allocation-sizes">
            <small role="status">{unresolved ? `${parts.reduce((sum, row) => sum + (row.colour || row.size ? row.quantity : 0), 0)} of ${receiptQuantity(line)} ${line.unit || "pcs"} assigned` : ""}</small>
            {!expanded.includes(parts[0].id) ? <button type="button" disabled={disabled} aria-expanded={false}
              aria-label={`Edit ${line.name} variant allocations at location ${index + 1}`}
              onClick={() => setExpanded(current => [...current, parts[0].id])}>Edit sizes</button> : null}
          </div> : null}
          {groups.length > 1 && !expanded.includes(parts[0].id) && (
            <small className="purchase-receipt-variant">
              {parts.filter(part => part.quantity > 0 && (part.colour || part.size))
                .map(part => `${[part.colour, part.size].filter(Boolean).join(" / ")} ${part.quantity}`).join(" · ")}
            </small>
          )}
          {needsVariants && expanded.includes(parts[0].id) ? (
            <div className="purchase-inline-variants">
              {parts.map((part) => (
                <label key={part.id}>
                  <span>
                    {[part.colour, part.size].filter(Boolean).join(" · ") ||
                      "Variant not identified"}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    aria-label={`${line.name} ${[part.colour, part.size].filter(Boolean).join(" ")} quantity at location ${index + 1}`}
                    disabled={disabled}
                    value={part.quantity}
                    onChange={(event) =>
                      onChange(
                        rows.map((row) =>
                          row.id === part.id
                            ? { ...row, quantity: Number(event.target.value) }
                            : row,
                        ),
                      )
                    }
                  />
                </label>
              ))}
              <Button disabled={unresolved} onClick={() => setExpanded(current => current.filter(id => id !== parts[0].id))}>Done allocating {line.name} at location {index + 1}</Button>
            </div>
          ) : null}
        </div>
      ))}
      <InlineAddAction
        disabled={
          disabled ||
          rows.length + variants.length > 50 ||
          groups.some(([location]) => !location)
        }
        onClick={() =>
          onChange([
            ...rows,
            ...variants.map((variant) => ({
              id: crypto.randomUUID(),
              colour: variant.colour,
              size: variant.size,
              quantity: 0,
              location: "",
            })),
          ])
        }
      >
        <img
          src="/approved/icons/add-location.svg"
          width="18"
          height="18"
          alt=""
        />
        Add location
      </InlineAddAction>
    </div>
  );
}
