"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Photo, SearchInput } from "../ui";
import {
  outstanding,
  grouped,
  heldStock,
  materialRemaining,
  type Job,
  type Command,
} from "@/lib/production/workspace";
import type { ProductionData } from "./useProduction";
type Base = {
  job: Job;
  data: ProductionData;
  disabled: boolean;
  cancel: () => void;
};
export function FinalizeReceiptEditor({ job, data, disabled, cancel, record }: Base & { record: (p: any) => Promise<boolean> }) {
  const [jobWork, setJobWork] = useState("");
  const outputs = data.stocks.filter((s) => s.metadata.receiptId === job.receiptId && s.quantity > 0 && s.metadata.condition === "awaiting_details");
  const mixed = new Set(outputs.map((s) => s.metadata.unit)).size > 1;
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  return <fieldset disabled={disabled}>
    <p>Input material cost is taken from the issued stock. Enter the agreed total job-work charge, not a selling price. Single-unit outputs share the total by quantity.</p>
    <label className="pr-field">Total job-work charge (₹)<input type="number" min="0" step="0.01" value={jobWork} onChange={(e) => setJobWork(e.target.value)} /></label>
    {outputs.map((s) => <div className="pr-card" key={s.id}>
      <b>{data.products.find((p) => p.id === s.product_id)?.title || s.sku} · {s.quantity} {s.metadata.unit}</b>
      {mixed ? <label className="pr-field">Allocated total cost (₹)<input type="number" min="0" step="0.01" value={allocations[s.id] || ""} onChange={(e) => setAllocations((v) => ({ ...v, [s.id]: e.target.value }))} /></label> : null}
    </div>)}
    <p>Shortages remain recorded for review and are not written off.</p>
    <div className="pr-actions"><Button onClick={cancel}>Cancel</Button><Button variant="primary" disabled={jobWork === "" || Number(jobWork) < 0 || (mixed && outputs.some((s) => !allocations[s.id]))} onClick={() => void record({ jobWork: Number(jobWork), ...(mixed ? { allocations: outputs.map((s) => ({ stockId: s.id, total: Number(allocations[s.id]) })) } : {}) })}>Finalize and release stock</Button></div>
  </fieldset>;
}
function Location({
  label,
  value,
  onChange,
  data,
  searchable = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  data: ProductionData;
  searchable?: boolean;
}) {
  const [search, setSearch] = useState("");
  return (
    <div className="pr-field">
      {searchable ? (
        <input
          aria-label={`Search ${label.toLowerCase()} locations`}
          placeholder="Search locations"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      ) : null}
      <label>
        {label}
        <select
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Choose location</option>
          {data.entities.map((entity) => (
            <optgroup key={entity.id} label={entity.name}>
              {data.locations
                .filter(
                  (l) =>
                    l.company_entity_id === entity.id &&
                    (l.id === value ||
                      `${entity.name} ${l.name}`
                        .toLowerCase()
                        .includes(search.toLowerCase())),
                )
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
    </div>
  );
}
export function ReceiptEditor({
  job,
  data,
  disabled,
  cancel,
  record,
  scan,
}: Base & { record: (p: any) => Promise<boolean>; scan?: (select: (value: string) => Promise<boolean>) => void }) {
  const outputs = outstanding(job).filter((o) => o.quantity > 0),
    [lines, setLines] = useState(
      outputs.map((o) => ({
        outputId: o.id,
        quantity: job.receiptMode === "single" ? String(o.quantity) : "",
        held: "",
        reason: "Needs repair",
        expanded: false,
      })),
    ),
    [location, setLocation] = useState(
      data.locations.some((l) => l.id === job.source) ? job.source : "",
    ),
    [note, setNote] = useState("");
  const [materials, setMaterials] = useState(job.inputs.map((m) => ({ inputId: m.id, used: "", unused: "0", short: "0", reason: "" })));
  const count = lines.reduce((n, l) => n + Number(l.quantity || 0), 0),
    held = lines.reduce((n, l) => n + Number(l.held || 0), 0),
    totals = outputs.map((o) => ({
      ...o,
      quantity: Number(lines.find((l) => l.outputId === o.id)?.quantity || 0),
    }));
  const pieceMode = job.mode === "same" && job.receiptMode !== "single" && outputs.length > 0 && outputs.every(o => {
    const input = job.inputs.find(m => m.id === o.id), stock = data.stocks.find(s => s.id === input?.stockId);
    return o.quantity === 1 && stock?.quantity === 1 && Number(stock.metadata.physicalIdentityVersion) === 1;
  });
  const update = (id: string, patch: Partial<(typeof lines)[number]>) =>
    setLines((rows) =>
      rows.map((l) => (l.outputId === id ? { ...l, ...patch } : l)),
    );
  return (
    <fieldset disabled={disabled}>
      <b>
        {data.workers.find((w) => w.id === job.worker)?.name} · {job.process} ·{" "}
        {job.reference}
      </b>
      <details>
        <summary>What was sent</summary>
        {job.inputs.map((m) => (
          <p key={m.id}>
            {m.name} · {m.quantity} {m.unit}
          </p>
        ))}
      </details>
      <div className="pr-section-title">
        <h3>{job.receiptMode === "single" ? "Complete job receipt" : "What came back today"}</h3>
        <button
          onClick={() =>
            setLines((rows) =>
              rows.map((l) => ({
                ...l,
                quantity: String(
                  outputs.find((o) => o.id === l.outputId)!.quantity,
                ),
              })),
            )
          }
        >
          Receive all remaining ({grouped(outputs)})
        </button>
      </div>
      {pieceMode && scan ? <Button onClick={()=>scan(async value=>{
        const matches = outputs.filter(o=>{
          const input=job.inputs.find(m=>m.id===o.id),stock=data.stocks.find(s=>s.id===input?.stockId);
          return stock?.barcode===value || stock?.sku===value || stock?.id===value;
        });
        if(matches.length!==1) return false;
        update(matches[0].id,{quantity:"1"});
        return true;
      })}>Scan returned piece</Button> : null}
      {outputs.map((o) => {
        const l = lines.find((l) => l.outputId === o.id)!;
        const input=job.inputs.find(m=>m.id===o.id), stock=data.stocks.find(s=>s.id===input?.stockId);
        if (pieceMode) return <div className="pr-card pr-return-piece" key={o.id}>
          <label className="pr-piece-select"><input type="checkbox" aria-label={`Returned ${stock?.barcode || stock?.sku}`} checked={Number(l.quantity)===1} onChange={e=>update(o.id,{quantity:e.target.checked ? "1" : "",...(!e.target.checked ? {held:""} : {})})}/><Photo src={data.products.find(p=>p.id===o.productId)?.metadata?.thumbnail_url}/><span><b>{o.name}</b><small>{stock?.barcode || stock?.sku}</small></span></label>
          <label className="pr-piece-hold"><input type="checkbox" aria-label={`Hold ${stock?.barcode || stock?.sku}`} checked={Number(l.held)===1} disabled={!Number(l.quantity) || disabled} onChange={e=>update(o.id,{held:e.target.checked ? "1" : "0"})}/>Hold for inspection</label>
          {Number(l.held)===1 ? <label className="pr-field">Reason<select value={l.reason} onChange={e=>update(o.id,{reason:e.target.value})}>{["Needs repair","Inspection","Damaged","Other"].map(reason=><option key={reason}>{reason}</option>)}</select></label> : null}
        </div>;
        return (
          <div className="pr-card" key={o.id}>
            <div className="pr-line">
              <Photo src={data.products.find(p => p.id === o.productId)?.metadata?.thumbnail_url} />
              <div>
                <b>{o.name}</b>
                <small>
                  {o.code} · {o.quantity} {o.unit} still out
                </small>
                <small>{job.outputs.find(output => output.id === o.id)?.quantity} expected · {o.returned} received · {o.quantity} outstanding</small>
              </div>
              <label className="pr-field">
                Back today
                <input
                  aria-label={`Back today ${o.name}`}
                  type="number"
                  min="0"
                  step="any"
                  value={l.quantity}
                  onChange={(e) => update(o.id, { quantity: e.target.value })}
                />
              </label>
            </div>
            {l.expanded ? (
              <div className="pr-two">
                <label className="pr-field">
                  Hold
                  <input
                    aria-label={`Hold ${o.name}`}
                    type="number"
                    min="0"
                    step="any"
                    value={l.held}
                    onChange={(e) => update(o.id, { held: e.target.value })}
                  />
                </label>
                <label className="pr-field">
                  Reason
                  <select
                    value={l.reason}
                    onChange={(e) => update(o.id, { reason: e.target.value })}
                  >
                    <option>Needs repair</option>
                    <option>Inspection</option>
                    <option>Damaged</option>
                    <option>Other</option>
                  </select>
                </label>
              </div>
            ) : null}
            <div className="pr-section-title">
              <small>
                {Math.max(0, Number(l.quantity || 0) - Number(l.held || 0))}{" "}
                accepted{Number(l.held) > 0 ? ` · ${l.held} held` : ""}
              </small>
              {!l.expanded ? (
                <button onClick={() => update(o.id, { expanded: true })}>
                  Hold some
                </button>
              ) : null}
            </div>
            {Number(l.held) > Number(l.quantity) ? (
              <p className="pr-danger">
                Hold exceeds back today. Your hold was retained; check both
                quantities.
              </p>
            ) : null}
          </div>
        );
      })}
      {lines.some((l) => l.expanded) ? (
        <div className="pr-two">
          <Button
            onClick={() =>
              setLines((rows) => rows.map((l) => ({ ...l, held: "0" })))
            }
          >
            Accept all {grouped(totals)}
            {held ? ` (clears ${held} hold${held === 1 ? "" : "s"})` : ""}
          </Button>
          <Button
            onClick={() =>
              setLines((rows) =>
                rows.map((l) => ({
                  ...l,
                  expanded: true,
                  held: l.quantity || "0",
                })),
              )
            }
          >
            Hold all
          </Button>
        </div>
      ) : null}
      {job.receiptMode === "single" ? <p className="pr-warning">Record all outputs together. Received goods stay unavailable until a manager finalizes their costs.</p> : null}
      {job.receiptMode === "single" && job.mode === "different" ? <section>
        <h3>Account for materials sent</h3>
        {materials.map((m, i) => <div className="pr-card" key={m.inputId}>
          <b>{job.inputs[i].name} · {job.inputs[i].quantity} {job.inputs[i].unit} sent</b>
          {(["used", "unused", "short"] as const).map((field) => <label className="pr-field" key={field}>
            {field === "unused" ? "Unused returned" : field === "used" ? "Consumed" : "Short (review required)"}
            <input type="number" min="0" step="any" value={m[field]} onChange={(e) => setMaterials((rows) => rows.map((row) => row.inputId === m.inputId ? { ...row, [field]: e.target.value } : row))} />
          </label>)}
          {Number(m.short) > 0 ? <label className="pr-field">Shortage reason<input value={m.reason} onChange={(e) => setMaterials((rows) => rows.map((row) => row.inputId === m.inputId ? { ...row, reason: e.target.value } : row))} /></label> : null}
        </div>)}
      </section> : null}
      <Location
        label="Receive at"
        data={data}
        value={location}
        onChange={setLocation}
      />
      <details>
        <summary>Add note</summary>
        <label className="pr-field">
          Receipt note
          <textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </details>
      <footer className="pr-sheet-footer">
        <Button onClick={cancel}>Cancel</Button>
        <Button
          variant="primary"
          disabled={
            disabled ||
            !count ||
            lines.some((l) => Number(l.held) > Number(l.quantity))
          }
          onClick={() =>
            void record({
              location,
              note,
              materials: materials.map((m) => ({ ...m, used: Number(m.used), unused: Number(m.unused), short: Number(m.short) })),
              lines: lines.map((l) => ({
                ...l,
                quantity: Number(l.quantity || 0),
                held: Number(l.held || 0),
              })),
            })
          }
        >
          Record receipt · {grouped(totals)}
          <small>
            {grouped(
              totals.map((o, i) => ({
                ...o,
                quantity: o.quantity - Number(lines[i].held || 0),
              })),
            )}{" "}
            accepted ·{" "}
            {grouped(
              totals.map((o, i) => ({
                ...o,
                quantity: Number(lines[i].held || 0),
              })),
            )}{" "}
            held
          </small>
        </Button>
      </footer>
    </fieldset>
  );
}
export function HoldEditor({
  job,
  data,
  disabled,
  cancel,
  run,
}: Base & { run: (action: Command["action"], p: any) => Promise<boolean> }) {
  const held = heldStock(job, data.stocks),
    rework = data.stocks.filter(
      (s) =>
        s.metadata.productionJob === job.id &&
        s.metadata.rework &&
        s.status === "in_production" &&
        s.quantity > 0,
    ),
    [stockId, setStockId] = useState(held[0]?.id || rework[0]?.id || ""),
    [action, setAction] = useState<Command["action"]>("accept"),
    [quantity, setQuantity] = useState("1"),
    [worker, setWorker] = useState(job.worker),
    [instructions, setInstructions] = useState(""),
    [due, setDue] = useState(""),
    [reason, setReason] = useState(""),
    [approval, setApproval] = useState(""),
    [location, setLocation] = useState(job.source),
    [returnedHeld, setReturnedHeld] = useState("0");
  const stock = data.stocks.find((s) => s.id === stockId),
    isRework = Boolean(stock?.metadata.rework);
  return (
    <fieldset disabled={disabled}>
      <label className="pr-field">
        Exact held / rework cohort
        <select
          value={stockId}
          onChange={(e) => {
            setStockId(e.target.value);
            setQuantity("1");
          }}
        >
          {[...held, ...rework].map((s) => (
            <option key={s.id} value={s.id}>
              {data.products.find((p) => p.id === s.product_id)?.title} ·{" "}
              {s.quantity} {s.metadata.unit} ·{" "}
              {data.locations.find((l) => l.id === s.location_id)?.name}{" "}
              {s.metadata.rework ? "· Rework" : ""}
            </option>
          ))}
        </select>
      </label>
      {stock ? (
        <>
          <p>
            {stock.metadata.reason} · receipt {stock.metadata.receiptId}
          </p>
          <p>
            Current location:{" "}
            {data.locations.find((l) => l.id === stock.location_id)?.name}
          </p>
          {stock.quantity > 1 ? (
            <label className="pr-field">
              Quantity
              <input
                type="number"
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </label>
          ) : null}
          {isRework ? (
            <>
              <p>
                Returning from{" "}
                {data.workers.find((w) => w.id === stock.metadata.worker)?.name}
              </p>
              <Location
                label="Receive at"
                value={location}
                data={data}
                onChange={setLocation}
              />
              <label className="pr-field">
                Held again
                <input
                  type="number"
                  value={returnedHeld}
                  onChange={(e) => setReturnedHeld(e.target.value)}
                />
              </label>
              <label className="pr-field">
                Reason
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            </>
          ) : (
            <>
              <h3>What happened</h3>
              {(["accept", "rework"] as const).map((a) => (
                <label className="pr-choice" key={a}>
                  <input
                    type="radio"
                    name="hold-action"
                    checked={action === a}
                    onChange={() => setAction(a)}
                  />
                  <span>
                    <b>
                      {a === "accept"
                        ? "Accepted after checking"
                        : "Send back for rework"}
                    </b>
                    <small>
                      {a === "accept"
                        ? "Changes the condition of these existing units."
                        : "Confirm the recipient and instructions."}
                    </small>
                  </span>
                </label>
              ))}
              <button onClick={() => setAction("loss")}>Record loss…</button>
              {action === "rework" ? (
                <>
                  <label className="pr-field">
                    Confirm recipient
                    <select
                      value={worker}
                      onChange={(e) => setWorker(e.target.value)}
                    >
                      {data.workers.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="pr-field">
                    Rework instructions
                    <textarea
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                    />
                  </label>
                  <label className="pr-field">
                    Due
                    <input
                      type="date"
                      value={due}
                      onChange={(e) => setDue(e.target.value)}
                    />
                  </label>
                  <p>No extra charge is agreed by this dispatch.</p>
                </>
              ) : null}
              {action === "loss" ? (
                <div className="pr-warning">
                  <p>
                    Request review of an actual physical loss. Stock stays
                    unresolved until an authorised loss policy is configured. No
                    automatic write-off or worker deduction.
                  </p>
                  <label className="pr-field">
                    Actual loss reason
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <label className="pr-field">
                    Manager approval reference
                    <input
                      value={approval}
                      onChange={(e) => setApproval(e.target.value)}
                    />
                  </label>
                </div>
              ) : null}
            </>
          )}
          <footer className="pr-sheet-footer">
            <Button onClick={cancel}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() =>
                void run(isRework ? "rework_return" : action, {
                  stockId,
                  quantity: Number(quantity),
                  worker,
                  instructions,
                  due,
                  reason,
                  approval,
                  physicallyLost: action === "loss",
                  location,
                  held: Number(returnedHeld),
                })
              }
            >
              {isRework
                ? "Record rework return"
                : action === "accept"
                  ? "Accept after checking"
                  : action === "loss"
                    ? "Request loss review"
                    : "Record rework dispatch"}
            </Button>
          </footer>
        </>
      ) : (
        <p>No unresolved held units.</p>
      )}
    </fieldset>
  );
}
export function ReconciliationEditor({
  job,
  data,
  disabled,
  cancel,
  record,
  requestLoss,
}: Base & {
  record: (p: any) => Promise<boolean>;
  requestLoss: (p: any) => Promise<boolean>;
}) {
  const [loss, setLoss] = useState({ inputId: "", quantity: "", reason: "" });
  const [rows, setRows] = useState(
      job.inputs.map((m) => ({
        inputId: m.id,
        used: String(m.used),
        unused: String(m.unused),
        scrap: String(m.scrap),
      })),
    ),
    [location, setLocation] = useState(job.source),
    [scrapLocation, setScrapLocation] = useState("");
  const returns = job.inputs.map((m) => ({
    unit: m.unit,
    quantity: Number(rows.find((l) => l.inputId === m.id)!.unused) - m.unused,
  }));
  return (
    <fieldset disabled={disabled}>
      <p>Cumulative totals to date. Only new differences are recorded.</p>
      {job.inputs.map((m) => {
        const l = rows.find((r) => r.inputId === m.id)!;
        const remaining =
          m.quantity -
          Number(l.used) -
          Number(l.unused) -
          Number(l.scrap) -
          m.loss;
        return (
          <div className="pr-card" key={m.id}>
            <b>{m.name}</b>
            <small>
              {m.code} · {m.quantity} {m.unit} sent
            </small>
            <div className="pr-three">
              {(["used", "unused", "scrap"] as const).map((k) => (
                <label className="pr-field" key={k}>
                  <span>
                    {k === "unused"
                      ? "Returned unused"
                      : k === "used"
                        ? "Used"
                        : "Scrap"}
                  </span>
                  <input
                    type="number"
                    step="any"
                    value={l[k]}
                    onChange={(e) =>
                      setRows((rows) =>
                        rows.map((r) =>
                          r.inputId === m.id
                            ? { ...r, [k]: e.target.value }
                            : r,
                        ),
                      )
                    }
                  />
                  <small>{m.unit}</small>
                </label>
              ))}
            </div>
            <p className={remaining < 0 ? "pr-danger" : ""}>
              Still with worker{" "}
              <b>
                {remaining} {m.unit}
              </b>
            </p>
            {m.loss ? (
              <p>
                Recorded loss {m.loss} {m.unit}
              </p>
            ) : null}
          </div>
        );
      })}
      <Location
        label="Unused returns to"
        value={location}
        data={data}
        onChange={setLocation}
      />
      {rows.some(
        (r) =>
          Number(r.scrap) > job.inputs.find((m) => m.id === r.inputId)!.scrap,
      ) ? (
        <Location
          label="Recoverable scrap kept at"
          value={scrapLocation}
          data={data}
          onChange={setScrapLocation}
        />
      ) : null}
      <p>
        Material loss needs a separate authorised review; it is not a balancing
        figure.
      </p>
      <details>
        <summary>Report actual material loss</summary>
        <p>
          This creates a review record, not a write-off. Material balances stay
          unresolved pending an authorised loss policy.
        </p>
        <label className="pr-field">
          Material
          <select
            aria-label="Material loss identity"
            value={loss.inputId}
            onChange={(e) => setLoss({ ...loss, inputId: e.target.value })}
          >
            <option value="">Choose material</option>
            {job.inputs.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} · {materialRemaining(m)} {m.unit} unresolved
              </option>
            ))}
          </select>
        </label>
        <label className="pr-field">
          Physical quantity lost
          <input
            type="number"
            step="any"
            value={loss.quantity}
            onChange={(e) => setLoss({ ...loss, quantity: e.target.value })}
          />
        </label>
        <label className="pr-field">
          Loss reason
          <textarea
            value={loss.reason}
            onChange={(e) => setLoss({ ...loss, reason: e.target.value })}
          />
        </label>
        <Button
          onClick={() =>
            void requestLoss({
              ...loss,
              quantity: Number(loss.quantity),
              physicallyLost: true,
            })
          }
        >
          Request material loss review
        </Button>
      </details>
      <footer className="pr-sheet-footer">
        <Button onClick={cancel}>Cancel</Button>
        <Button
          variant="primary"
          onClick={() => void record({ location, scrapLocation, lines: rows })}
        >
          Record reconciliation
          <small>
            {returns.some((r) => r.quantity > 0)
              ? `${grouped(returns)} newly returned`
              : "No additional unused return"}
          </small>
        </Button>
      </footer>
    </fieldset>
  );
}
export function AdditionalIssueEditor({
  job,
  data,
  disabled,
  cancel,
  record,
}: Base & { record: (p: any) => Promise<boolean> }) {
  const [source, setSource] = useState(job.source),
    [query, setQuery] = useState(""),
    [lines, setLines] = useState<Record<string, string>>({});
  const stocks = data.stocks.filter(
    (s) =>
      s.location_id === source &&
      s.status === "in_stock" &&
      s.quantity > 0 &&
      !s.metadata.condition &&
      !s.metadata.reservation,
  );
  return (
    <fieldset disabled={disabled}>
      <p>A new issue event. Earlier quantities and receipts stay unchanged.</p>
      <Location
        label="Source"
        value={source}
        onChange={setSource}
        data={data}
      />
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder="Search additional materials"
      />
      {stocks
        .filter((s) =>
          `${s.sku} ${data.products.find((p) => p.id === s.product_id)?.title}`
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
        .map((s) => (
          <label className="pr-field" key={s.id}>
            {data.products.find((p) => p.id === s.product_id)?.title} ·{" "}
            {s.quantity} {s.metadata.unit || "pcs"} available
            <input
              type="number"
              step="any"
              value={lines[s.id] || ""}
              onChange={(e) => setLines({ ...lines, [s.id]: e.target.value })}
            />
          </label>
        ))}
      <footer className="pr-sheet-footer">
        <Button onClick={cancel}>Cancel</Button>
        <Button
          variant="primary"
          onClick={() =>
            void record({
              source,
              lines: Object.entries(lines)
                .filter(([, n]) => Number(n) > 0)
                .map(([stockId, quantity]) => ({
                  stockId,
                  quantity: Number(quantity),
                })),
            })
          }
        >
          Record additional goods sent
        </Button>
      </footer>
    </fieldset>
  );
}
export function MoveEditor({
  data,
  disabled,
  cancel,
  record,
  initialStockIds = [],
  initialLocation = "",
  onSearch,
}: {
  data: ProductionData;
  disabled: boolean;
  cancel: () => void;
  record: (p: any) => Promise<boolean>;
  initialStockIds?: string[];
  initialLocation?: string;
  onSearch?: (query: string, location: string) => void;
}) {
  const [from, setFrom] = useState(initialLocation),
    [to, setTo] = useState(""),
    [query, setQuery] = useState(""),
    [lines, setLines] = useState<{ stockId: string; quantity: string }[]>(initialStockIds.map(stockId => ({ stockId, quantity: "" }))),
    [note, setNote] = useState(""),
    [carrier, setCarrier] = useState(""),
    [packages, setPackages] = useState(""),
    [reference, setReference] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => onSearch?.(query, from), 200);
    return () => clearTimeout(timer);
  }, [query, from, onSearch]);
  const available = data.stocks.filter(
    (s) =>
      s.location_id === from &&
      s.quantity > 0 &&
      ["in_stock", "reserved", "damaged"].includes(s.status),
  );
  const selected = lines.map((l) => ({
    l,
    s: data.stocks.find((s) => s.id === l.stockId) || {
      id: l.stockId,
      product_id: "",
      metadata: { unit: "unknown", condition: "unavailable" },
      quantity: 0,
      location_id: "",
      status: "unavailable",
    },
  }));
  return (
    <fieldset disabled={disabled}>
      <p className="pr-info">
        Record goods already moved. Their location updates; held items stay
        held.
      </p>
      <div className="pr-two">
        <Location
          label="From"
          value={from}
          onChange={setFrom}
          data={data}
          searchable
        />
        <Location
          label="To"
          value={to}
          onChange={setTo}
          data={data}
          searchable
        />
      </div>
      {from && from === to ? (
        <p className="pr-danger">
          Pick a different destination. Source and destination cannot be the
          same.
        </p>
      ) : null}
      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder="Search item name, code or barcode"
      />
      {available
        .filter(
          (s) =>
            `${data.products.find((p) => p.id === s.product_id)?.title} ${s.sku} ${s.barcode}`
              .toLowerCase()
              .includes(query.toLowerCase()) &&
            !lines.some((l) => l.stockId === s.id),
        )
        .map((s) => (
          <button
            key={s.id}
            data-stock-id={s.id}
            className="pr-summary"
            onClick={() =>
              setLines((rows) => [...rows, { stockId: s.id, quantity: "" }])
            }
          >
            <span>
              {data.products.find((p) => p.id === s.product_id)?.title}
              <small>
                {s.sku} · {s.quantity} {s.metadata.unit || "pcs"} ·{" "}
                {s.metadata.condition || s.status}
              </small>
            </span>
            +
          </button>
        ))}
      {selected.map(({ l, s }) => (
        <div className="pr-card" key={l.stockId}>
          <b>{data.products.find((p) => p.id === s.product_id)?.title}</b>
          <small>
            {s.metadata.condition || s.status} · {s.quantity}{" "}
            {s.metadata.unit || "pcs"} recorded at{" "}
            {data.locations.find((v) => v.id === s.location_id)?.name}
          </small>
          <label className="pr-field">
            Physical quantity moved
            <input
              type="number"
              step="any"
              value={l.quantity}
              onChange={(e) =>
                setLines((rows) =>
                  rows.map((r) =>
                    r.stockId === l.stockId
                      ? { ...r, quantity: e.target.value }
                      : r,
                  ),
                )
              }
            />
          </label>
          {Number(l.quantity) > s.quantity || s.location_id !== from ? (
            <div className="pr-warning">
              Your entered quantity is retained. Check the quantity/source, or
              resolve the discrepancy first.
              <Link href="/inventory?view=movements">Resolve discrepancy</Link>
            </div>
          ) : null}
          <button
            onClick={() =>
              setLines((rows) => rows.filter((r) => r.stockId !== l.stockId))
            }
          >
            Remove
          </button>
        </div>
      ))}
      <details>
        <summary>Optional details</summary>
        {(
          [
            ["Carried by", carrier, setCarrier],
            ["Packages", packages, setPackages],
            ["Transport reference", reference, setReference],
            ["Note", note, setNote],
          ] as const
        ).map(([label, value, set]) => (
          <label key={label} className="pr-field">
            {label}
            <input value={value} onChange={(e) => set(e.target.value)} />
          </label>
        ))}
      </details>
      {data.locations.length < 2 ? (
        <p className="pr-warning">
          No other location you can move to. Ask an authorised manager to
          configure location access.
        </p>
      ) : null}
      <footer className="pr-sheet-footer">
        <Button onClick={cancel}>Cancel</Button>
        <Button
          variant="primary"
          disabled={disabled || !from || !to || from === to || !lines.length}
          onClick={() =>
            void record({
              from,
              to,
              lines: lines.map((l) => ({ ...l, quantity: Number(l.quantity) })),
              note,
              carrier,
              packages,
              reference,
            })
          }
        >
          Record move
          <small>
            {grouped(
              selected.map(({ l, s }) => ({
                quantity: Number(l.quantity),
                unit: s.metadata.unit || "pcs",
              })),
            )}
          </small>
        </Button>
      </footer>
    </fieldset>
  );
}
