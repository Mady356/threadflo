"use client";
import { useState } from "react";
import { ChevronRight, Plus, ScanLine, Share2 } from "lucide-react";
import { available, nextId } from "./domain";
import { ItemPicker, PartyPicker, Scanner } from "./pickers";
import { ActivitySheet, ShareFiles } from "./record-sheets";
import { uid, useDraft, useReview } from "./store";
import type {
  IssueLine,
  JobIssue,
  JobReceive,
  ProductionOrder,
  ReceiveOutput,
} from "./types";
import {
  AttachmentPicker,
  Button,
  Card,
  Empty,
  Field,
  Header,
  ItemRow,
  LinkButton,
  Notes,
  Notice,
  Qty,
  Row,
  SearchBox,
  Section,
  Select,
  Sheet,
  Tag,
  Tabs,
} from "./ui";
export function outstanding(j: JobIssue) {
  return j.lines.some((l) => l.qty - l.returned - l.used - l.waste > 0.00001);
}
export function ProductionModule() {
  const { view } = useReview();
  if (view.screen === "prd-edit") return <OrderEditor />;
  if (view.screen === "prd") return <OrderDetail id={view.id!} />;
  if (view.screen === "issue-edit") return <IssueEditor />;
  if (view.screen === "issue") return <IssueDetail id={view.id!} />;
  if (view.screen === "receive") return <ReceiveEditor id={view.id!} />;
  return <ProductionHome />;
}
function ProductionHome() {
  const { state, go } = useReview(),
    [tab, setTab] = useDraft("production-tab", "Job Issues"),
    [query, setQuery] = useState(""),
    [completed, setCompleted] = useState(false),
    [receive, setReceive] = useState(false);
  const jobs = state.issues.filter(
    (j) =>
      (completed ? !outstanding(j) : outstanding(j)) &&
      `${j.id} ${j.name} ${state.parties.find((p) => p.id === j.workerId)?.name}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <>
      <Header title="Production" root />
      <div className="rv-scroll">
        <div className="rv-page">
          <Tabs
            options={["Job Issues", "Production Orders", "Godown Transfer"]}
            value={tab}
            onChange={setTab}
          />
          {tab === "Job Issues" ? (
            <>
              <div className="rv-spread rv-mb">
                <Button small soft onClick={() => setReceive(true)}>
                  <ScanLine size={15} />
                  Job Receive
                  <ChevronRight size={13} />
                </Button>
                <LinkButton onClick={() => setCompleted(!completed)}>
                  {completed ? "Active issues" : "Completed issues"}
                  <ChevronRight size={13} />
                </LinkButton>
              </div>
              <SearchBox
                value={query}
                onChange={setQuery}
                placeholder="Search issues or karigars"
              />
              <Section
                title={completed ? "Completed handovers" : "With karigars"}
              />
              <Card>
                {jobs.map((j) => {
                  const worker = state.parties.find((p) => p.id === j.workerId);
                  return (
                    <div key={j.id} className="rv-list-button">
                      <button
                        className="rv-list-button rv-grow"
                        onClick={() =>
                          go({
                            module: "Production",
                            screen: "issue",
                            id: j.id,
                          })
                        }
                        style={{ border: 0, padding: 0, minHeight: 45 }}
                      >
                        <span className="rv-avatar">
                          {worker?.name.slice(0, 2).toUpperCase()}
                        </span>
                        <div className="rv-grow">
                          <strong>
                            {worker?.name} · {worker?.work}
                          </strong>
                          <small>{j.name}</small>
                          <small>
                            {j.id} ·{" "}
                            {j.lines
                              .filter(
                                (l) =>
                                  l.qty - l.returned - l.used - l.waste > 0,
                              )
                              .map(
                                (l) =>
                                  `${l.qty - l.returned - l.used - l.waste} ${l.unit}`,
                              )
                              .join(" + ")}{" "}
                            pending
                          </small>
                        </div>
                      </button>
                      {!completed && (
                        <Button
                          small
                          soft
                          onClick={() =>
                            go({
                              module: "Production",
                              screen: "receive",
                              id: j.id,
                            })
                          }
                        >
                          Receive
                        </Button>
                      )}
                    </div>
                  );
                })}
                {!jobs.length && (
                  <Empty>
                    No {completed ? "completed" : "active"} issues match.
                  </Empty>
                )}
              </Card>
            </>
          ) : tab === "Production Orders" ? (
            <>
              <SearchBox
                value={query}
                onChange={setQuery}
                placeholder="Search order, customer or item"
              />
              <Section title="Pending Sales Orders" />
              {state.sales
                .filter(
                  (s) =>
                    s.kind === "SO" &&
                    !state.prds.some((p) => p.sourceOrder === s.id) &&
                    `${s.id} ${s.name}`
                      .toLowerCase()
                      .includes(query.toLowerCase()),
                )
                .map((s) => (
                  <Card key={s.id}>
                    <button
                      className="rv-list-button"
                      onClick={() =>
                        go({
                          module: "Production",
                          screen: "prd-edit",
                          id: s.id,
                        })
                      }
                    >
                      <div className="rv-grow">
                        <strong>
                          {s.id} · {s.customer.name}
                        </strong>
                        <small>
                          {s.name || "Customer order"} · {s.lines.length} items
                        </small>
                      </div>
                      <ChevronRight size={16} />
                    </button>
                  </Card>
                ))}
              <Section title="Production Orders" />
              {state.prds
                .filter((p) =>
                  `${p.id} ${p.name}`
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                )
                .map((p) => (
                  <Card key={p.id}>
                    <button
                      className="rv-list-button"
                      onClick={() =>
                        go({ module: "Production", screen: "prd", id: p.id })
                      }
                    >
                      <div className="rv-grow">
                        <strong>
                          {p.id} · {p.name}
                        </strong>
                        <small>
                          {p.work} · {p.lines.length} items ·{" "}
                          {p.sourceOrder ?? "For stock"}
                        </small>
                      </div>
                      <ChevronRight size={16} />
                    </button>
                  </Card>
                ))}
            </>
          ) : (
            <Transfer />
          )}
        </div>
      </div>
      {tab !== "Godown Transfer" && (
        <div className="rv-dock">
          <Button
            primary
            className="block"
            onClick={() =>
              go({
                module: "Production",
                screen: tab === "Job Issues" ? "issue-edit" : "prd-edit",
              })
            }
          >
            <Plus size={16} />
            New {tab === "Job Issues" ? "Job Issue" : "Production Order"}
          </Button>
        </div>
      )}
      {receive && (
        <Sheet title="Receive from an issue" onClose={() => setReceive(false)}>
          {state.issues.filter(outstanding).map((j) => (
            <Card key={j.id}>
              <button
                className="rv-list-button"
                onClick={() =>
                  go({ module: "Production", screen: "receive", id: j.id })
                }
              >
                <div className="rv-grow">
                  <strong>
                    {j.id} ·{" "}
                    {state.parties.find((p) => p.id === j.workerId)?.name}
                  </strong>
                  <small>{j.name}</small>
                </div>
                <ChevronRight size={16} />
              </button>
            </Card>
          ))}
        </Sheet>
      )}
    </>
  );
}
function OrderEditor() {
  const { state, view, commit, go } = useReview(),
    source = state.sales.find((s) => s.id === view.id && s.kind === "SO"),
    [mode, setMode] = useState(source ? "From Sales Order" : "For Stock"),
    [draft, setDraft, clear] = useDraft<ProductionOrder>(
      `prd-${view.id ?? "new"}`,
      {
        id: nextId("PRD", state.prds, 103),
        name: source?.name ?? "",
        sourceOrder: source?.id,
        work: "Embroidery",
        lines:
          source?.lines
            .filter(
              (l) =>
                l.ownership !== "owned" ||
                l.groups.some((g) => g.work !== "Standard"),
            )
            .map((l) => ({
              id: uid("plan"),
              name: l.name,
              itemId: l.itemId,
              qty: l.groups.length
                ? l.groups
                    .filter((g) => g.work !== "Standard")
                    .reduce((n, g) => n + g.qty, 0)
                : l.qty,
              unit: l.unit,
              instructions: l.groups
                .map((g) => g.work + ": " + g.notes)
                .join("\n"),
              media: l.groups.flatMap((g) => g.media),
              soLineId: l.id,
              ownership: l.ownership,
            })) ?? [],
      },
    ),
    [picker, setPicker] = useState(false),
    [soPicker, setSoPicker] = useState(false),
    [key] = useState(() => uid("prd-confirm"));
  return (
    <>
      <Header title="New production order" subtitle="PRD · Draft" />
      <div className="rv-scroll">
        <div className="rv-page">
          <Tabs
            options={["From Sales Order", "For Stock"]}
            value={mode}
            onChange={(v) => {
              setMode(v);
              if (v === "For Stock")
                setDraft({ ...draft, sourceOrder: undefined });
            }}
          />
          {mode === "From Sales Order" && (
            <Card>
              <div className="rv-spread">
                <div>
                  <p className="rv-caption">Linked sales order</p>
                  <strong>
                    {draft.sourceOrder ?? "Select a pending order"}
                  </strong>
                </div>
                <LinkButton onClick={() => setSoPicker(true)}>
                  Change
                  <ChevronRight size={14} />
                </LinkButton>
              </div>
            </Card>
          )}
          <Select
            label="Work type"
            value={draft.work}
            onChange={(v) => setDraft({ ...draft, work: v })}
            options={[
              "Embroidery",
              "Stitching",
              "Finishing",
              "Alteration",
              "Manufacture",
            ]}
          />
          <Field
            label="Order name (optional)"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          <Section
            title="Items to make"
            action={
              <LinkButton onClick={() => setPicker(true)}>
                <Plus size={13} />
                Add
              </LinkButton>
            }
          />
          {draft.lines.map((l, i) => (
            <Card key={l.id}>
              <ItemRow
                name={l.name}
                code={
                  l.itemId
                    ? state.items.find((item) => item.id === l.itemId)?.code
                    : "Planned output · master not yet created"
                }
                photo={
                  state.items.find((item) => item.id === l.itemId)?.photos[0]
                }
                amount={
                  <Qty
                    value={l.qty}
                    min={1}
                    label={`Planned ${l.name}`}
                    onChange={(qty) =>
                      setDraft({
                        ...draft,
                        lines: draft.lines.map((x, n) =>
                          n === i ? { ...x, qty } : x,
                        ),
                      })
                    }
                  />
                }
              />
              <Notes
                label="Work instructions"
                value={l.instructions}
                onChange={(v) =>
                  setDraft({
                    ...draft,
                    lines: draft.lines.map((x, n) =>
                      n === i ? { ...x, instructions: v } : x,
                    ),
                  })
                }
              />
              <AttachmentPicker
                ids={l.media}
                onChange={(ids) =>
                  setDraft({
                    ...draft,
                    lines: draft.lines.map((x, n) =>
                      n === i ? { ...x, media: ids } : x,
                    ),
                  })
                }
              />
              <LinkButton
                onClick={() =>
                  setDraft({
                    ...draft,
                    lines: draft.lines.filter((x) => x.id !== l.id),
                  })
                }
              >
                Remove planned item
              </LinkButton>
            </Card>
          ))}
          {!draft.lines.length && (
            <Empty>
              Add an intended output or choose a Sales Order. A plan creates no
              stock.
            </Empty>
          )}
          <Button
            className="block rv-mt"
            onClick={() =>
              setDraft({
                ...draft,
                lines: [
                  ...draft.lines,
                  {
                    id: uid("plan"),
                    name: "Custom planned garment",
                    itemId: null,
                    qty: 1,
                    unit: "pcs",
                    instructions: "",
                    media: [],
                    ownership: "custom",
                  },
                ],
              })
            }
          >
            Add custom planned output
          </Button>
          <Notice>
            One multi-item Production Order is the default. Only actual issue
            and receive confirmations move quantities.
          </Notice>
        </div>
      </div>
      <div className="rv-dock">
        <Button
          primary
          className="block"
          onClick={() => {
            if (mode === "From Sales Order" && !draft.sourceOrder) return;
            if (
              commit(key, {
                type: "prd",
                record: { ...draft, id: nextId("PRD", state.prds, 103) },
              })
            ) {
              const id = nextId("PRD", state.prds, 103);
              clear();
              go({ module: "Production", screen: "prd", id });
            }
          }}
        >
          Confirm production order
        </Button>
      </div>
      {picker && (
        <ItemPicker
          title="Add planned item"
          onSelect={(item, qty) =>
            setDraft({
              ...draft,
              lines: [
                ...draft.lines,
                {
                  id: uid("plan"),
                  name: item.name,
                  itemId: item.id,
                  qty,
                  unit: item.unit,
                  instructions: "",
                  media: [],
                  ownership: "owned",
                },
              ],
            })
          }
          onClose={() => setPicker(false)}
        />
      )}{" "}
      {soPicker && (
        <Sheet title="Pending Sales Orders" onClose={() => setSoPicker(false)}>
          {state.sales
            .filter(
              (s) =>
                s.kind === "SO" &&
                !state.prds.some((p) => p.sourceOrder === s.id),
            )
            .map((s) => (
              <Button
                key={s.id}
                className="block rv-mb"
                onClick={() => {
                  setDraft({
                    ...draft,
                    sourceOrder: s.id,
                    name: s.name,
                    lines: s.lines
                      .filter(
                        (l) =>
                          l.ownership !== "owned" ||
                          l.groups.some((g) => g.work !== "Standard"),
                      )
                      .map((l) => ({
                        id: uid("plan"),
                        name: l.name,
                        itemId: l.itemId,
                        qty: l.qty,
                        unit: l.unit,
                        instructions: l.groups
                          .map((g) => g.work + ": " + g.notes)
                          .join("\n"),
                        media: l.groups.flatMap((g) => g.media),
                        soLineId: l.id,
                        ownership: l.ownership,
                      })),
                  });
                  setSoPicker(false);
                }}
              >
                {s.id} · {s.customer.name}
              </Button>
            ))}
        </Sheet>
      )}
    </>
  );
}
function OrderDetail({ id }: { id: string }) {
  const { state, go } = useReview(),
    p = state.prds.find((p) => p.id === id),
    [history, setHistory] = useState(false);
  if (!p) return <Empty>Production Order not found.</Empty>;
  return (
    <>
      <Header title="Production order" subtitle={`${p.id} · ${p.name}`} />
      <div className="rv-scroll">
        <div className="rv-page">
          <Card>
            <Row label="Work" value={p.work} />
            <Row label="Source" value={p.sourceOrder ?? "For stock"} />
          </Card>
          {p.lines.map((l) => (
            <Card key={l.id}>
              <ItemRow
                name={l.name}
                code={
                  l.itemId
                    ? state.items.find((i) => i.id === l.itemId)?.code
                    : "Custom planned output"
                }
                photo={state.items.find((i) => i.id === l.itemId)?.photos[0]}
                amount={`${l.qty} ${l.unit}`}
              />
              <p className="rv-muted">{l.instructions}</p>
            </Card>
          ))}
          <Section title="Linked handovers" />
          {state.issues
            .filter((j) => j.prdIds.includes(id))
            .map((j) => (
              <Button
                className="block rv-mb"
                key={j.id}
                onClick={() =>
                  go({ module: "Production", screen: "issue", id: j.id })
                }
              >
                {j.id} · {state.parties.find((w) => w.id === j.workerId)?.name}
                <ChevronRight size={14} />
              </Button>
            ))}
          <LinkButton onClick={() => setHistory(true)}>
            Activity history
          </LinkButton>
        </div>
      </div>
      <div className="rv-dock">
        <Button
          primary
          className="block"
          onClick={() =>
            go({ module: "Production", screen: "issue-edit", id: p.id })
          }
        >
          Create Job Issue
        </Button>
      </div>
      {history && <ActivitySheet id={id} onClose={() => setHistory(false)} />}
    </>
  );
}
function IssueEditor() {
  const { state, view, commit, go } = useReview(),
    [draft, setDraft, clear] = useDraft<JobIssue>(`issue-${view.id ?? "new"}`, {
      id: nextId("JI", state.issues, 1042),
      name: "",
      workerId: "",
      date: "2026-11-01",
      due: "",
      lines: [],
      prdIds: view.id ? [view.id] : [],
      instructions: "",
      instructionVersion: 1,
    }),
    [location, setLocation] = useState(state.business.godown),
    [sheet, setSheet] = useState(""),
    [targetPrd, setTargetPrd] = useState(draft.prdIds[0] ?? ""),
    [scannedItemId, setScannedItemId] = useState(""),
    [key] = useState(() => uid("issue-confirm"));
  function material(itemId: string, qty: number, prdId = targetPrd) {
    const item = state.items.find((i) => i.id === itemId)!;
    if (!prdId) return;
    const old = draft.lines.find(
      (l) =>
        l.prdId === prdId && l.sourceType === "item" && l.sourceId === itemId,
    );
    const lines = old
      ? draft.lines.map((l) => (l.id === old.id ? { ...l, qty } : l))
      : [
          ...draft.lines,
          {
            id: uid("issue-line"),
            prdId,
            sourceId: itemId,
            sourceType: "item" as const,
            name: item.name,
            code: item.code,
            qty,
            unit: item.unit,
            returned: 0,
            used: 0,
            waste: 0,
            location,
          },
        ];
    setDraft({ ...draft, lines });
  }
  return (
    <>
      <Header title="New job issue" subtitle="Draft · one karigar handover" />
      <div className="rv-scroll">
        <div className="rv-page">
          <div className="rv-field">
            <span>Karigar *</span>
            <Button className="block" onClick={() => setSheet("worker")}>
              {state.parties.find((w) => w.id === draft.workerId)?.name ??
                "Select karigar / New karigar"}
              <ChevronRight size={14} />
            </Button>
          </div>
          <div className="rv-grid2">
            <Select
              label="From"
              value={location}
              onChange={(v) => {
                setLocation(v);
                setDraft({
                  ...draft,
                  lines: draft.lines.map((l) => ({ ...l, location: v })),
                });
              }}
              options={state.locations}
            />
            <Field
              label="Due date (optional)"
              type="date"
              value={draft.due}
              onChange={(e) => setDraft({ ...draft, due: e.target.value })}
            />
          </div>
          <Field
            label="Issue name (optional)"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          <Section
            title="Production Orders"
            action={
              <LinkButton onClick={() => setSheet("prd")}>
                <Plus size={13} />
                Add PRD
              </LinkButton>
            }
          />
          {draft.prdIds.map((prdId) => {
            const p = state.prds.find((p) => p.id === prdId);
            return p ? (
              <Card key={prdId}>
                <div className="rv-spread">
                  <strong>
                    {p.id} · {p.name}
                  </strong>
                  <LinkButton
                    onClick={() =>
                      go({ module: "Production", screen: "prd", id: p.id })
                    }
                  >
                    View PRD
                  </LinkButton>
                </div>
                <p className="rv-caption">{p.work}</p>
                {p.lines.map((l) => {
                  const selected = draft.lines.find(
                      (x) =>
                        x.prdId === prdId &&
                        x.sourceId === l.itemId &&
                        x.sourceType === "item",
                    ),
                    item = state.items.find((i) => i.id === l.itemId);
                  return (
                    <div className="rv-mt" key={l.id}>
                      <p className="rv-muted">
                        {l.name} · {l.qty} {l.unit} planned
                      </p>
                      {item ? (
                        <Row
                          label="Send quantity"
                          value={
                            <Qty
                              value={selected?.qty ?? 0}
                              max={Math.min(l.qty, available(item, location))}
                              label={`Send ${l.name}`}
                              onChange={(q) => material(item.id, q, prdId)}
                            />
                          }
                        />
                      ) : (
                        <p className="rv-caption">
                          Select actual stock, WIP or customer custody below.
                        </p>
                      )}
                      <p className="rv-caption">{l.instructions}</p>
                    </div>
                  );
                })}
                <Section
                  title="Materials handed over"
                  action={
                    <LinkButton
                      onClick={() => {
                        setTargetPrd(prdId);
                        setSheet("material");
                      }}
                    >
                      Add line
                    </LinkButton>
                  }
                />
                {draft.lines
                  .filter((l) => l.prdId === prdId && l.qty > 0)
                  .map((l) => (
                    <div key={l.id}>
                      <ItemRow
                        name={l.name}
                        code={`${l.code} · ${l.location}`}
                        photo={
                          state.items.find((i) => i.id === l.sourceId)
                            ?.photos[0]
                        }
                        amount={`${l.qty} ${l.unit}`}
                      />
                      <div className="rv-spread">
                        <Qty
                          value={l.qty}
                          label={`Material ${l.name}`}
                          step={l.unit === "m" ? 0.5 : 1}
                          onChange={(qty) =>
                            setDraft({
                              ...draft,
                              lines: draft.lines.map((x) =>
                                x.id === l.id ? { ...x, qty } : x,
                              ),
                            })
                          }
                        />
                        <LinkButton
                          onClick={() =>
                            setDraft({
                              ...draft,
                              lines: draft.lines.filter((x) => x.id !== l.id),
                            })
                          }
                        >
                          Remove
                        </LinkButton>
                      </div>
                    </div>
                  ))}
                <div className="rv-spread">
                  <LinkButton
                    onClick={() => {
                      setTargetPrd(prdId);
                      setSheet("scan");
                    }}
                  >
                    <ScanLine size={14} />
                    Scan barcode
                  </LinkButton>
                  <LinkButton
                    onClick={() => {
                      setTargetPrd(prdId);
                      setSheet("material");
                    }}
                  >
                    <Plus size={14} />
                    Add material
                  </LinkButton>
                </div>
                <LinkButton
                  onClick={() => {
                    setTargetPrd(prdId);
                    setSheet("other-source");
                  }}
                >
                  Select WIP / customer custody
                </LinkButton>
              </Card>
            ) : null;
          })}
          {!draft.prdIds.length && (
            <Empty>
              Select the first Production Order. Materials are added only from
              actual stock.
            </Empty>
          )}
          <Notes
            label="Handover instructions (optional)"
            value={draft.instructions}
            onChange={(v) => setDraft({ ...draft, instructions: v })}
          />
        </div>
      </div>
      <div className="rv-dock">
        <Button
          primary
          className="block"
          onClick={() => {
            const record = {
              ...draft,
              id: nextId("JI", state.issues, 1042),
              lines: draft.lines.filter((l) => l.qty > 0),
            };
            if (commit(key, { type: "issue", record })) {
              clear();
              go({ module: "Production", screen: "issue", id: record.id });
            }
          }}
        >
          Confirm job issue
        </Button>
      </div>
      {sheet === "worker" && (
        <PartyPicker
          kind="Karigars"
          onSelect={(p) => setDraft({ ...draft, workerId: p.id })}
          onClose={() => setSheet("")}
        />
      )}{" "}
      {sheet === "prd" && (
        <Sheet title="Select Production Order" onClose={() => setSheet("")}>
          {state.prds
            .filter((p) => !draft.prdIds.includes(p.id))
            .map((p) => (
              <Button
                key={p.id}
                className="block rv-mb"
                onClick={() => {
                  setDraft({ ...draft, prdIds: [...draft.prdIds, p.id] });
                  setSheet("");
                }}
              >
                {p.id} · {p.name}
              </Button>
            ))}
        </Sheet>
      )}
      {sheet === "material" && (
        <ItemPicker
          title="Add material"
          initialItemId={scannedItemId}
          initialQty={
            draft.lines.find(
              (l) => l.sourceId === scannedItemId && l.prdId === targetPrd,
            )?.qty ?? 1
          }
          location={location}
          onSelect={(item, qty) => material(item.id, qty)}
          onClose={() => {
            setScannedItemId("");
            setSheet("");
          }}
        />
      )}{" "}
      {sheet === "scan" && (
        <Scanner
          onSelect={(i) => {
            setScannedItemId(i.id);
            setSheet("material");
          }}
          onClose={() => setSheet("material")}
        />
      )}{" "}
      {sheet === "other-source" && (
        <Sheet title="WIP & customer custody" onClose={() => setSheet("")}>
          {[
            ...state.wip
              .filter((w) => w.qty > 0)
              .map((w) => ({
                id: w.id,
                name: w.name,
                qty: w.qty,
                unit: w.unit,
                kind: "wip" as const,
              })),
            ...state.custody
              .filter((c) => c.qty > 0 && c.location === location)
              .map((c) => ({
                id: c.id,
                name: c.name,
                qty: c.qty,
                unit: "pcs",
                kind: "custody" as const,
              })),
          ].map((s) => (
            <Button
              className="block rv-mb"
              key={s.id}
              onClick={() => {
                const existing = draft.lines.find(
                  (l) => l.sourceId === s.id && l.prdId === targetPrd,
                );
                if (!existing)
                  setDraft({
                    ...draft,
                    lines: [
                      ...draft.lines,
                      {
                        id: uid("issue-line"),
                        prdId: targetPrd,
                        sourceId: s.id,
                        sourceType: s.kind,
                        name: s.name,
                        code: s.id,
                        qty: 1,
                        unit: s.unit,
                        returned: 0,
                        used: 0,
                        waste: 0,
                        location,
                      },
                    ],
                  });
                setSheet("");
              }}
            >
              {s.name} · {s.id} · {s.qty} {s.unit}
            </Button>
          ))}
          {!state.wip.length && !state.custody.length && (
            <Empty>
              No eligible WIP or physically received customer garments.
            </Empty>
          )}
        </Sheet>
      )}
    </>
  );
}
function IssueDetail({ id }: { id: string }) {
  const { state, go } = useReview(),
    j = state.issues.find((j) => j.id === id),
    [sheet, setSheet] = useState("");
  if (!j) return <Empty>Job Issue not found.</Empty>;
  const worker = state.parties.find((w) => w.id === j.workerId);
  const text = issueText(
    state.business.name,
    j,
    worker?.name ?? "",
    state.prds,
  );
  return (
    <>
      <Header title="Job issue" subtitle={`${id} · ${worker?.name}`} />
      <div className="rv-scroll">
        <div className="rv-page">
          <Card>
            <Row label="Karigar" value={worker?.name} />
            <Row label="Issue date" value={j.date} />
            <Row label="Due" value={j.due || "Not specified"} />
          </Card>
          {j.prdIds.map((id) => (
            <Card key={id}>
              <LinkButton
                onClick={() => go({ module: "Production", screen: "prd", id })}
              >
                {id} · {state.prds.find((p) => p.id === id)?.name}
                <ChevronRight size={14} />
              </LinkButton>
              {j.lines
                .filter((l) => l.prdId === id)
                .map((l) => (
                  <div key={l.id}>
                    <ItemRow
                      name={l.name}
                      code={l.code}
                      amount={`${l.qty} ${l.unit} sent`}
                    />
                    <Row
                      label={`Returned ${l.returned} · used ${l.used} · waste ${l.waste}`}
                      value={
                        <strong>
                          {l.qty - l.returned - l.used - l.waste} {l.unit}{" "}
                          outstanding
                        </strong>
                      }
                    />
                  </div>
                ))}
            </Card>
          ))}
          <p className="rv-muted">{j.instructions}</p>
          <div className="rv-grid2 rv-mt">
            <Button onClick={() => setSheet("preview")}>Slip preview</Button>
            <Button onClick={() => setSheet("share")}>
              <Share2 size={14} />
              Share slip
            </Button>
          </div>
          <LinkButton onClick={() => setSheet("history")}>
            Activity history
          </LinkButton>
        </div>
      </div>
      {outstanding(j) && (
        <div className="rv-dock">
          <Button
            primary
            className="block"
            onClick={() =>
              go({ module: "Production", screen: "receive", id: j.id })
            }
          >
            Receive from this issue
          </Button>
        </div>
      )}
      {sheet === "history" && (
        <ActivitySheet id={id} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "preview" && (
        <Sheet
          title="Issue slip preview"
          subtitle="Printing does not move stock"
          onClose={() => setSheet("")}
          footer={
            <Button onClick={() => setSheet("share")}>Save / share slip</Button>
          }
        >
          <pre className="rv-slip-text">{text}</pre>
        </Sheet>
      )}
      {sheet === "share" && (
        <ShareFiles slip={{ name: j.id, text }} onClose={() => setSheet("")} />
      )}
    </>
  );
}
export function issueText(
  business: string,
  j: JobIssue,
  worker: string,
  prds: ProductionOrder[],
) {
  return (
    `${business}\nJOB ISSUE · ${j.id}\n${j.name}\nKarigar: ${worker}\nIssued: ${j.date}   Due: ${j.due || "—"}\n\n` +
    j.prdIds
      .map((id) => {
        const p = prds.find((p) => p.id === id);
        return (
          `${id} · ${p?.name}\nMATERIALS HANDED OVER\n` +
          j.lines
            .filter((l) => l.prdId === id)
            .map(
              (l) =>
                `${l.name}\n${l.code}\nOriginal ${l.qty} ${l.unit}; outstanding ${l.qty - l.returned - l.used - l.waste} ${l.unit}`,
            )
            .join("\n\n") +
          `\nEXPECTED OUTPUTS (PLAN ONLY)\n${p?.lines.map((l) => `${l.name} · ${l.qty} ${l.unit}\n${l.instructions}`).join("\n")}`
        );
      })
      .join("\n\n") +
    `\n\nHandover instructions: ${j.instructions}\nInstruction version: ${j.instructionVersion}\n\nFictional design-review document. No physical print job was sent.`
  );
}
function ReceiveEditor({ id }: { id: string }) {
  const { state, commit, go } = useReview(),
    j = state.issues.find((j) => j.id === id)!,
    [draft, setDraft, clear] = useDraft(`receive-${id}`, {
      reconcile:
        j?.lines.map((l) => ({
          lineId: l.id,
          returned: 0,
          used: 0,
          waste: 0,
        })) ?? [],
      outputs: [] as ReceiveOutput[],
    }),
    [output, setOutput] = useState<ReceiveOutput | null>(null),
    [key] = useState(() => uid("receive-confirm"));
  if (!j) return <Empty>Original Job Issue unavailable.</Empty>;
  return (
    <>
      <Header
        title="Receive from job"
        subtitle={`${j.id} · ${state.parties.find((w) => w.id === j.workerId)?.name}`}
      />
      <div className="rv-scroll">
        <div className="rv-page">
          <Card>
            <strong>{j.name}</strong>
            <p className="rv-caption">{j.prdIds.join(" · ")}</p>
            <Row label="Original handover" value={j.date} />
          </Card>
          <Section title="Reconcile materials" />
          {j.lines.map((l) => {
            const row = draft.reconcile.find((r) => r.lineId === l.id)!;
            const left = l.qty - l.returned - l.used - l.waste;
            return (
              <Card key={l.id}>
                <strong>{l.name}</strong>
                <p className="rv-caption">
                  {l.code} · {left} {l.unit} still with karigar
                </p>
                {(["returned", "used", "waste"] as const).map((field, i) => (
                  <Row
                    key={field}
                    label={
                      [
                        "Returned unused / unchanged",
                        "Used in work",
                        "Waste / loss",
                      ][i]
                    }
                    value={
                      <Qty
                        label={`${field} ${l.name}`}
                        value={row[field]}
                        step={l.unit === "m" ? 0.5 : 1}
                        max={left}
                        onChange={(n) =>
                          setDraft({
                            ...draft,
                            reconcile: draft.reconcile.map((r) =>
                              r.lineId === l.id ? { ...r, [field]: n } : r,
                            ),
                          })
                        }
                      />
                    }
                  />
                ))}
              </Card>
            );
          })}
          <Section
            title="Received outputs"
            action={
              <LinkButton
                onClick={() =>
                  setOutput({
                    id: uid("output"),
                    prdId: j.prdIds[0],
                    name: "",
                    itemId: null,
                    qty: 1,
                    unit: "pcs",
                    stage: "Finished",
                    location: state.business.godown,
                    photos: [],
                  })
                }
              >
                <Plus size={13} />
                Add item
              </LinkButton>
            }
          />
          {draft.outputs.map((o) => (
            <Card key={o.id}>
              <ItemRow
                name={o.name}
                code={
                  o.itemId
                    ? state.items.find((i) => i.id === o.itemId)?.code
                    : `${o.id} · ${o.stage}`
                }
                amount={`${o.qty} ${o.unit}`}
              />
              <LinkButton
                onClick={() =>
                  setDraft({
                    ...draft,
                    outputs: draft.outputs.filter((x) => x.id !== o.id),
                  })
                }
              >
                Remove output
              </LinkButton>
            </Card>
          ))}
          <Notice>
            Partial receipts leave all other source quantities outstanding.
            Customer-owned garments return as custody; they never become
            saleable inventory.
          </Notice>
        </div>
      </div>
      <div className="rv-dock">
        <Button
          primary
          className="block"
          onClick={() => {
            const record: JobReceive = {
              id: nextId("JR", state.receives, 601),
              issueId: id,
              date: new Date().toISOString(),
              outputs: draft.outputs,
            };
            if (
              commit(key, {
                type: "receive",
                record,
                reconcile: draft.reconcile,
              })
            ) {
              clear();
              go({ module: "Production", screen: "issue", id });
            }
          }}
        >
          Confirm receive
        </Button>
      </div>
      {output && (
        <Sheet
          title="Add received item"
          onClose={() => setOutput(null)}
          footer={
            <Button
              primary
              onClick={() => {
                if (
                  !output.name.trim() ||
                  output.qty <= 0 ||
                  (output.stage === "Finished" && !output.itemId)
                )
                  return;
                setDraft({ ...draft, outputs: [...draft.outputs, output] });
                setOutput(null);
              }}
            >
              Add received item
            </Button>
          }
        >
          <Tabs
            options={["Intermediate WIP", "Finished"]}
            value={output.stage}
            onChange={(v) =>
              setOutput({
                ...output,
                stage: v as ReceiveOutput["stage"],
                itemId: null,
              })
            }
          />
          {output.stage === "Finished" ? (
            <Select
              label="Actual finished variant *"
              value={output.itemId ?? ""}
              onChange={(id) => {
                const i = state.items.find((i) => i.id === id)!;
                setOutput({
                  ...output,
                  itemId: id,
                  name: i.name,
                  unit: i.unit,
                });
              }}
              options={[
                { value: "", label: "Select fully coded existing item" },
                ...state.items
                  .filter((i) => i.group === "Finished")
                  .map((i) => ({
                    value: i.id,
                    label: `${i.name} · ${i.code}`,
                  })),
              ]}
            />
          ) : (
            <Field
              label="Intermediate output description *"
              value={output.name}
              onChange={(e) => setOutput({ ...output, name: e.target.value })}
            />
          )}
          <Select
            label="Linked production order"
            value={output.prdId}
            onChange={(v) => setOutput({ ...output, prdId: v })}
            options={j.prdIds}
          />
          <div className="rv-grid2">
            <Field
              label="Quantity"
              type="number"
              min="0.001"
              step="0.001"
              value={output.qty}
              onChange={(e) =>
                setOutput({ ...output, qty: Number(e.target.value) })
              }
            />
            <Select
              label="Unit"
              value={output.unit}
              onChange={(v) => setOutput({ ...output, unit: v })}
              options={["pcs", "m", "sets"]}
            />
          </div>
          <Select
            label="Receive into"
            value={output.location}
            onChange={(v) => setOutput({ ...output, location: v })}
            options={state.locations}
          />
          <AttachmentPicker
            label="Photo (optional)"
            ids={output.photos}
            onChange={(ids) => setOutput({ ...output, photos: ids })}
          />
          <p className="rv-caption">
            A new Item Master may be saved with a complete code and zero stock
            before selecting it here.
          </p>
        </Sheet>
      )}
    </>
  );
}
function Transfer() {
  const { state, commit, toast } = useReview(),
    [itemId, setItemId] = useState(state.items[0].id),
    [from, setFrom] = useState(state.business.godown),
    [to, setTo] = useState("Showroom"),
    [qty, setQty] = useState(1),
    [key, setKey] = useState(() => uid("transfer"));
  const item = state.items.find((i) => i.id === itemId)!;
  return (
    <>
      <Section title="Godown Transfer" />
      <Select
        label="Item / variant"
        value={itemId}
        onChange={setItemId}
        options={state.items.map((i) => ({
          value: i.id,
          label: `${i.name} · ${i.code}`,
        }))}
      />
      <div className="rv-grid2">
        <Select
          label="From"
          value={from}
          onChange={setFrom}
          options={state.locations}
        />
        <Select
          label="To"
          value={to}
          onChange={setTo}
          options={state.locations}
        />
      </div>
      <Card>
        <Row
          label={`${available(item, from)} ${item.unit} available`}
          value={
            <Qty
              value={qty}
              min={1}
              max={available(item, from)}
              onChange={setQty}
            />
          }
        />
      </Card>
      <Button
        primary
        className="block"
        onClick={() => {
          if (
            commit(key, {
              type: "transfer",
              id: nextId("TRF", state.transfers, 301),
              itemId,
              from,
              to,
              qty,
            })
          ) {
            toast(
              "Transfer recorded once. Receipt prices and stock identity were preserved.",
            );
            setKey(uid("transfer"));
          }
        }}
      >
        Confirm transfer
      </Button>
      <Section title="Recent transfers" />
      {state.transfers.map((t) => (
        <Card key={t.id}>
          <strong>{t.id}</strong>
          <p className="rv-muted">
            {state.items.find((i) => i.id === t.itemId)?.name} · {t.qty}
          </p>
          <Row label={t.from} value={`→ ${t.to}`} />
        </Card>
      ))}
      {!state.transfers.length && (
        <p className="rv-muted">No transfers recorded in this review.</p>
      )}
    </>
  );
}
