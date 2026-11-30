"use client";
import { useRef, useState } from "react";
type Row = Record<string, any>;
type Command = (request: Row) => Promise<any>;
export function OpeningCustodyReceive({
  line,
  busy,
  command,
  choose,
}: {
  line: Row;
  busy: boolean;
  command: Command;
  choose: (
    kind: string,
    value: string,
    change: (id: string, name: string) => void,
  ) => React.ReactNode;
}) {
  const [cameBack, setCameBack] = useState(""),
    [product, setProduct] = useState(""),
    [name, setName] = useState(""),
    [location, setLocation] = useState(""),
    [quantity, setQuantity] = useState(""),
    [unit, setUnit] = useState("pcs"),
    [confirmed, setConfirmed] = useState(false),
    [result, setResult] = useState<Row | null>(null);
  const operation = useRef<string | null>(null);
  return (
    <details>
      <summary>Final receive from opening custody</summary>
      <p>
        Given at cutover {line.facts.quantity} {line.facts.unit}. Earlier
        consumed {line.facts.alreadyConsumed ?? "unavailable"}. Only the
        remaining custody is settled here.
      </p>
      {result ? (
        <p role="status">
          Final receipt recorded. Remaining given {result.givenRemaining};
          unchanged came back {result.cameBack}; recorded consumed{" "}
          {result.recordedConsumed}.
        </p>
      ) : (
        <>
          <label className="br-field">
            Unchanged came back ({line.facts.unit})
            <input
              className="br-input"
              inputMode="decimal"
              value={cameBack}
              onChange={(e) => setCameBack(e.target.value)}
            />
          </label>
          <p>
            Recorded consumed:{" "}
            {cameBack !== ""
              ? Number(line.facts.quantity) - Number(cameBack)
              : "Verify unchanged returns first"}
          </p>
          {choose("product", product, (id, label) => {
            setProduct(id);
            setName(label);
          })}
          {choose("location", location, (id) => setLocation(id))}
          <label className="br-field">
            Actual final output quantity
            <input
              className="br-input"
              inputMode="decimal"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </label>
          <label className="br-field">
            Output unit
            <input
              className="br-input"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            />
          </label>
          <label className="br-field">
            <input
              className="br-input"
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            All remaining work is finally settled and these outputs were
            physically received
          </label>
          <button
            className="br-btn"
            disabled={
              busy ||
              !confirmed ||
              cameBack === "" ||
              !product ||
              !location ||
              !quantity
            }
            onClick={() => {
              operation.current ||= crypto.randomUUID();
              void command({
                action: "receive_opening_custody",
                lineId: line.id,
                operationId: operation.current,
                cameBack: Number(cameBack),
                outputs: [
                  {
                    productId: product,
                    existingStockId:
                      line.facts.tracking === "individual"
                        ? line.stock_id
                        : undefined,
                    productName: name,
                    locationId: location,
                    quantity: Number(quantity),
                    unit,
                    physicallyReceived: true,
                  },
                ],
              })
                .then(setResult)
                .catch(() => {});
            }}
          >
            Record final opening receipt
          </button>
          <p>
            Unknown acquisition cost stays unavailable. This creates no
            historical Job Issue.
          </p>
        </>
      )}
    </details>
  );
}
export function CohortPricing({
  entity,
  busy,
  command,
  choose,
}: {
  entity: string;
  busy: boolean;
  command: Command;
  choose: (
    kind: string,
    value: string,
    change: (id: string, name: string) => void,
  ) => React.ReactNode;
}) {
  const [product, setProduct] = useState(""),
    [scope, setScope] = useState("selected_unsold"),
    [ids, setIds] = useState(""),
    [price, setPrice] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [result, setResult] = useState<Row | null>(null);
  const operation = useRef<string | null>(null);
  return (
    <details>
      <summary>Price verified unsold stock</summary>
      {choose("product", product, (id) => setProduct(id))}
      <label className="br-field">
        Price scope
        <select
          className="br-select"
          value={scope}
          onChange={(e) => {
            setScope(e.target.value);
            operation.current = null;
          }}
        >
          <option value="selected_unsold">
            Selected unsold pieces or receipts
          </option>
          <option value="all_unsold">
            All unsold stock of this item in this branch
          </option>
        </select>
      </label>
      {scope === "selected_unsold" ? (
        <label className="br-field">
          Exact stock IDs (one per line)
          <textarea
            className="br-textarea"
            value={ids}
            onChange={(e) => {
              setIds(e.target.value);
              operation.current = null;
            }}
          />
        </label>
      ) : null}
      <label className="br-field">
        Selling price ₹
        <input
          className="br-input"
          inputMode="decimal"
          value={price}
          onChange={(e) => {
            setPrice(e.target.value);
            operation.current = null;
          }}
        />
      </label>
      <label className="br-field">
        <input
          className="br-input"
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        Apply this scope to verified unsold stock; preserve acquisition costs
      </label>
      <button
        className="br-btn"
        disabled={busy || !confirmed || !product || price === ""}
        onClick={() => {
          operation.current ||= crypto.randomUUID();
          void command({
            action: "price",
            entityId: entity,
            productId: product,
            operationId: operation.current,
            scope,
            stockIds:
              scope === "selected_unsold"
                ? ids.split(/[\s,]+/).filter(Boolean)
                : [],
            price: Number(price),
          })
            .then((r) => {
              setResult(r);
              setConfirmed(false);
              operation.current = null;
            })
            .catch(() => {});
        }}
      >
        Apply selling price
      </button>
      {result ? (
        <p role="status">
          Updated {result.updated} unsold stock rows. Sold prices remain issued
          facts.
        </p>
      ) : null}
    </details>
  );
}
export function HistoricalCorrection({
  bill,
  entity,
  busy,
  command,
  choose,
}: {
  bill: Row;
  entity: string;
  busy: boolean;
  command: Command;
  choose: (
    kind: string,
    value: string,
    change: (id: string, name: string) => void,
  ) => React.ReactNode;
}) {
  const [kind, setKind] = useState("goods_return"),
    [condition, setCondition] = useState(""),
    [product, setProduct] = useState(""),
    [location, setLocation] = useState(""),
    [index, setIndex] = useState("0"),
    [quantity, setQuantity] = useState(""),
    [amount, setAmount] = useState(""),
    [stocks, setStocks] = useState(""),
    [note, setNote] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [preview, setPreview] = useState<Row | null>(null);
  const event = useRef<string | null>(null);
  const request = () => ({
    action: "preview_correction",
    lineId: bill.line_id,
    kind,
    productId: product,
    locationId: location,
    lineIndex: Number(index),
    quantity: Number(quantity),
    taxableCreditMinor: Math.round(Number(amount) * 100),
    preCutoverReturned: 0,
    pastReturnsVerified: confirmed,
    physicallyVerified: confirmed,
    verifiedSourceReceipt: confirmed,
    condition,
    stock: stocks
      .split(/\n/)
      .filter((s) => s.trim())
      .map((s) => {
        const [stockId, qty] = s.trim().split(/[\s,]+/);
        return { stockId, quantity: Number(qty || 1) };
      }),
    note,
    date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
  });
  return (
    <details
      onChange={() => {
        setPreview(null);
        event.current = null;
      }}
    >
      <summary>
        Return or amount adjustment against {bill.bill_reference}
      </summary>
      <p>
        Uses the original unit, HSN, tax and bill identity. Unsupported source
        attribution stays blocked for review.
      </p>
      <label className="br-field">
        Correction
        <select
          className="br-select"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="goods_return">Actual goods return</option>
          <option value="amount_credit">
            Amount-only credit (no goods movement)
          </option>
        </select>
      </label>
      {choose("product", product, (id) => setProduct(id))}
      {choose("location", location, (id) => setLocation(id))}
      <label className="br-field">
        Original source line index (starts at 0)
        <input
          className="br-input"
          type="number"
          min={0}
          value={index}
          onChange={(e) => setIndex(e.target.value)}
        />
      </label>
      {kind === "goods_return" ? (
        <>
          <label className="br-field">
            Verified goods condition
            <select
              className="br-select"
              aria-label="Historical return condition"
              value={condition}
              onChange={(e) => setCondition(e.target.value)}
            >
              <option value="">Review actual condition</option>
              <option value="saleable">Verified saleable goods</option>
              <option value="needs_review">
                Needs condition or ownership review
              </option>
            </select>
          </label>
          <label className="br-field">
            Actual returned quantity
            <input
              className="br-input"
              inputMode="decimal"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </label>
          <label className="br-field">
            Verified physical stock IDs and quantity, one per line
            <textarea
              className="br-textarea"
              value={stocks}
              onChange={(e) => setStocks(e.target.value)}
            />
          </label>
        </>
      ) : (
        <label className="br-field">
          Reviewed taxable credit ₹
          <input
            className="br-input"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
      )}
      <label className="br-field">
        Source and physical verification evidence
        <textarea
          className="br-textarea"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <label className="br-field">
        <input
          className="br-input"
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        I verified the original receipt/return, goods condition and that no
        pre-cutover returns exist for this source line
      </label>
      <button
        className="br-btn"
        disabled={
          busy || !confirmed || !product || !location || note.trim().length < 8
        }
        onClick={() =>
          void command(request())
            .then(setPreview)
            .catch(() => {})
        }
      >
        Review original credit
      </button>
      {preview ? (
        <>
          <p role="status">
            Original {preview.basis.itemName}: taxable ₹
            {preview.credit.taxableMinor / 100}, tax ₹
            {preview.credit.taxMinor / 100}, total ₹
            {preview.credit.totalMinor / 100}. {preview.quantity}{" "}
            {preview.basis.unit} returned.
          </p>
          <button
            className="br-btn"
            disabled={busy}
            onClick={() => {
              event.current ||= crypto.randomUUID();
              void command({
                ...request(),
                action: "correction",
                eventId: event.current,
              })
                .then(() => {
                  setPreview(null);
                  setConfirmed(false);
                  event.current = null;
                })
                .catch(() => {});
            }}
          >
            Record reviewed correction once
          </button>
        </>
      ) : null}
    </details>
  );
}
