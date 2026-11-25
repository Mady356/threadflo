"use client";
import { type VoucherDocument } from "@/lib/threadflo/voucher-config";
import { Button, TaskHeader } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
export function PurchaseTaxDetails({
  doc,
  onClose,
  onReview,
  onDraft,
}: {
  doc: VoucherDocument;
  onClose: () => void;
  onReview: () => void;
  onDraft: () => void;
}) {
  const items = doc.lines.filter(
    (line) =>
      !/^\d{4}(?:\d{2})?(?:\d{2})?$/.test(String(line.hsn || "")) ||
      line.gst == null ||
      line.gst === "",
  );
  return (
    <ProductionFlow label="Purchase needs details" onClose={onClose}>
      <TaskHeader
        title="Purchase needs details"
        context="HSN and GST review"
        onBack={onClose}
      />
      <div
        className="purchase-return-content purchase-return-focused"
        data-figma-node="2387:3027"
      >
        <strong>Pending validation · no purchase recorded</strong>
        <small>HSN or GST information missing</small>
        <section className="purchase-tax-review-line">
          <span>Item tax classification</span>
          <small>
            {items.length
              ? items.map((item) => item.name).join(" · ")
              : "Review invoice tax classification"}
          </small>
          <small>Needs correction</small>
        </section>
        <section className="purchase-tax-review-line">
          <span>Place of supply</span>
          <small>Supplier / buying business state needs review</small>
          <small>Needs review</small>
        </section>
        <section className="purchase-tax-review-line">
          <span>Purchase tax treatment</span>
          <small>Check applicable treatment for this purchase</small>
          <small>Not assumed</small>
        </section>
        <aside className="purchase-capture-help">
          <strong>Do not invent a GST rate</strong>
          <small>
            Keep the purchase as a draft until item, supplier and applicable tax
            information has been verified.
          </small>
        </aside>
      </div>
      <PrimaryActionBar flow>
        <Button variant="primary" onClick={onReview}>
          Review item tax details
        </Button>
        <Button onClick={onDraft}>Keep as draft</Button>
      </PrimaryActionBar>
    </ProductionFlow>
  );
}
