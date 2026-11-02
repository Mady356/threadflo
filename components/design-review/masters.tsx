"use client";
import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Plus,
  Printer,
  Settings,
  Usb,
  X,
} from "lucide-react";
import {
  advanceAvailable,
  available,
  balance,
  codePreview,
  money,
  nextId,
} from "./domain";
import { seedItems } from "./fixtures";
import { PartyPicker } from "./pickers";
import { issueText, outstanding } from "./production";
import { ActivitySheet, PaymentSheet, ShareFiles } from "./record-sheets";
import { uid, useDraft, useReview } from "./store";
import type { Item, Party, PartyKind, Rule } from "./types";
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
  Photo,
  Qty,
  Row,
  SearchBox,
  Section,
  Select,
  Sheet,
  Tag,
  Tabs,
} from "./ui";
export function MoreModule() {
  const { view } = useReview();
  switch (view.screen) {
    case "masters":
      return <MastersHome />;
    case "items":
      return <ItemsList />;
    case "item":
      return <ItemDetail id={view.id!} />;
    case "item-edit":
      return <AddItem id={view.id} />;
    case "parties":
      return <PartyList kind={view.id as PartyKind} />;
    case "party":
      return <PartyDetail id={view.id!} />;
    case "godowns":
      return <Godowns />;
    case "godown":
      return <GodownDetail id={view.id!} />;
    case "settings":
      return <SettingsHome />;
    case "codes":
      return <Codes />;
    case "business":
      return <BusinessDetails />;
    case "documents":
      return <DocumentSettings />;
    case "connections":
      return <Connections />;
    case "onboarding":
      return <Onboarding />;
    default:
      return <MoreHome />;
  }
}
function MenuRow({
  title,
  subtitle,
  onClick,
}: {
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button className="rv-list-button" onClick={onClick}>
      <div className="rv-grow">
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </div>
      <ChevronRight size={16} />
    </button>
  );
}
function MoreHome() {
  const { go } = useReview();
  return (
    <>
      <Header title="More" root />
      <div className="rv-scroll">
        <div className="rv-page">
          <h1 className="rv-title rv-mb">More</h1>
          <Card>
            <MenuRow
              title="Masters"
              subtitle="Items, Customers, Suppliers, Karigars, Godowns"
              onClick={() => go({ module: "More", screen: "masters" })}
            />
            <MenuRow
              title="Business Settings"
              subtitle="Business details, Codes & Names, Documents"
              onClick={() => go({ module: "More", screen: "settings" })}
            />
            <MenuRow
              title="Connections & Import/Export"
              subtitle="Threadflo Bridge, Tally & exception review"
              onClick={() => go({ module: "More", screen: "connections" })}
            />
          </Card>
          <p className="rv-caption">Design review · fictional local records</p>
        </div>
      </div>
    </>
  );
}
function MastersHome() {
  const { go } = useReview();
  return (
    <>
      <Header title="Masters" subtitle="Shared records across Threadflo" />
      <div className="rv-scroll">
        <div className="rv-page">
          <Card>
            <MenuRow
              title="Items & Stock"
              subtitle="Variants, quantities, prices & history"
              onClick={() => go({ module: "More", screen: "items" })}
            />
            {(["Customers", "Suppliers", "Karigars"] as PartyKind[]).map(
              (kind) => (
                <MenuRow
                  key={kind}
                  title={kind}
                  subtitle={
                    kind === "Karigars"
                      ? "Active work, completed work & account"
                      : "Contact details, linked records & account"
                  }
                  onClick={() =>
                    go({ module: "More", screen: "parties", id: kind })
                  }
                />
              ),
            )}
            <MenuRow
              title="Godowns"
              subtitle="Internal stock locations & movements"
              onClick={() => go({ module: "More", screen: "godowns" })}
            />
          </Card>
        </div>
      </div>
    </>
  );
}
function ItemsList() {
  const { state, go } = useReview(),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("All"),
    items = state.items.filter(
      (i) =>
        `${i.name} ${i.code} ${i.aliases.join(" ")} ${i.article} ${i.barcode} ${i.occasion} ${i.colour} ${i.size}`
          .toLowerCase()
          .includes(query.toLowerCase()) &&
        (filter === "All" || i.group === filter),
    );
  return (
    <>
      <Header title="Items & Stock" subtitle="Masters · Current store" />
      <div className="rv-scroll">
        <div className="rv-page">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search name, code, attribute or barcode"
          />
          <Tabs
            options={["All", "Purchased", "Finished"]}
            value={filter}
            onChange={setFilter}
          />
          <Button
            primary
            className="block rv-mb"
            onClick={() => go({ module: "More", screen: "item-edit" })}
          >
            <Plus size={15} />
            Add item
          </Button>
          {items.map((i) => (
            <ItemRow
              key={i.id}
              name={i.name}
              code={`${i.code} · ${i.colour} · ${i.size}`}
              photo={i.photos[0]}
              amount={`${available(i)} available`}
              onClick={() => go({ module: "More", screen: "item", id: i.id })}
            />
          ))}
          {!items.length && (
            <Empty>
              No matching items. Partial codes only suggest matches.
            </Empty>
          )}
          <p className="rv-caption rv-mt">
            Select a variant to see stock, receipt cohorts and linked history.
          </p>
        </div>
      </div>
    </>
  );
}
function AddItem({ id }: { id?: string }) {
  const { state, commit, go } = useReview(),
    base = state.items.find((i) => i.id === id),
    [draft, setDraft, clear] = useDraft<Item>(
      `add-item-${id ?? "new"}`,
      base
        ? {
            ...base,
            id: uid("variant"),
            code: "",
            barcode: "",
            size: "",
            cohorts: [],
            held: 0,
            heldCohorts: [],
          }
        : {
            ...seedItems[0],
            id: uid("item"),
            design: uid("design"),
            name: "",
            code: "",
            barcode: "",
            colour: "",
            size: "",
            occasion: "",
            photos: [],
            cohorts: [],
            designNo: String(
              Math.max(...state.items.map((i) => Number(i.designNo) || 0)) + 1,
            ).padStart(5, "0"),
            aliases: [],
          },
    ),
    [rule] = useState(() =>
      structuredClone(
        base?.codeRule ?? state.rules.find((r) => r.group === draft.group)!,
      ),
    ),
    [activeRule, setActiveRule] = useState(rule),
    [key] = useState(() => uid("item-save")),
    [customValues, setCustomValues] = useState<Record<string, string>>({});
  const typeCodes: Record<string, string> = Object.fromEntries(
    state.productTypes.map((t) => [t.name, t.code]),
  );
  const values: Record<string, string> = {
    "Product type": typeCodes[draft.type] ?? draft.type,
    Supplier: state.parties.find((p) => p.id === draft.supplier)?.code ?? "",
    "Supplier article": draft.article,
    Designer: draft.designer,
    "Design no.": draft.designNo,
    Colour: draft.colour,
    Size: draft.size,
    Occasion: draft.occasion,
    ...customValues,
  };
  const missing = activeRule.blocks.filter((b) =>
    b === "Fixed text" ? !activeRule.custom[b] : !values[b]?.trim(),
  );
  const code = codePreview(activeRule, values);
  const changeGroup = (group: string) => {
    setDraft({ ...draft, group: group as Item["group"] });
    setActiveRule(structuredClone(state.rules.find((r) => r.group === group)!));
  };
  return (
    <>
      <Header
        title={id ? "Add variant" : "Add item"}
        subtitle="New Item Master entry · zero stock"
      />
      <div className="rv-scroll">
        <div className="rv-page">
          <Select
            label="Product type"
            value={draft.type}
            onChange={(type) => setDraft({ ...draft, type })}
            options={Object.keys(typeCodes)}
          />
          <Field
            label="Item name *"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          <Tabs
            options={["Purchased", "Finished"]}
            value={draft.group}
            onChange={changeGroup}
          />
          {draft.group === "Purchased" ? (
            <>
              <Select
                label="Supplier"
                value={draft.supplier}
                onChange={(supplier) => setDraft({ ...draft, supplier })}
                options={state.parties
                  .filter((p) => p.kind === "Suppliers")
                  .map((p) => ({
                    value: p.id,
                    label: `${p.name} · ${p.code}`,
                  }))}
              />
              <Field
                label="Supplier article code"
                value={draft.article}
                onChange={(e) =>
                  setDraft({ ...draft, article: e.target.value })
                }
                hint="Keep significant leading zeros and punctuation."
              />
            </>
          ) : (
            <div className="rv-grid2">
              <Select
                label="Designer / studio"
                value={draft.designer}
                onChange={(designer) => setDraft({ ...draft, designer })}
                options={state.designers.map((d) => ({
                  value: d.code,
                  label: `${d.name} · ${d.code}`,
                }))}
              />
              <Field
                label="Design no."
                value={draft.designNo}
                readOnly
                hint={
                  base
                    ? "Reuses this design’s number"
                    : "Automatic, business-wide sequence"
                }
              />
            </div>
          )}
          <div className="rv-grid2">
            <Field
              label={`Colour${activeRule.blocks.includes("Colour") ? " *" : ""}`}
              placeholder="Actual colour name"
              value={draft.colour}
              onChange={(e) => setDraft({ ...draft, colour: e.target.value })}
            />
            <Field
              label={`Size${activeRule.blocks.includes("Size") ? " *" : ""}`}
              placeholder="Actual size value"
              value={draft.size}
              onChange={(e) => setDraft({ ...draft, size: e.target.value })}
            />
          </div>
          {draft.group === "Finished" && (
            <Field
              label={`Product occasion${activeRule.blocks.includes("Occasion") ? " *" : " (optional)"}`}
              value={draft.occasion}
              onChange={(e) => setDraft({ ...draft, occasion: e.target.value })}
              hint="Describes the product. It does not populate a shopper’s occasion."
            />
          )}
          {activeRule.blocks
            .filter(
              (b) =>
                ![
                  "Product type",
                  "Supplier",
                  "Supplier article",
                  "Designer",
                  "Design no.",
                  "Colour",
                  "Size",
                  "Occasion",
                  "Fixed text",
                ].includes(b),
            )
            .map((b) => (
              <Field
                key={b}
                label={`${b} *`}
                value={customValues[b] ?? ""}
                onChange={(e) =>
                  setCustomValues({ ...customValues, [b]: e.target.value })
                }
              />
            ))}
          <Card>
            <span className="rv-caption">
              Business item code · live preview · rule v{activeRule.version}
            </span>
            <strong className="rv-code">
              {missing.length ? `Complete: ${missing.join(", ")}` : code}
            </strong>
          </Card>
          <div className="rv-grid2">
            <Field
              label="Fabric / material (optional)"
              value={draft.fabric}
              onChange={(e) => setDraft({ ...draft, fabric: e.target.value })}
            />
            <Select
              label="Unit"
              value={draft.unit}
              onChange={(unit) => setDraft({ ...draft, unit })}
              options={["pcs", "m", "sets", "spools"]}
            />
          </div>
          <AttachmentPicker
            label="Main photo & ordered gallery (optional)"
            ids={draft.photos}
            onChange={(photos) => setDraft({ ...draft, photos })}
          />
          <p className="rv-caption">
            Saving creates a fully coded master with zero stock. Physical
            quantities enter through a confirmed receipt.
          </p>
        </div>
      </div>
      <div className="rv-dock">
        <Button
          primary
          className="block"
          disabled={missing.length > 0 || !draft.name.trim()}
          onClick={() => {
            if (
              commit(key, {
                type: "item",
                record: {
                  ...draft,
                  code,
                  ruleVersion: activeRule.version,
                  codeRule: activeRule,
                  customFields: customValues,
                },
              })
            ) {
              clear();
              go({ module: "More", screen: "item", id: draft.id });
            }
          }}
        >
          Save item
        </Button>
      </div>
    </>
  );
}
function ItemDetail({ id }: { id: string }) {
  const { state, commit, go, toast } = useReview(),
    item = state.items.find((i) => i.id === id),
    [sheet, setSheet] = useState(""),
    [price, setPrice] = useState(0),
    [scope, setScope] = useState(""),
    [cohort, setCohort] = useState(""),
    [qty, setQty] = useState(1),
    [reason, setReason] = useState(""),
    [edited, setEdited] = useState<Item | null>(null);
  if (!item) return <Empty>Item not found.</Empty>;
  return (
    <>
      <Header title="Item details" subtitle={item.code} />
      <div className="rv-scroll">
        <div className="rv-page">
          <Photo id={item.photos[0]} large />
          <div className="rv-spread rv-mt">
            <h1 className="rv-title">{item.name}</h1>
            <Tag>{available(item)} available</Tag>
          </div>
          <p className="rv-caption">
            {item.colour} · {item.size} · {item.fabric}
          </p>
          <Card className="rv-mt">
            <Row
              label="Business code"
              value={<span className="rv-caption">{item.code}</span>}
            />
            <Row label="Barcode" value={item.barcode} />
            <Row label="Product occasion" value={item.occasion || "Not set"} />
            <Row
              label="Held / unavailable"
              value={`${item.held} ${item.unit}`}
            />
          </Card>
          <Section title="Stock by godown" />
          {state.locations.map((loc) => (
            <Row
              key={loc}
              label={loc}
              value={`${available(item, loc)} ${item.unit}`}
            />
          ))}
          <Section
            title="Preset prices & receipt cohorts"
            action={
              <LinkButton
                onClick={() => {
                  setPrice(
                    (item.cohorts.find((c) => c.qty > 0)?.price ?? 0) / 100,
                  );
                  setSheet("price");
                }}
              >
                Edit price
              </LinkButton>
            }
          />
          {item.cohorts
            .filter((c) => c.qty > 0)
            .map((c) => (
              <Card key={c.id}>
                <Row
                  label={`${c.qty} ${item.unit} · ${c.location}`}
                  value={
                    c.price === null ? (
                      <Tag tone="warn">Price pending</Tag>
                    ) : (
                      money(c.price)
                    )
                  }
                />
                <p className="rv-caption">
                  {c.origin} · {c.date.slice(0, 10)}
                </p>
              </Card>
            ))}
          <div className="rv-grid2 rv-mt">
            <Button
              onClick={() => {
                setEdited(structuredClone(item));
                setSheet("edit");
              }}
            >
              Edit attributes
            </Button>
            <Button
              onClick={() =>
                go({ module: "More", screen: "item-edit", id: item.id })
              }
            >
              Add variant
            </Button>
          </div>
          <div className="rv-spread">
            <LinkButton
              onClick={() => go({ module: "Production", screen: "home" })}
            >
              Godown Transfer
            </LinkButton>
            <LinkButton onClick={() => setSheet("hold")}>
              Shortage hold / release
            </LinkButton>
          </div>
          <Section title="Linked stock history" />
          {state.purchases
            .filter((p) => p.lines.some((l) => l.itemId === id))
            .map((p) => (
              <MenuRow
                key={p.id}
                title={p.id}
                subtitle={`Purchase · ${p.invoiceNo}`}
                onClick={() =>
                  go({ module: "Purchase", screen: "record", id: p.id })
                }
              />
            ))}
          {state.sales
            .filter((s) => s.lines.some((l) => l.itemId === id))
            .map((s) => (
              <MenuRow
                key={s.id}
                title={s.id}
                subtitle={`${s.kind === "SI" ? "Invoice" : "Order"} · ${s.customer.name}`}
                onClick={() =>
                  go({ module: "Sales", screen: "record", id: s.id })
                }
              />
            ))}
          <LinkButton onClick={() => setSheet("history")}>
            Activity history
          </LinkButton>
        </div>
      </div>
      {sheet === "history" && (
        <ActivitySheet id={id} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "price" && (
        <Sheet
          title="Confirm preset price scope"
          subtitle={item.code}
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              disabled={!scope || (scope === "cohort" && !cohort)}
              onClick={() => {
                if (
                  commit(uid("preset-price"), {
                    type: "price",
                    itemId: id,
                    price: Math.round(price * 100),
                    scope: scope as "all" | "cohort",
                    cohortId: cohort,
                  })
                ) {
                  toast(
                    "Preset updated in the chosen scope. Issued invoices were preserved.",
                  );
                  setSheet("");
                }
              }}
            >
              Confirm price change
            </Button>
          }
        >
          <Field
            label="New preset price (INR)"
            type="number"
            min="0"
            step="0.01"
            value={price}
            onChange={(e) => setPrice(Number(e.target.value))}
          />
          <Notice>
            Old preset prices apply to existing unsold receipt quantities.
            Choose the affected stock explicitly.
          </Notice>
          <label className="rv-checkbox">
            <input
              type="radio"
              name="price-scope"
              checked={scope === "all"}
              onChange={() => setScope("all")}
            />
            Update all unsold eligible stock · {available(item)} {item.unit}
          </label>
          <label className="rv-checkbox">
            <input
              type="radio"
              name="price-scope"
              checked={scope === "cohort"}
              onChange={() => setScope("cohort")}
            />
            Apply only to the selected receipt cohort
          </label>
          {scope === "cohort" && (
            <Select
              label="Receipt cohort"
              value={cohort}
              onChange={setCohort}
              options={[
                { value: "", label: "Choose a receipt" },
                ...item.cohorts
                  .filter((c) => c.qty > 0)
                  .map((c) => ({
                    value: c.id,
                    label: `${c.origin} · ${c.qty} ${item.unit} · ${c.price === null ? "Price pending" : money(c.price)}`,
                  })),
              ]}
            />
          )}
        </Sheet>
      )}
      {sheet === "edit" && edited && (
        <Sheet
          title="Edit item attributes"
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                if (commit(uid("edit-item"), { type: "item", record: edited }))
                  setSheet("");
              }}
            >
              Save attributes
            </Button>
          }
        >
          <Field
            label="Item name"
            value={edited.name}
            onChange={(e) => setEdited({ ...edited, name: e.target.value })}
          />
          <Field
            label="Fabric"
            value={edited.fabric}
            onChange={(e) => setEdited({ ...edited, fabric: e.target.value })}
          />
          <Field
            label="Product occasion"
            value={edited.occasion}
            onChange={(e) => setEdited({ ...edited, occasion: e.target.value })}
          />
          <Field label="Saved code" value={edited.code} readOnly />
          <Notice>
            Code or real variant changes require controlled recoding / a new
            actual variant. This edit creates no stock.
          </Notice>
        </Sheet>
      )}
      {sheet === "hold" && (
        <Sheet title="Shortage hold / release" onClose={() => setSheet("")}>
          <Field
            label={`Quantity (${item.unit})`}
            type="number"
            min="1"
            value={qty}
            onChange={(e) => setQty(Number(e.target.value))}
          />
          <Field
            label="Reason *"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button
            primary
            className="block"
            onClick={() => {
              if (
                commit(uid("hold"), {
                  type: "hold",
                  itemId: id,
                  qty,
                  location: state.business.godown,
                  release: false,
                  reason,
                })
              )
                setSheet("");
            }}
          >
            Create reversible hold
          </Button>
          <Button
            className="block rv-mt"
            disabled={!item.held}
            onClick={() => {
              if (
                commit(uid("release"), {
                  type: "hold",
                  itemId: id,
                  qty,
                  location: state.business.godown,
                  release: true,
                  reason,
                })
              )
                setSheet("");
            }}
          >
            Release held quantity
          </Button>
          <Button
            className="block rv-mt"
            disabled={!item.held}
            onClick={() => {
              if (
                commit(uid("confirmed-loss"), {
                  type: "loss",
                  itemId: id,
                  qty,
                  reason,
                })
              ) {
                toast("Held shortage recorded as a confirmed loss.");
                setSheet("");
              }
            }}
          >
            Confirm held shortage as loss
          </Button>
        </Sheet>
      )}
    </>
  );
}
function PartyList({ kind }: { kind: PartyKind }) {
  const { state, go } = useReview(),
    [query, setQuery] = useState(""),
    [add, setAdd] = useState(false);
  return (
    <>
      <Header title={kind} subtitle="Masters · shared records" />
      <div className="rv-scroll">
        <div className="rv-page">
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search name, phone or GSTIN"
          />
          <Button primary className="block rv-mb" onClick={() => setAdd(true)}>
            <Plus size={15} />
            Add{" "}
            {kind === "Karigars"
              ? "karigar"
              : kind === "Suppliers"
                ? "supplier"
                : "customer"}
          </Button>
          {state.parties
            .filter(
              (p) =>
                p.kind === kind &&
                `${p.name} ${p.phone} ${p.gstin}`
                  .toLowerCase()
                  .includes(query.toLowerCase()),
            )
            .map((p) => (
              <Card key={p.id}>
                <button
                  className="rv-list-button"
                  onClick={() =>
                    go({ module: "More", screen: "party", id: p.id })
                  }
                >
                  <span className="rv-avatar">
                    {p.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="rv-grow">
                    <strong>{p.name}</strong>
                    <small>
                      +91 {p.phone} · {p.code}
                    </small>
                    {kind === "Karigars" && (
                      <small>
                        {
                          state.issues.filter(
                            (j) => j.workerId === p.id && outstanding(j),
                          ).length
                        }{" "}
                        active Job Issues
                      </small>
                    )}
                  </div>
                  <ChevronRight size={15} />
                </button>
              </Card>
            ))}
        </div>
      </div>
      {add && (
        <PartyPicker
          kind={kind}
          onClose={() => setAdd(false)}
          onSelect={(p) => go({ module: "More", screen: "party", id: p.id })}
        />
      )}
    </>
  );
}
function PartyDetail({ id }: { id: string }) {
  const { state, commit, go, toast } = useReview(),
    p = state.parties.find((p) => p.id === id),
    [tab, setTab] = useState(""),
    [sheet, setSheet] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [edited, setEdited] = useState<Party | null>(null),
    [paymentId, setPaymentId] = useState("");
  if (!p) return <Empty>Master not found.</Empty>;
  const tabs =
    p.kind === "Karigars"
      ? ["Active Work", "Completed Work", "Account"]
      : p.kind === "Suppliers"
        ? ["Purchases", "Pending", "Items", "Account"]
        : ["Orders", "Invoices", "Account"];
  const activeTab = tab || tabs[0],
    jobs = state.issues.filter((j) => j.workerId === id),
    sales = state.sales.filter((s) => s.customerId === id),
    purchases = state.purchases.filter((x) => x.supplierId === id);
  const slipText = jobs
    .filter((j) => selected.includes(j.id))
    .map((j) => issueText(state.business.name, j, p.name, state.prds))
    .join("\n\n--------------------\n\n");
  return (
    <>
      <Header title={p.name} subtitle={`${p.kind} · +91 ${p.phone}`} />
      <div className="rv-scroll">
        <div className="rv-page">
          <Tabs options={tabs} value={activeTab} onChange={setTab} />
          {p.kind === "Karigars" && activeTab !== "Account" ? (
            <>
              {jobs
                .filter((j) =>
                  activeTab === "Active Work"
                    ? outstanding(j)
                    : !outstanding(j),
                )
                .map((j) => (
                  <Card key={j.id}>
                    <div className="rv-spread">
                      <LinkButton
                        onClick={() =>
                          go({
                            module: "Production",
                            screen: "issue",
                            id: j.id,
                          })
                        }
                      >
                        {j.id} · {j.name}
                      </LinkButton>
                      {activeTab === "Active Work" && (
                        <input
                          type="checkbox"
                          aria-label={`Select slip ${j.id}`}
                          checked={selected.includes(j.id)}
                          onChange={(e) =>
                            setSelected(
                              e.target.checked
                                ? [...selected, j.id]
                                : selected.filter((x) => x !== j.id),
                            )
                          }
                        />
                      )}
                    </div>
                    <p className="rv-caption">
                      Issued {j.date} · {j.prdIds.join(" · ")}
                    </p>
                    {j.lines.map((l) => (
                      <Row
                        key={l.id}
                        label={`${l.qty} ${l.unit} issued`}
                        value={`${l.qty - l.returned - l.used - l.waste} ${l.unit} outstanding`}
                      />
                    ))}
                    {outstanding(j) && (
                      <Button
                        className="block"
                        onClick={() =>
                          go({
                            module: "Production",
                            screen: "receive",
                            id: j.id,
                          })
                        }
                      >
                        Receive
                        <ChevronRight size={14} />
                      </Button>
                    )}
                  </Card>
                ))}
              {activeTab === "Active Work" && (
                <>
                  <Button
                    primary
                    className="block"
                    disabled={!jobs.some(outstanding)}
                    onClick={() => {
                      if (!selected.length)
                        setSelected(jobs.filter(outstanding).map((j) => j.id));
                      setSheet("slips");
                    }}
                  >
                    Create slips
                  </Button>
                  <p className="rv-caption rv-mt">
                    Choose several issues or create slips for all active issues.
                    Original JIs remain separate.
                  </p>
                </>
              )}
            </>
          ) : p.kind === "Suppliers" && activeTab !== "Account" ? (
            activeTab === "Items" ? (
              state.items
                .filter((i) => i.supplier === id)
                .map((i) => (
                  <ItemRow
                    key={i.id}
                    name={i.name}
                    code={i.code}
                    photo={i.photos[0]}
                    amount={`${available(i)} available`}
                    onClick={() =>
                      go({ module: "More", screen: "item", id: i.id })
                    }
                  />
                ))
            ) : (
              purchases
                .filter(
                  (x) =>
                    activeTab !== "Pending" ||
                    x.lines.some((l) => l.received < l.billed),
                )
                .map((x) => (
                  <MenuRow
                    key={x.id}
                    title={`${x.id} · ${x.invoiceNo}`}
                    subtitle={`${x.date} · ${money(x.total)}`}
                    onClick={() =>
                      go({ module: "Purchase", screen: "record", id: x.id })
                    }
                  />
                ))
            )
          ) : p.kind === "Customers" && activeTab !== "Account" ? (
            sales
              .filter((s) => s.kind === (activeTab === "Orders" ? "SO" : "SI"))
              .map((s) => (
                <MenuRow
                  key={s.id}
                  title={`${s.id} · ${s.name || s.kind}`}
                  subtitle={`${s.date} · ${money(s.total)}`}
                  onClick={() =>
                    go({ module: "Sales", screen: "record", id: s.id })
                  }
                />
              ))
          ) : (
            <>
              <Card>
                <Row
                  label={p.kind === "Customers" ? "Invoices due" : "Account"}
                  value={
                    p.kind === "Customers"
                      ? money(
                          sales
                            .filter((s) => s.kind === "SI")
                            .reduce(
                              (n, s) => n + Math.max(0, balance(state, s)),
                              0,
                            ),
                        )
                      : "Linked activity"
                  }
                />
                {p.kind === "Customers" && (
                  <Row
                    label="Unused SO advances"
                    value={money(
                      sales
                        .filter((s) => s.kind === "SO")
                        .reduce((n, s) => n + advanceAvailable(state, s.id), 0),
                    )}
                  />
                )}
              </Card>
              {state.payments
                .filter((x) => x.partyId === id)
                .map((x) => (
                  <Card key={x.id}>
                    <Row
                      label={`${x.kind} · ${x.method}`}
                      value={money(x.amount)}
                    />
                    <p className="rv-caption">
                      {x.recordId} · {x.reference} · {x.at.slice(0, 10)}
                    </p>
                  </Card>
                ))}
              {p.kind === "Customers" &&
                sales
                  .filter((s) => s.kind === "SI" && balance(state, s) > 0)
                  .map((s) => (
                    <Button
                      className="block rv-mb"
                      key={s.id}
                      onClick={() => {
                        setPaymentId(s.id);
                        setSheet("payment");
                      }}
                    >
                      Record payment · {s.id} · {money(balance(state, s))}
                    </Button>
                  ))}
              {p.kind !== "Customers" && (
                <Notice>
                  Supplier settlements and approved karigar charge allocation
                  use the existing live ledger. This review displays linked
                  operational records; it does not invent payable amounts.
                </Notice>
              )}
            </>
          )}
          <div className="rv-spread rv-mt">
            <LinkButton
              onClick={() => {
                setEdited({ ...p });
                setSheet("edit");
              }}
            >
              Edit contact details
            </LinkButton>
            <LinkButton onClick={() => setSheet("history")}>
              Activity history
            </LinkButton>
          </div>
        </div>
      </div>
      {sheet === "history" && (
        <ActivitySheet id={id} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "slips" && (
        <Sheet
          title="Combined slip preview"
          subtitle={`${selected.length} original issues · grouped by issue date`}
          onClose={() => setSheet("")}
          footer={
            <Button primary onClick={() => setSheet("share")}>
              Share / save combined slips
            </Button>
          }
        >
          <pre className="rv-slip-text">{slipText}</pre>
          <Notice>
            Printing and sharing preserve every original JI and do not post
            stock, costs or payables.
          </Notice>
        </Sheet>
      )}
      {sheet === "share" && (
        <ShareFiles
          slip={{ name: `${p.name}_active-issues`, text: slipText }}
          onClose={() => setSheet("")}
        />
      )}{" "}
      {sheet === "payment" && (
        <PaymentSheet
          sale={state.sales.find((s) => s.id === paymentId)!}
          onClose={() => setSheet("")}
        />
      )}{" "}
      {sheet === "edit" && edited && (
        <Sheet
          title="Edit master"
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                if (
                  commit(uid("edit-party"), { type: "party", record: edited })
                ) {
                  toast(
                    "Master updated; historical document snapshots preserved.",
                  );
                  setSheet("");
                }
              }}
            >
              Save changes
            </Button>
          }
        >
          <Field
            label="Name"
            value={edited.name}
            onChange={(e) => setEdited({ ...edited, name: e.target.value })}
          />
          <Field
            label="Phone"
            type="tel"
            value={edited.phone}
            onChange={(e) => setEdited({ ...edited, phone: e.target.value })}
          />
          <Field
            label="Address"
            value={edited.address}
            onChange={(e) => setEdited({ ...edited, address: e.target.value })}
          />
          <Field label="Stable code" value={edited.code} readOnly />
        </Sheet>
      )}
    </>
  );
}
function Godowns() {
  const { state, commit, go } = useReview(),
    [name, setName] = useState(""),
    [add, setAdd] = useState(false);
  return (
    <>
      <Header title="Godowns" subtitle="Internal stock locations" />
      <div className="rv-scroll">
        <div className="rv-page">
          <Button primary className="block rv-mb" onClick={() => setAdd(true)}>
            <Plus size={14} />
            Add godown
          </Button>
          {state.locations.map((loc) => (
            <Card key={loc}>
              <MenuRow
                title={loc}
                subtitle={`${state.items.filter((i) => available(i, loc) > 0).length} variants with stock`}
                onClick={() =>
                  go({ module: "More", screen: "godown", id: loc })
                }
              />
            </Card>
          ))}
        </div>
      </div>
      {add && (
        <Sheet
          title="Add godown"
          onClose={() => setAdd(false)}
          footer={
            <Button
              primary
              onClick={() => {
                if (commit(uid("godown"), { type: "location", name }))
                  setAdd(false);
              }}
            >
              Save location
            </Button>
          }
        >
          <Field
            label="Actual location name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Sheet>
      )}
    </>
  );
}
function GodownDetail({ id }: { id: string }) {
  const { state, go } = useReview();
  return (
    <>
      <Header title={id} subtitle="Stock & linked movements" />
      <div className="rv-scroll">
        <div className="rv-page">
          {state.items
            .filter((i) => available(i, id) > 0)
            .map((i) => (
              <ItemRow
                key={i.id}
                name={i.name}
                code={i.code}
                photo={i.photos[0]}
                amount={`${available(i, id)} ${i.unit}`}
                onClick={() => go({ module: "More", screen: "item", id: i.id })}
              />
            ))}
          <Section title="Movements" />
          {state.transfers
            .filter((t) => t.from === id || t.to === id)
            .map((t) => (
              <Card key={t.id}>
                <strong>
                  {t.id} · {t.qty}
                </strong>
                <p className="rv-muted">
                  {t.from} → {t.to}
                </p>
              </Card>
            ))}
          <Button
            className="block rv-mt"
            onClick={() => {
              localStorage.setItem(
                "threadflo-design-review-v1-draft-production-tab",
                '"Godown Transfer"',
              );
              go({ module: "Production", screen: "home" });
            }}
          >
            Open Godown Transfer
          </Button>
        </div>
      </div>
    </>
  );
}
function SettingsHome() {
  const { go } = useReview();
  return (
    <>
      <Header
        title="Business Settings"
        subtitle="Defaults, codes & documents"
      />
      <div className="rv-scroll">
        <div className="rv-page">
          <Card>
            <MenuRow
              title="Business details & defaults"
              subtitle="Legal details and selling godown"
              onClick={() => go({ module: "More", screen: "business" })}
            />
            <MenuRow
              title="Codes & Names"
              subtitle="Purchased and finished rules, designers & types"
              onClick={() => go({ module: "More", screen: "codes" })}
            />
            <MenuRow
              title="Document settings"
              subtitle="Stable document series & print preferences"
              onClick={() => go({ module: "More", screen: "documents" })}
            />
          </Card>
          <p className="rv-caption">
            Users & Permissions are deferred for the pilot.
          </p>
          <LinkButton
            onClick={() => go({ module: "More", screen: "onboarding" })}
          >
            Preview compact onboarding
          </LinkButton>
        </div>
      </div>
    </>
  );
}
function Codes() {
  const { state, commit, toast } = useReview(),
    [group, setGroup] = useState<Rule["group"]>("Finished"),
    [draft, setDraft] = useState<Rule>(
      structuredClone(state.rules.find((r) => r.group === "Finished")!),
    ),
    [sheet, setSheet] = useState(""),
    [block, setBlock] = useState("Occasion"),
    [custom, setCustom] = useState(""),
    [reference, setReference] = useState({ id: "", name: "", code: "" });
  const example: Record<string, string> = {
    "Product type": "KUR",
    Supplier: "MH0001",
    "Supplier article": "0087",
    Designer: "MS",
    "Design no.": "00124",
    Colour: "Ivory",
    Size: "M",
    Occasion: "Wedding",
    Collection: "Festive",
  };
  function move(i: number, direction: number) {
    const blocks = [...draft.blocks];
    [blocks[i], blocks[i + direction]] = [blocks[i + direction], blocks[i]];
    setDraft({ ...draft, blocks });
  }
  return (
    <>
      <Header title="Codes & Names" subtitle="Business Settings" />
      <div className="rv-scroll">
        <div className="rv-page">
          <Tabs
            options={["Purchased", "Finished"]}
            value={group}
            onChange={(v) => {
              setGroup(v as Rule["group"]);
              setDraft(
                structuredClone(state.rules.find((r) => r.group === v)!),
              );
            }}
          />
          <Select
            label="Applies to"
            value="All applicable product types"
            onChange={() => {}}
            options={["All applicable product types"]}
          />
          <Section
            title="Ordered code blocks"
            action={
              <LinkButton onClick={() => setSheet("add")}>
                <Plus size={14} />
                Add block
              </LinkButton>
            }
          />
          <Card>
            {draft.blocks.map((b, i) => (
              <div className="rv-code-block" key={b}>
                <span>{b}</span>
                <button
                  aria-label={`Move ${b} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  aria-label={`Move ${b} down`}
                  disabled={i === draft.blocks.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  aria-label={`Remove ${b}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      blocks: draft.blocks.filter((x) => x !== b),
                    })
                  }
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </Card>
          <Select
            label="Separator"
            value={draft.separator}
            onChange={(separator) => setDraft({ ...draft, separator })}
            options={["/", "-", "·"]}
          />
          {draft.blocks.includes("Fixed text") && (
            <Field
              label="Fixed text for this rule"
              value={draft.custom["Fixed text"] ?? ""}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  custom: { ...draft.custom, "Fixed text": e.target.value },
                })
              }
            />
          )}
          <Card>
            <span className="rv-caption">
              Live code preview · example values
            </span>
            <strong className="rv-code">
              {codePreview(draft, {
                ...example,
                ...Object.fromEntries(
                  draft.blocks
                    .filter((b) => !example[b])
                    .map((b) => [b, b === "Fixed text" ? "" : `Sample ${b}`]),
                ),
              })}
            </strong>
          </Card>
          <Notice>
            Changes apply to new designs. Existing codes, aliases, variants and
            issued documents retain their saved rule version.
          </Notice>
          <Button
            primary
            className="block"
            disabled={!draft.blocks.length}
            onClick={() => {
              if (commit(uid("rule"), { type: "rule", record: draft }))
                toast("Naming rule saved for new designs only.");
            }}
          >
            Save naming rule
          </Button>
          <Section
            title="Shared designer identities"
            action={
              <LinkButton
                onClick={() => {
                  setReference({ id: uid("designer"), name: "", code: "" });
                  setSheet("designers");
                }}
              >
                Add designer
              </LinkButton>
            }
          />
          <Card>
            {state.designers.map((d) => (
              <Row
                key={d.id}
                label={d.name}
                value={
                  <LinkButton
                    onClick={() => {
                      setReference({ ...d });
                      setSheet("designers");
                    }}
                  >
                    {d.code} · Edit
                  </LinkButton>
                }
              />
            ))}
            <p className="rv-caption">
              Designers and karigars have separate identities.
            </p>
          </Card>
          <Section
            title="Product types & short codes"
            action={
              <LinkButton
                onClick={() => {
                  setReference({ id: uid("type"), name: "", code: "" });
                  setSheet("productTypes");
                }}
              >
                Add type
              </LinkButton>
            }
          />
          <Card>
            {state.productTypes.map((t) => (
              <Row
                key={t.id}
                label={t.name}
                value={
                  <LinkButton
                    onClick={() => {
                      setReference({ ...t });
                      setSheet("productTypes");
                    }}
                  >
                    {t.code} · Edit
                  </LinkButton>
                }
              />
            ))}
          </Card>
        </div>
      </div>
      {(sheet === "designers" || sheet === "productTypes") && (
        <Sheet
          title={sheet === "designers" ? "Designer identity" : "Product type"}
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                if (
                  commit(uid("reference"), {
                    type: "reference",
                    kind: sheet as "designers" | "productTypes",
                    record: reference,
                  })
                )
                  setSheet("");
              }}
            >
              Save shared identity
            </Button>
          }
        >
          <Field
            label="Full name"
            value={reference.name}
            onChange={(e) => {
              const name = e.target.value;
              const existing = state[
                sheet as "designers" | "productTypes"
              ].find((r) => r.id === reference.id);
              let code = reference.code;
              if (!existing) {
                const parts = name.trim().split(/\s+/);
                const initial =
                  sheet === "designers"
                    ? (parts[0]?.[0] ?? "") +
                      (parts.length > 1 ? parts.at(-1)![0] : "")
                    : name.slice(0, 3);
                const base = initial.toUpperCase();
                code = base;
                let n = 2;
                while (
                  state[sheet as "designers" | "productTypes"].some(
                    (r) => r.code === code,
                  )
                )
                  code = base + n++;
              }
              setReference({ ...reference, name, code });
            }}
          />
          <Field
            label="Stable code"
            value={reference.code}
            readOnly={state[sheet as "designers" | "productTypes"].some(
              (r) => r.id === reference.id,
            )}
            onChange={(e) =>
              setReference({ ...reference, code: e.target.value })
            }
          />
          <Notice>
            The shared code stays stable after it is assigned. A designer is not
            automatically a karigar.
          </Notice>
        </Sheet>
      )}
      {sheet === "add" && (
        <Sheet
          title="Add code block"
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                const name =
                  block === "Named business field" ? custom.trim() : block;
                if (!name) return;
                const actual =
                  name.toLowerCase() === "occasion" ? "Occasion" : name;
                if (!draft.blocks.includes(actual))
                  setDraft({ ...draft, blocks: [...draft.blocks, actual] });
                setSheet("");
              }}
            >
              Add block
            </Button>
          }
        >
          <Select
            label="Code block"
            value={block}
            onChange={setBlock}
            options={[
              "Product type",
              "Supplier",
              "Supplier article",
              "Designer",
              "Design no.",
              "Colour",
              "Size",
              "Occasion",
              "Fixed text",
              "Named business field",
            ]}
          />
          {block === "Named business field" && (
            <Field
              label="Field name"
              placeholder="Collection, Range…"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
            />
          )}
          <p className="rv-caption">
            Every chosen field is required before a new generated item code can
            be saved.
          </p>
        </Sheet>
      )}
    </>
  );
}
function BusinessDetails() {
  const { state, commit, toast } = useReview(),
    [draft, setDraft] = useState({ ...state.business });
  return (
    <>
      <Header title="Business details & defaults" />
      <div className="rv-scroll">
        <div className="rv-page">
          <Field
            label="Business / legal name"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          <Notes
            label="Address"
            value={draft.address}
            onChange={(address) => setDraft({ ...draft, address })}
          />
          <Field
            label="GSTIN"
            value={draft.gstin}
            onChange={(e) => setDraft({ ...draft, gstin: e.target.value })}
          />
          <Select
            label="Default selling godown"
            value={draft.godown}
            onChange={(godown) => setDraft({ ...draft, godown })}
            options={state.locations}
          />
          <Button
            primary
            className="block"
            onClick={() => {
              if (commit(uid("business"), { type: "business", record: draft }))
                toast(
                  "Business defaults saved. Issued document snapshots retained.",
                );
            }}
          >
            Save defaults
          </Button>
        </div>
      </div>
    </>
  );
}
function DocumentSettings() {
  return (
    <>
      <Header
        title="Document settings"
        subtitle="Stable references & issue snapshots"
      />
      <div className="rv-scroll">
        <div className="rv-page">
          <Card>
            {[
              "Sales Invoice · SI",
              "Sales Order · SO",
              "Production Order · PRD",
              "Job Issue · JI",
              "Job Receive · JR",
            ].map((label) => (
              <Row key={label} label={label} value="Continuous demo series" />
            ))}
          </Card>
          <Notice>
            Exact production numbering and fiscal-year rules need business
            configuration. This review never renumbers an issued record.
          </Notice>
          <Card>
            <Row label="Invoice page size" value="A4" />
            <Row label="Invoice images" value="One PNG per PDF page" />
            <Row label="Supplier sources" value="Original files preserved" />
          </Card>
        </div>
      </div>
    </>
  );
}
function Connections() {
  const { state, commit, go } = useReview(),
    [showCode, setShowCode] = useState(false);
  function pairCode() {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    if (
      commit(uid("pair-code"), {
        type: "bridge",
        record: {
          ...state.bridge,
          pairingCode: code,
          pairingExpires: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        },
      })
    )
      setShowCode(true);
  }
  return (
    <>
      <Header
        title="Connections & Import/Export"
        subtitle="Tally & Threadflo Bridge"
      />
      <div className="rv-scroll">
        <div className="rv-page">
          <Card>
            <Row
              label={<strong>Threadflo Bridge</strong>}
              value={
                <Tag tone={state.bridge.paired ? "good" : "warn"}>
                  {state.bridge.paired ? "Paired · demo" : "Not paired"}
                </Tag>
              }
            />
            <p className="rv-muted">
              Pair the desktop Bridge using a code generated here for the
              current store.
            </p>
            <Button primary className="block rv-mt" onClick={pairCode}>
              Generate pairing code
            </Button>
          </Card>
          <Card>
            <Row
              label="TallyPrime"
              value={
                <Tag tone={state.bridge.connected ? "good" : "warn"}>
                  {state.bridge.connected
                    ? "Demo configuration"
                    : "Not connected"}
                </Tag>
              }
            />
            <p className="rv-caption">
              {state.bridge.company ||
                "Company selected in the desktop Bridge."}
            </p>
            <Button
              className="block rv-mt"
              onClick={() => go({ module: "Bridge", screen: "erp" })}
            >
              Open desktop Bridge
            </Button>
          </Card>
          <Notice>
            Initial ingestion is handled by the Threadflo team through Bridge.
            Customer-facing opening setup, basic exports and permissions are
            deferred for the pilot.
          </Notice>
          <p className="rv-caption">
            Automatic accounting events are visible on originating records.
            Configure company identities and reconcile exceptions in the desktop
            workspace.
          </p>
        </div>
      </div>
      {showCode && (
        <Sheet
          title="Pair Threadflo Bridge"
          onClose={() => setShowCode(false)}
          footer={
            <Button
              primary
              onClick={() => go({ module: "Bridge", screen: "pair" })}
            >
              Open desktop code entry
            </Button>
          }
        >
          <p className="rv-muted">Enter this code in the installed Bridge.</p>
          <strong className="rv-pair-code">{state.bridge.pairingCode}</strong>
          <p className="rv-caption">
            Expires in 10 minutes · Palki Main store · demonstration only
          </p>
        </Sheet>
      )}
    </>
  );
}
function Onboarding() {
  const { state, go } = useReview();
  return (
    <>
      <Header
        title="Set up your business"
        subtitle="Compact onboarding preview"
      />
      <div className="rv-scroll">
        <div className="rv-page">
          <Section title="1 · Business identity" />
          <Card>
            <MenuRow
              title={state.business.name}
              subtitle="Legal details & default locations"
              onClick={() => go({ module: "More", screen: "business" })}
            />
          </Card>
          <Section title="2 · Products & naming" />
          <Card>
            <MenuRow
              title="Review product types, designers & codes"
              subtitle="Purchased and finished rules have independent previews"
              onClick={() => go({ module: "More", screen: "codes" })}
            />
          </Card>
          <Section title="3 · Godowns & connections" />
          <Card>
            <MenuRow
              title="Review actual stock locations"
              subtitle={state.locations.join(" · ")}
              onClick={() => go({ module: "More", screen: "godowns" })}
            />
            <MenuRow
              title="Pair Threadflo Bridge"
              subtitle="Team-managed ingestion and reviewed Tally setup"
              onClick={() => go({ module: "More", screen: "connections" })}
            />
          </Card>
          <Notice>
            Starting records are prepared by the Threadflo team. No
            opening-stock wizard or inferred historical transactions are
            created.
          </Notice>
        </div>
      </div>
    </>
  );
}
