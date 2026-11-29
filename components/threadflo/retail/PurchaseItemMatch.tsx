"use client";
import { useState } from "react";
import { Button, Sheet } from "../ui";
type Candidate = { id: string; name: string; code: string; photo?: string };
export function PurchaseItemMatch({
  name,
  supplier,
  supplierCode,
  candidates,
  onClose,
  onChoose,
  onReviewArticle,
  colours,
}: {
  name: string;
  supplier: string;
  supplierCode: string;
  candidates: Candidate[];
  onClose: () => void;
  onChoose: (id: string) => void;
  onReviewArticle: () => void;
  colours: string[];
}) {
  const [id, setId] = useState(candidates[0]?.id || ""),
    selected = candidates.find((candidate) => candidate.id === id);
  return (
    <Sheet compact title="Possible item match" className="purchase-item-match-sheet" onClose={onClose}>
      <small>Invoice text: {name}</small>
      {selected ? (
        <section className="purchase-return-summary">
          {candidates.length > 1 ? <select className="purchase-match-select" aria-label="Possible saved item" value={id} onChange={event => setId(event.target.value)}>
            {candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}{candidates.some(other => other.id !== candidate.id && other.name === candidate.name) ? ` · ${candidate.code}` : ""}</option>)}
          </select> : <strong>{selected.name}</strong>}
          <small>Existing item · {selected.code}</small>
          <div className="purchase-financial-row purchase-item-match-context">
            <span>Supplier / design</span>
            <span>{supplier}</span>
          </div>
          {colours.length > 0 && <div className="purchase-financial-row"><span>Invoice colours</span><span>{colours.join(", ")}</span></div>}
          <small>
            The same supplier article is one item. Selecting links this invoice line to the existing design.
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
      <section className="purchase-match-other">
        <strong>Not the same design?</strong>
        <Button variant="navigation" onClick={onReviewArticle}>Review supplier article</Button>
        <small>Check the article for a different design. Colours of {supplierCode} stay together.</small>
      </section>
      <Button variant="navigation" onClick={onClose}>
        Keep unresolved for later review
      </Button>
    </Sheet>
  );
}
