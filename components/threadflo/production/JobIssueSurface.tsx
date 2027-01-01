"use client";
import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { Button, DirectoryRecord, EditableActionField, EditableField, InlineAddAction, RecordIdentity, SearchInput, Sheet } from "../ui";
import { FooterSummary } from "./RecordParts";
import { KarigarRateSheet, quoteText } from "./KarigarSheets";
import { ProductionTask } from "./ProductionTask";
import type { ProductionData } from "./useProduction";
import { type Job, type Stock, type Material } from "@/lib/production/workspace";
import { countText } from "@/lib/production/presentation";
import type { ProductionOrder } from "@/lib/production/orders";
import "./production-issue.css";
import { ProductionSearchScan } from "./ProductionActions";
import { VoiceEntry } from "../voice/VoiceEntry";
import { HeardList } from "../voice/HeardList";
import { heardRows, type HeardRow } from "@/lib/voice/heard-list";
import { formatAccountingDate } from "@/lib/format";
import { workerUnavailable } from "@/lib/production/workers";
import { validProductionPlan } from "@/lib/production/plan-work-state";

const WorkerScanner = dynamic(() => import("@/components/os/ProductCodeScannerDialog").then(module => module.ProductCodeScannerDialog));

type Props = {
  /** Voice entry (docs/voice-entry.md): speak the material, then tap the right stock. */
  voice?: boolean;
  job: Job;
  data: ProductionData;
  orders: ProductionOrder[];
  orderQuery: string;
  orderLoading: boolean;
  orderError: string;
  retryOrders: () => void;
  orderNext: number | null;
  setOrderQuery: (value: string) => void;
  moreOrders: () => void;
  scanOrder: () => void;
  workers: any[];
  stocks: Stock[];
  products: any[];
  error: string;
  disabled: boolean;
  submitting: boolean;
  loading: boolean;
  next: number | null;
  picker: string | null;
  query: string;
  workerQuery: string;
  newWorker: ReactNode;
  scanner?: ReactNode;
  onNewWorker: () => void;
  edit: (fn: (job: Job) => void) => void;
  setWorkerQuery: (query: string) => void;
  setPicker: (id: string | null) => void;
  setQuery: (query: string) => void;
  loadMore: () => void;
  scan: (group: string) => void;
  addStock: (
    stock: Stock,
    group: string,
    quantity?: number,
    item?: string,
    editingId?: string,
  ) => void;
  canSaveLocally: boolean;
  save: (confirm?: boolean) => void;
  onClose: () => void;
};
/** P02–06 are the same operational composer, with contextual editing sheets.
 * Quantity, stock, original plan item and instruction identities stay explicit. */
