"use client";
import type { ReactNode } from "react";
/** Native selectable row2471:8954; distinct from Action V2, not a new button
 * variant. A whole79px row is keyboard/touch actionable around its30px mark. */
export function ExactPieceSelectionRow({
  selected,
  title,
  amount,
  description,
  status,
  disabled,
  unavailable = false,
  conflict = false,
  onClick,
}: {
  selected: boolean;
  title: string;
  amount: string;
  description: ReactNode;
  status: string;
  disabled?: boolean;
  unavailable?: boolean;
  conflict?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="sales-v2-exact-selection"
      data-figma-component="2471:8954"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="sales-v2-exact-mark" aria-hidden="true">
        {conflict ? "!" : unavailable ? "—" : selected ? "✓" : ""}
      </span>
      <strong>{title}</strong>
      <b>{amount}</b>
      <span className="sales-v2-exact-description">{description}</span>
      {status && <small>{status}</small>}
    </button>
  );
}
