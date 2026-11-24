"use client";
import { useState } from "react";
import { Button, Sheet, EditableField } from "../ui";
type Candidate = { id: string; name: string; code: string; photo?: string };
export function PurchaseItemMatch({
  name,
  supplier,
  supplierCode,
  candidates,
  onClose,
  onChoose,
}: {
  name: string;
  supplier: string;
  supplierCode: string;
  candidates: Candidate[];
  onClose: () => void;
  onChoose: (id: string) => void;
}) {
  const [id, setId] = useState(candidates[0]?.id || ""),
    selected = candidates.find((candidate) => candidate.id === id);
  return (
    <Sheet compact title="Possible item match" onClose={onClose}>
      <small>Invoice text: {name}</small>
      {candidates.length > 1 ? (
        <EditableField label="Existing item">
          <select
            aria-label="Possible saved item"
            value={id}
            onChange={(event) => setId(event.target.value)}
          >
            {candidates.map((candidate) => (
              <option value={candidate.id} key={candidate.id}>
                {candidate.name} · {candidate.code}
              </option>
            ))}
          </select>
        </EditableField>
      ) : null}
      {selected ? (
        <section className="purchase-return-summary">
          <strong>{selected.name}</strong>
          <small>Existing item · {selected.code}</small>
          <div className="purchase-financial-row purchase-item-match-context">
            <span>Supplier / design</span>
            <span>{supplier}</span>
          </div>
          <small>
            The same supplier article is one item. Selecting links this purchase
            to it. Stock is added on confirmation; colours and sizes stay
            separate.
          </small>
        </section>
      ) : (
        <p role="status">
          No saved match is available. Keep this line unresolved until it can be
          verified.
        </p>
      )}
      <Button
        variant="primary"
        disabled={!selected}
        onClick={() => onChoose(id)}
      >
        Use existing item
      </Button>
      <small>
        Another colour of {supplierCode}? Use the existing item, then Add colour
        in the purchase. The supplier article stays unchanged.
      </small>
      <Button variant="navigation" onClick={onClose}>
        Keep unresolved for later review
      </Button>
    </Sheet>
  );
}