export function JobIssueSurface(props: Props) {
  const {
    job,
    data,
    workers,
    orders,
    stocks,
    products,
    disabled,
    submitting,
    picker,
    edit,
  } = props;
  const [meta, setMeta] = useState(!job.orderGroups?.length),
    [workerSheet, setWorkerSheet] = useState(false),
    [scanWorker, setScanWorker] = useState(false),
    [rating, setRating] = useState(false),
    [orderSheet, setOrderSheet] = useState(false),
    [selectedOrders, setSelectedOrders] = useState<ProductionOrder[]>([]),
    [selectedStock, setSelectedStock] = useState<Stock | null>(null),
    [quantity, setQuantity] = useState(""),
    [planned, setPlanned] = useState(""),
    [instruction, setInstruction] = useState<{
      group: string;
      item: string;
    } | null>(null),
    [editing, setEditing] = useState<Material | null>(null);
  // Voice entry: what was heard, and which stock was tapped for each line (it counts as added once it is on the Job Issue).
  const [speaking, setSpeaking] = useState(""),
    [heard, setHeard] = useState<{ party: string | null; rows: HeardRow[] } | null>(null),
    [tapped, setTapped] = useState<Record<string, { stock: string; name: string }>>({});
  const locations = data.locations.filter(
      (location) => location.company_entity_id === job.entity,
    ),
    worker = workers.find((worker) => worker.id === job.worker),
    workerLabel = worker
      ? [worker.name, job.process].filter(Boolean).join(" · ")
      : "Search name or phone",
    group = job.orderGroups?.find((group) => group.id === picker),
    source =
      locations.find((location) => location.id === job.source)?.name ||
      "Choose location";
  const positive = job.inputs.filter((input) => input.quantity > 0),
    sourceRows = [...data.stocks, ...stocks],
    valid = Boolean(
      job.worker &&
      worker && !workerUnavailable(worker) &&
      job.process &&
      job.source &&
      job.orderGroups?.length &&
      positive.length &&
      positive.every(
        (input) =>
          input.orderItemId &&
          Number.isFinite(input.quantity) &&
          input.quantity > 0 &&
          (!sourceRows.find((stock) => stock.id === input.stockId) ||
            positive
              .filter((row) => row.stockId === input.stockId)
              .reduce((sum, row) => sum + row.quantity, 0) <=
              Number(
                sourceRows.find((stock) => stock.id === input.stockId)
                  ?.quantity,
              )),
      ),
    );
  const stockProduct = selectedStock
    ? products.find((product) => product.id === selectedStock.product_id) ||
      data.products.find((product) => product.id === selectedStock.product_id)
    : null;
  const materialValid = Boolean(
    selectedStock &&
    planned &&
    Number(quantity) > 0 &&
    Number(quantity) <= selectedStock.quantity &&
    (String(selectedStock.metadata.physicalIdentityVersion) !== "1" ||
      Number(quantity) === 1),
  );
  function openOrders() {
    setSelectedOrders([]);
    props.setOrderQuery("");
    setOrderSheet(true);
  }

  const eligibleOrders = orders.filter(order =>
    validProductionPlan(order, job.entity) && order.status === "planned" &&
    !job.orderGroups?.some(group => group.orderId === order.id),
  );
  const query = props.orderQuery.trim().toLowerCase();
  const visibleOrders = eligibleOrders.filter(order =>
    [order.reference, order.name, order.customer?.name, order.sourceReference,
      ...order.items.map(item => item.description),
      ...(order.sourceAllocations || []).map(source => source.reference)]
      .filter(Boolean).join(" ").toLowerCase().includes(query),
  );

  function addSelectedOrders() {
    edit(current => {
      current.orderGroups ||= [];
      for (const selected of selectedOrders) {
        const order = orders.find(row => row.id === selected.id) || selected;
        if (!validProductionPlan(order, current.entity) || order.status !== "planned" ||
            current.orderGroups.some(group => group.orderId === order.id)) continue;
        current.orderGroups.push({
          id: crypto.randomUUID(), orderId: order.id,
          orderRevision: order.revision, snapshot: structuredClone(order),
        });
        current.process ||= order.workType;
      }
    });
    setOrderSheet(false);
    setMeta(false);
  }

  const multipleOrders = (job.orderGroups?.length || 0) > 1;
  const canSaveDraft = Boolean(job.worker && job.orderGroups?.length) || (props.canSaveLocally && Boolean(job.name?.trim() || job.worker));
  function material(groupId: string, input?: Material) {
    setSelectedStock(
      input
        ? sourceRows.find((stock) => stock.id === input.stockId) || null
        : null,
    );
    setQuantity(input ? String(input.quantity) : "");
    setPlanned(input?.orderItemId || "");
    setEditing(input || null);
    props.setQuery("");
    props.setPicker(groupId);
  }
  const rateRow = <DirectoryRecord name="Karigar’s rate" disabled={disabled} onClick={() => setRating(true)}
    detail={job.quote ? `Asked for ${quoteText(job.quote)}` : "Optional · add now or after the work is done"} />;
  return (
    <ProductionTask
      title="Job Issue"
      node={
        picker
          ? "2435:4542"
          : workerSheet
            ? "2940:22823"
            : (job.orderGroups?.length || 0) > 1
              ? "2940:22881"
              : job.orderGroups?.length
                ? "2941:26484"
                : "2940:22772"
      }
      className="production-issue-task"
      locked={submitting}
      onBack={props.onClose}
      footer={
        <>
          {positive.length ? <FooterSummary>{`${countText(positive)} from ${source} · ${job.orderGroups?.length || 0} ${job.orderGroups?.length === 1 ? "order" : "orders"}`}</FooterSummary> : null}
          <Button
            variant="primary"
            disabled={disabled || submitting || !valid}
            loading={submitting}
            onClick={() => props.save(true)}
          >
            Confirm Job Issue
          </Button>
          <Button
            disabled={
              disabled || submitting || !canSaveDraft
            }
            onClick={() => props.save(false)}
          >
            Save draft
          </Button>
        </>
      }
    >
      {!orderSheet && (props.error || props.orderError) ? <p role="alert">{props.error || props.orderError}</p> : null}
      {meta ? (
        <>
          <EditableField label="Issue name">
            <input value={job.name || ""} maxLength={200} disabled={disabled}
              onChange={event => edit(job => { job.name = event.target.value; })} />
          </EditableField>
          <EditableActionField label="Karigar" value={workerLabel} disabled={disabled}
            onClick={() => { setWorkerSheet(true); }} />
          <div className="production-issue-date-pair">
            <EditableField label="Issue date">
              <input type="date" value={job.issueDate || ""} disabled={disabled}
                onChange={event => edit(job => { job.issueDate = event.target.value; })} />
            </EditableField>
            <EditableField label="Due date">
              <input type="date" value={job.due} disabled={disabled}
                onChange={event => edit(job => { job.due = event.target.value; })} />
            </EditableField>
          </div>
          <select aria-label="Issue source location" className="production-issue-location"
            disabled={disabled || Boolean(job.inputs.length)} value={job.source}
            onChange={event => edit(job => { job.source = event.target.value; })}>
            <option value="">Choose location</option>
            {locations.map(location => <option value={location.id} key={location.id}>{location.name}</option>)}
          </select>
          {job.orderGroups?.length ? (
            <button
              type="button"
              className="production-issue-quiet"
              onClick={() => setMeta(false)}
            >
              Done editing
            </button>
          ) : null}
        </>
      ) : (
        <DirectoryRecord name={workerLabel}
          detail={[job.issueDate && formatAccountingDate(job.issueDate), source, job.due && `Due ${formatAccountingDate(job.due)}`].filter(Boolean).join(" · ")}
          label={`Edit issue details for ${workerLabel}`} disabled={disabled} onClick={() => setMeta(true)} />
      )}
      {!job.orderGroups?.length ? rateRow : null}
      <ProductionSearchScan label="Find Production Order" placeholder="Find Production Order"
        onOpen={openOrders} disabled={disabled} scanLabel="Scan Production Order"
        onScan={() => { openOrders(); props.scanOrder(); }}
        onSpeak={props.voice && !disabled ? () => setSpeaking(crypto.randomUUID()) : undefined} speakLabel="Speak a job issue" />
      {speaking ? <VoiceEntry form="ji" draftId={speaking} onClose={() => setSpeaking("")}
        onDraft={draft => { setSpeaking(""); setTapped({}); setHeard({ party: draft.heard.party_name, rows: heardRows(draft.heard.items) }); }} /> : null}
      {heard ? <HeardList<{ stock: Stock; query: string }> title="What you said" party={heard.party} rows={heard.rows} hidden={Boolean(picker)} addLabel="Choose"
        added={Object.fromEntries(Object.entries(tapped).filter(([, value]) => job.inputs.some(input => input.stockId === value.stock)).map(([key, value]) => [key, value.name]))}
        search={async words => {
          if (!job.source) return [];
          const response = await fetch(`/api/production/stock/search?${new URLSearchParams({ entity: job.entity, location: job.source, q: words, offset: "0" })}`, { cache: "no-store" });
          const body = await response.json(); if (!response.ok) throw Error(body.error || "Stock unavailable");
          const titles = new Map<string, any>((body.products || []).map((product: any) => [product.id, product]));
          return (body.stocks as Stock[] || []).filter(stock => stock.quantity > 0).map(stock => ({ id: stock.id, name: titles.get(stock.product_id)?.title || stock.sku,
            detail: [stock.barcode || stock.sku, `${stock.quantity} ${stock.metadata.unit || "pcs"} here`].filter(Boolean).join(" · "), value: { stock, query: words } }));
        }}
        pick={(row, candidate) => {
          const groups = job.orderGroups || [];
          if (!groups.length) return "Choose a Production Order first, then add the material.";
          if (groups.length > 1) return "This Job Issue has more than one order. Use + Add material under the right order.";
          const group = groups[0], stock = candidate.value.stock;
          // The usual material sheet opens with this stock chosen, so which item it is for and how much are still confirmed there.
          setSelectedStock(stock); setQuantity(row.quantity ? String(Math.min(row.quantity, stock.quantity)) : "");
          setPlanned(group.snapshot.items.length === 1 ? group.snapshot.items[0].id : ""); setEditing(null);
          setTapped(all => ({ ...all, [row.key]: { stock: stock.id, name: candidate.name } }));
          props.setQuery(candidate.value.query); props.setPicker(group.id);
          return "opened";
        }}
        done={() => setHeard(null)} searchInstead={() => setHeard(null)} /> : null}
      {!job.orderGroups?.length && <p className="production-caption">Choose an order, then the material to give.</p>}
      {job.orderGroups?.map(group => {
        const instructions = group.snapshot.items.map(item => item.instructions.text).filter(Boolean);
        const title = [group.snapshot.reference, group.snapshot.name || group.snapshot.customer?.name].filter(Boolean).join(" · ");
        return (
          <section className="production-issue-group" key={group.id}>
            <h2>{multipleOrders ? <button type="button" className="production-issue-group-heading" aria-label={`Instructions for ${title}`} onClick={() => setInstruction({ group: group.id, item: "" })}>{title}</button> : title}</h2>
            {job.inputs.filter(input => input.orderGroupId === group.id).map(input => {
              const stock = sourceRows.find(row => row.id === input.stockId);
              const quantity = `${input.quantity} ${input.unit}`;
              return <DirectoryRecord key={input.id} name={input.name} value={quantity}
                detail={`${input.code} · ${quantity} selected${stock ? ` / ${stock.quantity} available` : ""}`}
                disabled={disabled} onClick={() => material(group.id, input)} />;
            })}
            <InlineAddAction disabled={disabled || !job.source} onClick={() => material(group.id)}>+ Add material</InlineAddAction>
            {!multipleOrders ? <DirectoryRecord name="Instructions" detail={instructions.join(" · ") || "View instructions and reference files"}
              onClick={() => setInstruction({ group: group.id, item: "" })} /> : null}
          </section>
        );
      })}
      {job.orderGroups?.length ? rateRow : null}
      {rating ? <KarigarRateSheet before context={["New job", worker?.name].filter(Boolean).join(" · ")} initial={job.quote} onClose={() => setRating(false)}
        onSave={quote => { edit(job => { job.quote = { ...quote, by: "", at: "" }; }); setRating(false); }}
        onClear={() => { edit(job => { delete job.quote; }); setRating(false); }} /> : null}
      {workerSheet ? (
        <ProductionTask title="Select karigar" context="Job Issue" node="2940:22823"
          className="production-issue-picker" onBack={() => setWorkerSheet(false)}>
          <SearchInput value={props.workerQuery} onChange={props.setWorkerQuery} placeholder="Search name or phone"
            onScan={() => setScanWorker(true)} scanLabel="Scan karigar reference" />
          {workers.filter(row => !workerUnavailable(row)).map(row => (
            <DirectoryRecord key={row.id} name={row.name} disabled={disabled} value={job.worker === row.id ? "Chosen" : undefined}
              detail={[...(row.metadata?.workTypes || []), row.metadata?.city].filter(Boolean).join(" · ") || row.phone || "Karigar"}
              onClick={() => {
                edit(job => { job.worker = row.id; job.process ||= row.metadata?.workTypes?.[0] || ""; });
                setWorkerSheet(false);
              }} />
          ))}
          <InlineAddAction disabled={disabled || data.permissions?.createWorker === false} onClick={props.onNewWorker}>+ Add karigar</InlineAddAction>
          {props.newWorker}
          {scanWorker && <WorkerScanner open title="Scan karigar reference" manualPlaceholder="Name or phone"
            onClose={() => setScanWorker(false)} onScanValue={async value => {
              props.setWorkerQuery(value); setScanWorker(false); return true;
            }} />}
        </ProductionTask>
      ) : null}
      {orderSheet && !props.scanner ? (
        <ProductionTask title="Select Production Orders" context="Job Issue" node="2941:26876"
          className="production-issue-picker" onBack={() => setOrderSheet(false)}
          footer={<>
            <Button variant="primary"
              disabled={disabled || props.orderLoading || Boolean(props.orderError) || !selectedOrders.length}
              onClick={addSelectedOrders}>Add selected orders</Button>
            <Button onClick={() => setOrderSheet(false)}>Cancel</Button>
          </>}>
          <SearchInput value={props.orderQuery} onChange={props.setOrderQuery}
            label="Find Production Order" placeholder="Search production order or item"
            onScan={props.scanOrder} scanLabel="Scan Production Order" />
          {visibleOrders.map(order => {
            const checked = selectedOrders.some(row => row.id === order.id);
            const sources = [...new Set([order.sourceReference, ...(order.sourceAllocations || []).map(row => row.reference)].filter(Boolean))];
            const detail = [order.reference, sources.join(" / ") || "For stock",
              sources.length ? order.workType : order.items.map(item => item.quantity + " " + item.unit).join(" / ")];
            return <button type="button" key={order.id} className="tf-directory-row production-picker-row"
              disabled={disabled || props.orderLoading || Boolean(props.orderError)} aria-pressed={checked}
              onClick={() => setSelectedOrders(rows => rows.some(row => row.id === order.id)
                ? rows.filter(row => row.id !== order.id) : [...rows, order])}>
              <span className="tf-selection-circle" aria-hidden="true" data-selected={checked} />
              <RecordIdentity name={order.name || order.reference} detail={detail.filter(Boolean).join(" · ")} />
            </button>;
          })}
          {props.orderLoading && <p role="status">Finding Production Orders…</p>}
          {props.orderError && <p role="alert">{props.orderError} <Button onClick={props.retryOrders}>Retry</Button></p>}
          {!props.orderLoading && !props.orderError && !visibleOrders.length && <p>No matching active Production Orders.</p>}
          {props.orderNext !== null && <Button disabled={props.orderLoading} onClick={props.moreOrders}>More Production Orders</Button>}
          <p className="production-caption">Choose one or more orders.</p>
        </ProductionTask>
      ) : null}
      {picker && group && !props.scanner ? (
        <ProductionTask title="Add material" context={[group.snapshot.reference, group.snapshot.name].filter(Boolean).join(" · ")}
          node="2940:22953" className="production-issue-picker" onBack={() => props.setPicker(null)}
          footer={<>
            <Button variant="primary" disabled={disabled || props.loading || !materialValid}
              onClick={() => {
                if (selectedStock) props.addStock(selectedStock, picker, Number(quantity), planned, editing?.id);
                setSelectedStock(null);
                setEditing(null);
              }}>Add to Job Issue</Button>
            <Button onClick={() => props.setPicker(null)}>Cancel</Button>
          </>}>
          <SearchInput value={props.query} onChange={props.setQuery} placeholder="Search item or barcode"
            onScan={() => props.scan(picker)} scanLabel="Scan material barcode" />
            {props.loading ? (
              <p role="status">Finding available stock…</p>
            ) : null}
            <div>
              {stocks
                .filter((stock) => stock.location_id === job.source)
                .map((stock) => (
                  <button
                    type="button"
                    key={stock.id}
                    className="tf-directory-row production-picker-row"
                    aria-pressed={selectedStock?.id === stock.id}
                    disabled={props.loading}
                    onClick={() => {
                      setSelectedStock(stock);
                      setQuantity(
                        editing?.stockId === stock.id
                          ? String(editing.quantity)
                          : "",
                      );
                      setPlanned(
                        editing?.orderItemId ||
                          (group.snapshot.items.length === 1
                            ? group.snapshot.items[0].id
                            : ""),
                      );
                    }}
                  >
                    <span className="tf-selection-circle" aria-hidden="true" data-selected={selectedStock?.id === stock.id} />
                    <RecordIdentity name={products.find(product => product.id === stock.product_id)?.title || stock.sku}
                      detail={`${stock.sku} · ${stock.quantity} ${stock.metadata.unit || "pcs"} available`} />
                  </button>
                ))}
            </div>
            {props.next !== null ? (
              <Button onClick={props.loadMore}>Load more stock</Button>
            ) : null}
            {selectedStock ? (
              <section className="production-picker-selection" aria-label={stockProduct?.title || selectedStock.sku}>
                <h2>Selected material</h2>
                {group.snapshot.items.length > 1 ? (
                  <label className="production-issue-field">
                    <span>For which item</span>
                    <select
                      aria-label="For planned item"
                      value={planned}
                      onChange={(event) => setPlanned(event.target.value)}
                    >
                      <option value="">Choose the item</option>
                      {group.snapshot.items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.description}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="production-issue-field">
                  <span>Send · {selectedStock.metadata.unit || "pcs"}</span>
                  <input
                    aria-label="Send material quantity"
                    type="number"
                    min="0"
                    step="any"
                    max={selectedStock.quantity}
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                  />
                </label>
                <p className="production-caption">Showing stock at {source}.</p>
              </section>
            ) : null}
        </ProductionTask>
      ) : picker && !props.scanner ? (
        <Sheet
          compact
          closeLabel="Close"
          className="production-selector-sheet production-material-sheet"
          title="Add material"
          onClose={() => props.setPicker(null)}
        >
          <p role="status">Finding available stock…</p>
        </Sheet>
      ) : null}
      {instruction ? (
        <Sheet title="Instructions" onClose={() => setInstruction(null)}>
          <div className="production-issue-sheet">
            {job.orderGroups
              ?.filter((group) => group.id === instruction.group)
              .flatMap((group) =>
                group.snapshot.items
                  .filter(
                    (item) => !instruction.item || item.id === instruction.item,
                  )
                  .map((item) => (
                    <section key={item.id}>
                      <strong>{item.description}</strong>
                      <p>
                        {item.instructions.text ||
                          "No instruction text recorded."}
                      </p>
                      <small>
                        Instruction version {item.instructions.version} ·{" "}
                        {group.snapshot.reference}
                      </small>
                      {item.instructions.attachmentIds.map((id) => (
                        <a
                          key={id}
                          href={`/api/production/orders/media?${new URLSearchParams({ entity: job.entity, order: group.orderId, id })}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open private instruction
                        </a>
                      ))}
                    </section>
                  )),
              )}
          </div>
        </Sheet>
      ) : null}
      {props.scanner}
    </ProductionTask>
  );
}
