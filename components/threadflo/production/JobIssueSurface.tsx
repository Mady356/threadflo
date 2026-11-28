"use client";
import Image from "next/image";
import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { Button, RecordIdentity, SearchInput, Sheet } from "../ui";
import { ApprovedIcon } from "../ApprovedIcon";
import { ProductionTask } from "./ProductionTask";
import type { ProductionData } from "./useProduction";
import type { Job, Stock, Material } from "@/lib/production/workspace";
import type { ProductionOrder } from "@/lib/production/orders";
import "./production-issue.css";
import { ProductionAddAction } from "./ProductionActions";
import { workerUnavailable } from "@/lib/production/workers";
import { validProductionPlan } from "@/lib/production/plan-work-state";

const WorkerScanner = dynamic(() => import("@/components/os/ProductCodeScannerDialog").then(module => module.ProductCodeScannerDialog));

type Props = {
  job: Job;
  data: ProductionData;
  orders: ProductionOrder[];
  orderQuery: string;
  orderLoading: boolean;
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
    [candidate, setCandidate] = useState(job.worker),
    [orderSheet, setOrderSheet] = useState(false),
    [selectedStock, setSelectedStock] = useState<Stock | null>(null),
    [quantity, setQuantity] = useState(""),
    [planned, setPlanned] = useState(""),
    [instruction, setInstruction] = useState<{
      group: string;
      item: string;
    } | null>(null),
    [editing, setEditing] = useState<Material | null>(null);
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
  return (
    <ProductionTask
      title="Job Issue"
      node={
        picker
          ? "2435:4542"
          : workerSheet
            ? "2435:4439"
            : (job.orderGroups?.length || 0) > 1
              ? "2435:4504"
              : job.orderGroups?.length
                ? "2435:4474"
                : "2435:4418"
      }
      className="production-issue-task"
      locked={submitting}
      onBack={props.onClose}
      footer={
        <>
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
              disabled || submitting || !job.worker || !job.orderGroups?.length
            }
            onClick={() => props.save(false)}
          >
            Save draft
          </Button>
        </>
      }
    >
      {props.error ? <p role="alert">{props.error}</p> : null}
      {meta ? (
        <>
          <label className="production-issue-field">
            <span>Issue name</span>
            <input
              aria-label="Issue name"
              value={job.name || ""}
              maxLength={200}
              disabled={disabled}
              onChange={(event) =>
                edit((job) => {
                  job.name = event.target.value;
                })
              }
            />
          </label>
          <button
            type="button"
            className="production-issue-field"
            disabled={disabled}
            onClick={() => {
              setCandidate(job.worker);
              setWorkerSheet(true);
            }}
          >
            <span>Karigar</span>
            <strong>{workerLabel}</strong>
          </button>
          <section className="production-issue-context">
            <div>
              <input
                aria-label="Issue date"
                type="date"
                value={job.issueDate || ""}
                disabled={disabled}
                onChange={(event) =>
                  edit((job) => {
                    job.issueDate = event.target.value;
                  })
                }
              />
              <select
                aria-label="Issue source location"
                disabled={disabled || Boolean(job.inputs.length)}
                value={job.source}
                onChange={(event) =>
                  edit((job) => {
                    job.source = event.target.value;
                  })
                }
              >
                <option value="">Choose location</option>
                {locations.map((location) => (
                  <option value={location.id} key={location.id}>
                    {location.name}
                  </option>
                ))}
              </select>
            </div>
            <label>
              <span>Due date</span>
              <input
                aria-label="Issue due date"
                type="date"
                value={job.due}
                disabled={disabled}
                onChange={(event) =>
                  edit((job) => {
                    job.due = event.target.value;
                  })
                }
              />
            </label>
          </section>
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
        <section className="production-issue-context">
          <div>
            <span>{workerLabel}</span>
            <button
              type="button"
              className="production-issue-quiet"
              disabled={disabled}
              onClick={() => setMeta(true)}
            >
              Edit ›
            </button>
          </div>
          <div>
            <span>
              {job.issueDate} · {source}
            </span>
            <small>{job.due ? `Due ${job.due}` : "No due date"}</small>
          </div>
        </section>
      )}
      {!job.orderGroups?.length ? (
        <div className="tf-approved-context-search">
          <ApprovedIcon name="search" />
          <input
            readOnly
            aria-label="Find Production Order"
            placeholder="Find Production Order"
            className="production-issue-find"
            disabled={disabled}
            onClick={() => setOrderSheet(true)}
          />
          <span className="production-search-divider" />
          <button
            type="button"
            aria-label="Scan Production Order"
            disabled={disabled}
            onClick={() => {
              setOrderSheet(true);
              props.scanOrder();
            }}
          >
            <ApprovedIcon name="scan" />
          </button>
        </div>
      ) : null}
      {job.orderGroups?.map((group) => (
        <section className="production-issue-order" key={group.id}>
          <div className="production-issue-order-heading">
            <strong>
              {group.snapshot.name ||
                group.snapshot.customer?.name ||
                "Production order"}
            </strong>
            <span>{group.snapshot.reference}</span>
          </div>
          {job.inputs
            .filter((input) => input.orderGroupId === group.id)
            .map((input) => {
              const item = group.snapshot.items.find(
                  (item) => item.id === input.orderItemId,
                ),
                stock = sourceRows.find((stock) => stock.id === input.stockId);
              return (
                <div className="production-issue-material" key={input.id}>
                  <strong>{input.name}</strong>
                  <small>{input.code}</small>
                  <button
                    type="button"
                    disabled={disabled}
                    className="production-issue-send"
                    onClick={() => material(group.id, input)}
                  >
                    Send {input.quantity} {input.unit}
                    {stock ? ` · ${stock.quantity} available` : ""} ›
                  </button>
                  <button
                    type="button"
                    className="production-issue-instruction"
                    onClick={() =>
                      setInstruction({ group: group.id, item: item?.id || "" })
                    }
                  >
                    <Image
                      src="/approved/icons/production-instruction.svg"
                      width={15}
                      height={15}
                      alt=""
                    />
                    Instructions
                  </button>
                </div>
              );
            })}
          <ProductionAddAction
            disabled={disabled || !job.source}
            onClick={() => material(group.id)}
          >
            Add material
          </ProductionAddAction>
        </section>
      ))}
      {job.orderGroups?.length ? (
        <ProductionAddAction
          disabled={disabled}
          onClick={() => setOrderSheet(true)}
        >
          Add order
        </ProductionAddAction>
      ) : null}
      {workerSheet ? (
        <ProductionTask title="Select karigar" context="Job Issue" node="2940:22823"
          className="production-issue-picker" onBack={() => setWorkerSheet(false)}
          footer={<>
            <Button variant="primary" disabled={disabled || !workers.some(row => row.id === candidate && !workerUnavailable(row))}
              onClick={() => {
                const selected = workers.find(row => row.id === candidate);
                edit(job => { job.worker = candidate; job.process ||= selected?.metadata?.workTypes?.[0] || ""; });
                setWorkerSheet(false);
              }}>Use selected karigar</Button>
            <Button onClick={() => setWorkerSheet(false)}>Cancel</Button>
          </>}>
          <SearchInput value={props.workerQuery} onChange={props.setWorkerQuery} placeholder="Search name or phone"
            onScan={() => setScanWorker(true)} scanLabel="Scan karigar reference" />
          {workers.filter(row => !workerUnavailable(row)).map(row => (
            <button type="button" key={row.id} className="tf-directory-row production-picker-row"
              aria-pressed={candidate === row.id} onClick={() => setCandidate(row.id)}>
              <span className="tf-selection-circle" aria-hidden="true" data-selected={candidate === row.id} />
              <RecordIdentity name={row.name} detail={[...(row.metadata?.workTypes || []), row.metadata?.city].filter(Boolean).join(" · ")} />
            </button>
          ))}
          <button className="production-picker-add" type="button"
            disabled={disabled || data.permissions?.createWorker === false} onClick={props.onNewWorker}>+ Add karigar</button>
          {props.newWorker}
          {scanWorker && <WorkerScanner open title="Scan karigar reference" manualPlaceholder="Name or phone"
            onClose={() => setScanWorker(false)} onScanValue={async value => {
              props.setWorkerQuery(value); setScanWorker(false); return true;
            }} />}
        </ProductionTask>
      ) : null}
      {orderSheet && !props.scanner ? (
        <Sheet
          title="Select Production Order"
          onClose={() => setOrderSheet(false)}
        >
          <div className="production-issue-sheet">
            <div className="tf-approved-context-search">
              <ApprovedIcon name="search" />
              <input
                aria-label="Find Production Order"
                value={props.orderQuery}
                onChange={(event) => props.setOrderQuery(event.target.value)}
                placeholder="Find Production Order"
              />
            </div>
            <div className="production-issue-options">
              {orders
                .filter(
                  (order) =>
                    validProductionPlan(order, job.entity) && order.status === "planned" &&
                    !job.orderGroups?.some(
                      (group) => group.orderId === order.id,
                    ) &&
                    `${order.name} ${order.reference} ${order.customer?.name || ""}`
                      .toLowerCase()
                      .includes(props.orderQuery.toLowerCase()),
                )
                .map((order) => (
                  <button
                    key={order.id}
                    type="button"
                    disabled={props.orderLoading}
                    onClick={() => {
                      edit((job) => {
                        job.orderGroups!.push({
                          id: crypto.randomUUID(),
                          orderId: order.id,
                          orderRevision: order.revision,
                          snapshot: structuredClone(order),
                        });
                        job.process ||= order.workType;
                      });
                      setOrderSheet(false);
                      setMeta(false);
                    }}
                  >
                    {order.name || order.reference} · {order.reference}
                    <small>
                      {order.workType} ·{" "}
                      {order.items
                        .map(
                          (item) =>
                            `${item.description} ${item.quantity} ${item.unit}`,
                        )
                        .join(" / ")}
                    </small>
                  </button>
                ))}
              {props.orderLoading ? (
                <p role="status">Finding Production Orders…</p>
              ) : null}
              {!props.orderLoading && !orders.length ? (
                <p>No matching active Production Orders.</p>
              ) : null}
              {props.orderNext !== null ? (
                <Button
                  disabled={props.orderLoading}
                  onClick={props.moreOrders}
                >
                  More Production Orders
                </Button>
              ) : null}
            </div>
            <p className="production-caption">
              Only existing uncompleted plans can be issued. Adding a plan does
              not hand over its stock.
            </p>
          </div>
        </Sheet>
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
                    <span>For planned item</span>
                    <select
                      aria-label="For planned item"
                      value={planned}
                      onChange={(event) => setPlanned(event.target.value)}
                    >
                      <option value="">Choose original planned item</option>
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
                <p className="production-caption">Only available stock from {source} can be issued.</p>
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
