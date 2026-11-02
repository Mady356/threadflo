"use client";
import { useState } from "react";
import {
  ChevronRight,
  Plus,
  ScanLine,
  Share2,
  ShoppingBag,
  SlidersHorizontal,
  ThumbsDown,
  ThumbsUp,
  UserPlus,
} from "lucide-react";
import {
  advanceAvailable,
  available,
  balance,
  calculate,
  fifo,
  lineBasis,
  money,
  nextId,
  previewLines,
  remainingOrder,
} from "./domain";
import { saleLine } from "./fixtures";
import { ItemPicker, PartyPicker, Scanner } from "./pickers";
import {
  AccountingSheet,
  ActivitySheet,
  AdjustSheet,
  PaymentSheet,
  ShareFiles,
} from "./record-sheets";
import { uid, useDraft, useReview } from "./store";
import type { Instruction, Item, Sale, SaleLine } from "./types";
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
type CartProps = {
  cart: SaleLine[];
  setCart: (v: SaleLine[] | ((old: SaleLine[]) => SaleLine[])) => void;
};
export function SalesModule() {
  const { view } = useReview(),
    [cart, setCart, clear] = useDraft<SaleLine[]>("cart", []);
  if (view.screen === "checkout")
    return <Checkout cart={cart} setCart={setCart} clearCart={clear} />;
  if (view.screen === "record") return <RecordedSale id={view.id!} />;
  if (view.screen === "records") return <SalesRecords />;
  return <Catalogue cart={cart} setCart={setCart} />;
}
function Catalogue({ cart, setCart }: CartProps) {
  const { state, commit, go, toast } = useReview(),
    [query, setQuery] = useState(""),
    [sheet, setSheet] = useState(""),
    [detail, setDetail] = useState<Item | null>(null),
    [session, setSession] = useDraft("shopper-session", "visitor-initial"),
    [sort, setSort] = useState("Available first"),
    [filters, setFilters] = useState({
      type: "All",
      colour: "All",
      size: "All",
      stock: "All",
      fabric: "",
      supplier: "All",
      min: "",
      max: "",
    });
  const designs = [
    ...new Set(
      state.items.filter((i) => i.group === "Finished").map((i) => i.design),
    ),
  ].map((d) => state.items.find((i) => i.design === d)!);
  const filtered = designs
    .filter((i) => {
      const variants = state.items.filter((v) => v.design === i.design);
      return variants.some(
        (v) =>
          `${v.name} ${v.code} ${v.barcode} ${v.article} ${v.colour} ${v.size} ${v.fabric} ${v.occasion}`
            .toLowerCase()
            .includes(query.toLowerCase()) &&
          (filters.type === "All" || v.type === filters.type) &&
          (filters.colour === "All" || v.colour === filters.colour) &&
          (filters.size === "All" || v.size === filters.size) &&
          (filters.stock === "All" || available(v) > 0) &&
          (filters.supplier === "All" || v.supplier === filters.supplier) &&
          v.fabric.toLowerCase().includes(filters.fabric.toLowerCase()) &&
          (!filters.min ||
            (v.cohorts[0]?.price ?? 0) >= Number(filters.min) * 100) &&
          (!filters.max ||
            (v.cohorts[0]?.price ?? 0) <= Number(filters.max) * 100),
      );
    })
    .sort((a, b) =>
      sort === "Price low to high"
        ? (a.cohorts[0]?.price ?? 0) - (b.cohorts[0]?.price ?? 0)
        : sort === "Name"
          ? a.name.localeCompare(b.name)
          : sort === "Newest"
            ? b.designNo.localeCompare(a.designNo)
            : available(b) - available(a),
    );
  function add(item: Item, qty = 1) {
    setCart((old) => {
      const exists = old.find((l) => l.itemId === item.id);
      return exists
        ? old.map((l) =>
            l.itemId === item.id ? { ...l, qty: l.qty + qty } : l,
          )
        : [...old, saleLine(item, qty)];
    });
    toast(`${item.name} · ${item.colour} / ${item.size} added to cart.`);
  }
  function reaction(item: Item, value: number) {
    commit(uid("reaction"), {
      type: "reaction",
      session,
      itemId: item.design,
      value,
    });
  }
  function newSession(discard: boolean) {
    if (cart.length && !discard)
      localStorage.setItem(
        `threadflo-design-review-v1-saved-cart-${session}`,
        JSON.stringify(cart),
      );
    setCart([]);
    setSession(uid("visitor"));
    setSheet("");
    toast(
      discard
        ? "Started a new shopper. Current cart discarded."
        : "Started a new shopper. Previous draft is saved in this browser.",
    );
  }
  return (
    <>
      <Header title="Sales" root />
      <div className="rv-scroll">
        <div className="rv-page">
          <div className="rv-spread rv-mb">
            <h1 className="rv-title">Sales</h1>
            <div className="rv-flex">
              <LinkButton
                onClick={() => go({ module: "Sales", screen: "records" })}
              >
                Records
              </LinkButton>
              <button
                className="rv-icon"
                aria-label="New shopper session"
                onClick={() => setSheet("session")}
              >
                <UserPlus size={18} />
              </button>
              <button
                className="rv-icon"
                aria-label={`Open cart, ${cart.reduce((n, l) => n + l.qty, 0)} items`}
                onClick={() => setSheet("cart")}
              >
                <ShoppingBag size={19} />
              </button>
            </div>
          </div>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search items or scan barcode"
          >
            <button
              className="rv-icon"
              aria-label="Scan barcode"
              onClick={() => setSheet("scan")}
            >
              <ScanLine size={19} />
            </button>
          </SearchBox>
          <div className="rv-spread rv-mb">
            <LinkButton onClick={() => setSheet("filters")}>
              <SlidersHorizontal size={15} />
              Filters
            </LinkButton>
            <select
              aria-label="Sort catalogue"
              value={sort}
              className="rv-sort"
              onChange={(e) => setSort(e.target.value)}
            >
              {["Available first", "Price low to high", "Name", "Newest"].map(
                (s) => (
                  <option key={s}>{s}</option>
                ),
              )}
            </select>
          </div>
          <div className="rv-catalogue">
            {filtered.map((item) => {
              const variants = state.items.filter(
                  (v) => v.design === item.design,
                ),
                count = cart
                  .filter((l) => variants.some((v) => v.id === l.itemId))
                  .reduce((n, l) => n + l.qty, 0),
                last = state.reactions
                  .filter(
                    (r) => r.session === session && r.itemId === item.design,
                  )
                  .at(-1);
              return (
                <article className="rv-product" key={item.design}>
                  <button
                    className="rv-product-image"
                    aria-label={`View ${item.name}`}
                    onClick={() => setDetail(item)}
                  >
                    <img src={item.photos[0]} alt={item.name} />
                    {variants.every((v) => !available(v)) && (
                      <Tag tone="warn">Out of stock</Tag>
                    )}
                  </button>
                  <h2>{item.name}</h2>
                  <p>{item.code}</p>
                  <div className="rv-product-actions">
                    <strong>
                      {item.cohorts[0]?.price === null
                        ? "Price pending"
                        : money(item.cohorts[0]?.price ?? 0)}
                    </strong>
                    <button
                      className="rv-icon"
                      aria-label={`Add ${item.name} to cart`}
                      onClick={() =>
                        variants.length === 1 ? add(item) : setDetail(item)
                      }
                    >
                      {count ? (
                        <span className="rv-tag good">{count} +</span>
                      ) : (
                        <Plus size={18} />
                      )}
                    </button>
                  </div>
                  <div className="rv-reactions">
                    <button
                      className="rv-icon"
                      aria-label={`Like ${item.name}`}
                      aria-pressed={last?.value === 1}
                      onClick={() => reaction(item, last?.value === 1 ? 0 : 1)}
                    >
                      <ThumbsUp size={16} />
                    </button>
                    <button
                      className="rv-icon"
                      aria-label={`Dislike ${item.name}`}
                      aria-pressed={last?.value === -1}
                      onClick={() =>
                        reaction(item, last?.value === -1 ? 0 : -1)
                      }
                    >
                      <ThumbsDown size={16} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          {!filtered.length && (
            <Empty>No matching designs. Try fewer filters.</Empty>
          )}
        </div>
      </div>
      {cart.length > 0 && (
        <div className="rv-dock">
          <strong style={{ fontSize: 12 }}>
            {cart.reduce((n, l) => n + l.qty, 0)} items selected
          </strong>
          <Button primary onClick={() => setSheet("cart")}>
            View cart
            <ChevronRight size={15} />
          </Button>
        </div>
      )}
      {detail && (
        <ProductSheet
          item={detail}
          cart={cart}
          setCart={setCart}
          onClose={() => setDetail(null)}
        />
      )}{" "}
      {sheet === "cart" && (
        <CartSheet cart={cart} setCart={setCart} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "scan" && (
        <Scanner onSelect={(item) => add(item)} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "session" && (
        <Sheet title="New shopper" onClose={() => setSheet("")}>
          <Notice>
            {cart.length
              ? "Save this shopper’s draft or discard it before starting a new session."
              : "A new session separates anonymous product reactions and checkout details."}
          </Notice>
          <Button primary className="block" onClick={() => newSession(false)}>
            {cart.length
              ? "Save draft & start new shopper"
              : "Start new shopper"}
          </Button>
          {cart.length > 0 && (
            <Button className="block rv-mt" onClick={() => newSession(true)}>
              Discard current cart & start
            </Button>
          )}
        </Sheet>
      )}{" "}
      {sheet === "filters" && (
        <Sheet
          title="Catalogue filters"
          onClose={() => setSheet("")}
          footer={
            <Button primary onClick={() => setSheet("")}>
              Show matching designs
            </Button>
          }
        >
          <Select
            label="Product type"
            value={filters.type}
            onChange={(type) => setFilters({ ...filters, type })}
            options={[
              "All",
              ...new Set(
                state.items
                  .filter((i) => i.group === "Finished")
                  .map((i) => i.type),
              ),
            ]}
          />
          <div className="rv-grid2">
            <Select
              label="Colour"
              value={filters.colour}
              onChange={(colour) => setFilters({ ...filters, colour })}
              options={["All", ...new Set(state.items.map((i) => i.colour))]}
            />
            <Select
              label="Size"
              value={filters.size}
              onChange={(size) => setFilters({ ...filters, size })}
              options={["All", ...new Set(state.items.map((i) => i.size))]}
            />
          </div>
          <Select
            label="Availability"
            value={filters.stock}
            onChange={(stock) => setFilters({ ...filters, stock })}
            options={["All", "Available only"]}
          />
          <Select
            label="Supplier"
            value={filters.supplier}
            onChange={(supplier) => setFilters({ ...filters, supplier })}
            options={[
              { value: "All", label: "All" },
              ...state.parties
                .filter((p) => p.kind === "Suppliers")
                .map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
          <Field
            label="Fabric"
            value={filters.fabric}
            onChange={(e) => setFilters({ ...filters, fabric: e.target.value })}
          />
          <div className="rv-grid2">
            <Field
              label="Min price (INR)"
              type="number"
              value={filters.min}
              onChange={(e) => setFilters({ ...filters, min: e.target.value })}
            />
            <Field
              label="Max price (INR)"
              type="number"
              value={filters.max}
              onChange={(e) => setFilters({ ...filters, max: e.target.value })}
            />
          </div>
          <LinkButton
            onClick={() =>
              setFilters({
                type: "All",
                colour: "All",
                size: "All",
                stock: "All",
                fabric: "",
                supplier: "All",
                min: "",
                max: "",
              })
            }
          >
            Clear filters
          </LinkButton>
        </Sheet>
      )}
    </>
  );
}
function ProductSheet({
  item,
  cart,
  setCart,
  onClose,
}: { item: Item; onClose: () => void } & CartProps) {
  const { state, toast } = useReview(),
    variants = state.items.filter((v) => v.design === item.design),
    [variantId, setVariantId] = useState(variants.length === 1 ? item.id : ""),
    [photo, setPhoto] = useState(item.photos[0]),
    [qty, setQty] = useState(1),
    variant = variants.find((v) => v.id === variantId);
  return (
    <Sheet
      title={item.name}
      onClose={onClose}
      footer={
        <Button
          primary
          disabled={!variant}
          onClick={() => {
            if (!variant) return;
            setCart((old) => {
              const found = old.find((l) => l.itemId === variant.id);
              return found
                ? old.map((l) =>
                    l.id === found.id ? { ...l, qty: l.qty + qty } : l,
                  )
                : [...old, saleLine(variant, qty)];
            });
            toast("Selected variant added to cart.");
            onClose();
          }}
        >
          <Plus size={15} />
          Add to cart
        </Button>
      }
    >
      <Photo id={photo} large />
      <div className="rv-gallery-thumbs">
        {[...new Set(variants.flatMap((v) => v.photos))].map((path) => (
          <button
            key={path}
            aria-label="View gallery photo"
            onClick={() => setPhoto(path)}
          >
            <Photo id={path} />
          </button>
        ))}
      </div>
      <Row
        label={item.fabric}
        value={
          item.cohorts[0]?.price === null
            ? "Price pending"
            : money(item.cohorts[0]?.price ?? 0)
        }
      />
      <Select
        label="Colour / size variant *"
        value={variantId}
        onChange={setVariantId}
        options={[
          { value: "", label: "Choose the actual variant" },
          ...variants.map((v) => ({
            value: v.id,
            label: `${v.colour} · ${v.size}`,
          })),
        ]}
      />
      {variant && (
        <>
          <p className="rv-caption">{variant.code}</p>
          <Row
            label="Available · Main Godown"
            value={`${available(variant, "Main Godown")} ${variant.unit}`}
          />
          <Row
            label="Quantity"
            value={<Qty min={1} value={qty} onChange={setQty} />}
          />
          {!available(variant) && (
            <Notice>
              This variant can be requested on a Sales Order. An invoice
              requires actual available stock.
            </Notice>
          )}
        </>
      )}
    </Sheet>
  );
}
function CartSheet({
  cart,
  setCart,
  onClose,
}: CartProps & { onClose: () => void }) {
  const { state, go } = useReview(),
    [custom, setCustom] = useState(false);
  return (
    <Sheet
      title="Cart"
      subtitle={`${cart.reduce((n, l) => n + l.qty, 0)} items selected`}
      onClose={onClose}
      footer={
        <Button
          primary
          disabled={!cart.length}
          onClick={() => {
            onClose();
            go({
              module: "Sales",
              screen: "checkout",
              id: cart.some((l) => l.ownership !== "owned") ? "SO" : undefined,
            });
          }}
        >
          Checkout
          <ChevronRight size={15} />
        </Button>
      }
    >
      {cart.map((l) => (
        <Card key={l.id}>
          <ItemRow
            name={l.name}
            code={
              l.code
                ? `${l.code} · ${l.colour} / ${l.size}`
                : "Custom order request · no Item Master"
            }
            photo={state.items.find((i) => i.id === l.itemId)?.photos[0]}
            amount={l.rate === null ? "Quote pending" : money(l.qty * l.rate)}
          />
          <Row
            label="Quantity"
            value={
              <Qty
                value={l.qty}
                label={`Cart ${l.name}`}
                onChange={(qty) =>
                  setCart(
                    qty
                      ? cart.map((x) => (x.id === l.id ? { ...x, qty } : x))
                      : cart.filter((x) => x.id !== l.id),
                  )
                }
              />
            }
          />
          {l.itemId &&
            l.qty >
              available(
                state.items.find((i) => i.id === l.itemId),
                "Main Godown",
              ) && (
              <Tag tone="warn">Orderable · insufficient stock for invoice</Tag>
            )}
        </Card>
      ))}
      {!cart.length && (
        <Empty>
          Your cart is empty. Browse products or add a custom request.
        </Empty>
      )}
      <div className="rv-spread">
        <LinkButton onClick={onClose}>Add another item</LinkButton>
        <LinkButton onClick={() => setCustom(true)}>
          <Plus size={14} />
          Custom item
        </LinkButton>
      </div>
      <Row
        label="Estimated total"
        value={
          <strong>
            {money(cart.reduce((n, l) => n + (l.rate ?? 0) * l.qty, 0))}
          </strong>
        }
      />
      {custom && (
        <CustomItem
          onClose={() => setCustom(false)}
          onSave={(line) => {
            setCart([...cart, line]);
            setCustom(false);
            onClose();
            go({ module: "Sales", screen: "checkout", id: "SO" });
          }}
        />
      )}
    </Sheet>
  );
}
function CustomItem({
  onSave,
  onClose,
}: {
  onSave: (line: SaleLine) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(""),
    [qty, setQty] = useState(1),
    [owned, setOwned] = useState("Custom garment"),
    [notes, setNotes] = useState(""),
    [ids, setIds] = useState<string[]>([]);
  return (
    <Sheet
      title="Custom order item"
      onClose={onClose}
      footer={
        <Button
          primary
          disabled={!name.trim()}
          onClick={() =>
            onSave({
              id: uid("custom-line"),
              itemId: null,
              name,
              code: "",
              colour: "",
              size: "",
              qty,
              rate: null,
              discount: 0,
              tax: 5,
              hsn: owned === "Customer-owned alteration" ? "9988" : "6206",
              unit: "pcs",
              ownership:
                owned === "Customer-owned alteration" ? "customer" : "custom",
              groups: [
                {
                  id: uid("group"),
                  qty,
                  work:
                    owned === "Customer-owned alteration"
                      ? "Alteration"
                      : "Custom manufacture",
                  notes,
                  media: ids,
                  version: 1,
                  history: [],
                },
              ],
            })
          }
        >
          Add to Sales Order
        </Button>
      }
    >
      <Field
        label="Description / intended result *"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Select
        label="Work"
        value={owned}
        onChange={setOwned}
        options={["Custom garment", "Customer-owned alteration"]}
      />
      <Field
        label="Quantity"
        type="number"
        min="1"
        value={qty}
        onChange={(e) => setQty(Number(e.target.value))}
      />
      <Notes label="Work instructions" value={notes} onChange={setNotes} />
      <AttachmentPicker ids={ids} onChange={setIds} />
      <Notice>
        A custom request belongs to this SO. No placeholder item code, owned
        stock or barcode is created.
      </Notice>
    </Sheet>
  );
}
type CheckoutDraft = {
  mode: string;
  kind: "SO" | "SI";
  customerId: string;
  name: string;
  phone: string;
  address: string;
  gstin: string;
  occasion: string;
  shoppingFor: string;
  age: string;
  gender: string;
  wearerAge: string;
  wearerGender: string;
  godown: string;
  lines: SaleLine[];
  billDiscount: number;
  charges: number;
  chargeTax: number;
  taxMode: string;
  payments: { method: string; amount: number; reference: string }[];
  allowCredit: boolean;
  due: string;
  advance: number;
  sourceOrder: string;
  orderName: string;
};
function Checkout({
  cart,
  setCart,
  clearCart,
}: CartProps & { clearCart: () => void }) {
  const { state, view, commit, go } = useReview(),
    order = state.sales.find((s) => s.id === view.id && s.kind === "SO"),
    session =
      typeof window !== "undefined"
        ? JSON.parse(
            localStorage.getItem(
              "threadflo-design-review-v1-draft-shopper-session",
            ) ?? '"visitor-initial"',
          )
        : "visitor-initial";
  const [draft, setDraft, clear] = useDraft<CheckoutDraft>(
      `checkout-${order?.id ?? session}`,
      {
        mode: "Retail",
        kind: view.id === "SO" ? "SO" : "SI",
        customerId: order?.customerId ?? "",
        name: order?.customer.name ?? "",
        phone: order?.customer.phone ?? "",
        address: order?.customer.address ?? "",
        gstin: order?.customer.gstin ?? "",
        occasion: order?.occasion ?? "",
        shoppingFor: order?.shoppingFor ?? "",
        age: "",
        gender: "",
        wearerAge: "",
        wearerGender: "",
        godown: state.business.godown,
        lines: order
          ? order.lines
              .map((l) => ({
                ...l,
                qty: remainingOrder(state, order, l),
                soLineId: l.id,
              }))
              .filter((l) => l.qty > 0)
          : cart,
        billDiscount: 0,
        charges: 0,
        chargeTax: 5,
        taxMode: "CGST + SGST",
        payments: [{ method: "UPI", amount: 0, reference: "" }],
        allowCredit: false,
        due: "2026-11-15",
        advance: order
          ? Math.min(advanceAvailable(state, order.id), order.total)
          : 0,
        sourceOrder: order?.id ?? "",
        orderName: order?.name ?? "",
      },
    ),
    [sheet, setSheet] = useState(""),
    [groupIndex, setGroupIndex] = useState<number | null>(null),
    [key] = useState(() => uid("sale-confirm"));
  let reviewed = draft.lines,
    stockError = "";
  if (draft.kind === "SI") {
    try {
      reviewed = previewLines(state, draft.lines, draft.godown);
    } catch (e) {
      stockError = (e as Error).message;
    }
  }
  let totals = {
      total: 0,
      tax: 0,
      taxable: 0,
      rows: [] as {
        lineId: string;
        gross: number;
        taxable: number;
        tax: number;
        billDiscount: number;
      }[],
    },
    calcError = "";
  try {
    totals = calculate(
      reviewed,
      draft.billDiscount,
      draft.charges,
      draft.chargeTax,
    );
  } catch (e) {
    calcError = (e as Error).message;
  }
  const paid = draft.payments.reduce((n, p) => n + p.amount, 0),
    balanceNow = totals.total - paid - draft.advance;
  function patchLine(index: number, p: Partial<SaleLine>) {
    setDraft({
      ...draft,
      lines: draft.lines.map((l, i) => (i === index ? { ...l, ...p } : l)),
    });
  }
  function confirm() {
    let customerId = draft.customerId;
    if (!customerId) {
      const existing = state.parties.find(
        (p) => p.kind === "Customers" && p.phone === draft.phone,
      );
      if (existing) customerId = existing.id;
      else {
        customerId = uid("customer");
        if (
          !commit(uid("master"), {
            type: "party",
            record: {
              id: customerId,
              kind: "Customers",
              name: draft.name,
              phone: draft.phone,
              address: draft.address,
              gstin: draft.gstin,
              code: nextId("CUS", state.parties, 104),
            },
          })
        )
          return;
      }
    }
    const kind = draft.kind;
    const id = nextId(
      kind,
      state.sales.filter((s) => s.kind === kind),
      kind === "SO" ? 1074 : 1047,
    );
    const record: Sale = {
      id,
      kind,
      name: draft.orderName,
      date: "2026-11-01",
      customerId,
      customer: {
        name: draft.name,
        phone: draft.phone,
        address: draft.address,
        gstin: draft.gstin,
      },
      seller: { ...state.business },
      mode: draft.mode,
      occasion: draft.occasion,
      shoppingFor: draft.shoppingFor,
      godown: draft.godown,
      lines: reviewed,
      billDiscount: draft.billDiscount,
      charges: draft.charges,
      chargeTax: draft.chargeTax,
      taxMode: draft.taxMode,
      total: totals.total,
      taxable: totals.taxable,
      tax: totals.tax,
      paid,
      advanceApplied: draft.kind === "SI" ? draft.advance : 0,
      sourceOrder: draft.sourceOrder || undefined,
      due: draft.due,
      cancelled: {},
      invoiced: {},
    };
    if (
      commit(key, {
        type: "sale",
        record,
        payments: draft.payments,
        allowCredit: draft.allowCredit,
      })
    ) {
      clear();
      clearCart();
      go({
        module: "Sales",
        screen: "record",
        id,
        prompt: kind === "SO" ? "production" : undefined,
      });
    }
  }
  return (
    <>
      <Header
        title="Checkout"
        subtitle={`${draft.mode} · ${draft.kind === "SO" ? "Sales Order" : "Sales Invoice"}`}
      />
      <div className="rv-scroll">
        <div className="rv-page">
          <Tabs
            options={["Retail", "Wholesale"]}
            value={draft.mode}
            onChange={(mode) => setDraft({ ...draft, mode })}
          />
          <Section
            title="Customer"
            action={
              <LinkButton onClick={() => setSheet("customer")}>
                Search / New
                <ChevronRight size={13} />
              </LinkButton>
            }
          />
          <div className="rv-grid2">
            <Field
              label="Name *"
              value={draft.name}
              onChange={(e) =>
                setDraft({ ...draft, name: e.target.value, customerId: "" })
              }
            />
            <Field
              label="Phone *"
              type="tel"
              value={draft.phone}
              onChange={(e) =>
                setDraft({ ...draft, phone: e.target.value, customerId: "" })
              }
            />
          </div>
          {draft.mode === "Retail" && (
            <>
              <div className="rv-grid2">
                <Select
                  label="Buyer age (optional)"
                  value={draft.age}
                  onChange={(age) => setDraft({ ...draft, age })}
                  options={["", "Under 25", "25–34", "35–44", "45–59", "60+"]}
                />
                <Select
                  label="Buyer gender (optional)"
                  value={draft.gender}
                  onChange={(gender) => setDraft({ ...draft, gender })}
                  options={[
                    "",
                    "Woman",
                    "Man",
                    "Self-described",
                    "Prefer not to say",
                  ]}
                />
              </div>
              <div className="rv-grid2">
                <Select
                  label="Shopping for (optional)"
                  value={draft.shoppingFor}
                  onChange={(shoppingFor) =>
                    setDraft({ ...draft, shoppingFor })
                  }
                  options={["", "Self", "Other", "Multiple"]}
                />
                <Field
                  label="Shopping occasion (optional)"
                  placeholder="Type this visit's occasion"
                  value={draft.occasion}
                  onChange={(e) =>
                    setDraft({ ...draft, occasion: e.target.value })
                  }
                />
              </div>
              {draft.shoppingFor === "Other" && (
                <div className="rv-grid2">
                  <Field
                    label="Wearer age band (optional)"
                    value={draft.wearerAge}
                    onChange={(e) =>
                      setDraft({ ...draft, wearerAge: e.target.value })
                    }
                  />
                  <Field
                    label="Wearer gender (optional)"
                    value={draft.wearerGender}
                    onChange={(e) =>
                      setDraft({ ...draft, wearerGender: e.target.value })
                    }
                  />
                </div>
              )}
            </>
          )}
          <Tabs
            options={["Sales Invoice", "Sales Order"]}
            value={draft.kind === "SO" ? "Sales Order" : "Sales Invoice"}
            onChange={(v) =>
              setDraft({ ...draft, kind: v === "Sales Order" ? "SO" : "SI" })
            }
          />
          {draft.kind === "SI" ? (
            <Select
              label="Selling godown · one per invoice"
              value={draft.godown}
              onChange={(godown) => setDraft({ ...draft, godown })}
              options={state.locations}
            />
          ) : (
            <Field
              label="Order name (optional)"
              value={draft.orderName}
              onChange={(e) =>
                setDraft({ ...draft, orderName: e.target.value })
              }
            />
          )}
          <Section
            title="Items"
            action={
              <LinkButton onClick={() => setSheet("item")}>
                <Plus size={13} />
                Add item
              </LinkButton>
            }
          />
          {draft.lines.map((l, i) => {
            const current = reviewed[i] ?? l;
            return (
              <Card key={l.id}>
                <ItemRow
                  name={l.name}
                  code={l.code || "Custom request · no stock master"}
                  photo={
                    state.items.find((item) => item.id === l.itemId)?.photos[0]
                  }
                  amount={
                    l.rate === null ? (
                      <Tag tone="warn">
                        {draft.kind === "SO"
                          ? "Quote pending"
                          : "Price pending"}
                      </Tag>
                    ) : (
                      money(lineBasis(current))
                    )
                  }
                />
                <Row
                  label="Quantity"
                  value={
                    <Qty
                      value={l.qty}
                      label={`Checkout ${l.name}`}
                      onChange={(qty) =>
                        setDraft({
                          ...draft,
                          lines: qty
                            ? draft.lines.map((x, n) =>
                                n === i ? { ...x, qty } : x,
                              )
                            : draft.lines.filter((_, n) => n !== i),
                        })
                      }
                    />
                  }
                />
                <div className="rv-grid2">
                  <Field
                    label={
                      draft.kind === "SO"
                        ? "Quoted rate (INR)"
                        : "Transaction rate (INR)"
                    }
                    type="number"
                    min="0"
                    step="0.01"
                    value={l.rate === null ? "" : l.rate / 100}
                    onChange={(e) =>
                      patchLine(i, {
                        rate:
                          e.target.value === ""
                            ? null
                            : Math.round(Number(e.target.value) * 100),
                        manualRate: true,
                      })
                    }
                  />
                  <Field
                    label="Line discount (INR)"
                    type="number"
                    min="0"
                    step="0.01"
                    value={l.discount / 100}
                    onChange={(e) =>
                      patchLine(i, {
                        discount: Math.round(Number(e.target.value) * 100),
                      })
                    }
                  />
                </div>
                {current.allocations && (
                  <p className="rv-caption">
                    Selling-price FIFO:{" "}
                    {current.allocations
                      .map(
                        (a) =>
                          `${a.qty} × ${a.price === null ? "Price pending" : money(a.price)}`,
                      )
                      .join(" + ")}
                    {l.manualRate ? " · reviewed transaction rate applied" : ""}
                  </p>
                )}
                {draft.kind === "SO" && (
                  <>
                    <div className="rv-spread">
                      <span className="rv-muted">
                        Work instructions · {l.groups.length || 1} groups
                      </span>
                      <LinkButton onClick={() => setGroupIndex(i)}>
                        Edit groups
                        <ChevronRight size={13} />
                      </LinkButton>
                    </div>
                    {l.groups.map((g) => (
                      <p key={g.id} className="rv-caption">
                        {g.qty} {l.unit} · {g.work} · v{g.version}
                      </p>
                    ))}
                  </>
                )}
                {draft.kind === "SI" && l.ownership === "custom" && (
                  <Select
                    label="Actual received variant *"
                    value={l.itemId ?? ""}
                    onChange={(id) => {
                      const item = state.items.find((i) => i.id === id)!;
                      patchLine(i, {
                        itemId: id,
                        code: item.code,
                        name: item.name,
                        ownership: "owned",
                        rate: l.rate ?? item.cohorts[0]?.price ?? null,
                      });
                    }}
                    options={[
                      { value: "", label: "Select eligible actual stock" },
                      ...state.items
                        .filter((i) => i.group === "Finished")
                        .map((i) => ({
                          value: i.id,
                          label: `${i.code} · ${available(i, draft.godown)} available`,
                        })),
                    ]}
                  />
                )}
              </Card>
            );
          })}
          <details className="rv-disclosure">
            <summary>Discounts & charges</summary>
            <div>
              <div className="rv-grid2">
                <Field
                  label="Bill discount (INR)"
                  type="number"
                  min="0"
                  step="0.01"
                  value={draft.billDiscount / 100}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      billDiscount: Math.round(Number(e.target.value) * 100),
                    })
                  }
                />
                <Field
                  label="Freight / work / other charges (INR)"
                  type="number"
                  min="0"
                  step="0.01"
                  value={draft.charges / 100}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      charges: Math.round(Number(e.target.value) * 100),
                    })
                  }
                />
              </div>
              <Field
                label="Charge GST % (illustrative)"
                type="number"
                min="0"
                max="100"
                value={draft.chargeTax}
                onChange={(e) =>
                  setDraft({ ...draft, chargeTax: Number(e.target.value) })
                }
              />
            </div>
          </details>
          <details className="rv-disclosure">
            <summary>Tax & billing details</summary>
            <div>
              <Field
                label="Billing address"
                value={draft.address}
                onChange={(e) =>
                  setDraft({ ...draft, address: e.target.value })
                }
              />
              <Field
                label="GSTIN (if applicable)"
                value={draft.gstin}
                onChange={(e) => setDraft({ ...draft, gstin: e.target.value })}
              />
              <Select
                label="Tax treatment"
                value={draft.taxMode}
                onChange={(taxMode) => setDraft({ ...draft, taxMode })}
                options={["CGST + SGST", "IGST"]}
              />
              {draft.lines.map((l, i) => (
                <div className="rv-grid2" key={l.id}>
                  <Field
                    label={`${l.name} · HSN/SAC`}
                    value={l.hsn}
                    onChange={(e) => patchLine(i, { hsn: e.target.value })}
                  />
                  <Field
                    label="GST %"
                    type="number"
                    value={l.tax}
                    onChange={(e) =>
                      patchLine(i, { tax: Number(e.target.value) })
                    }
                  />
                </div>
              ))}
              <Row label="Tax included" value={money(totals.tax)} />
              <p className="rv-caption">
                Demo classifications are illustrative, not statutory validation.
              </p>
            </div>
          </details>
          <details className="rv-disclosure" open>
            <summary>{draft.kind === "SO" ? "Advance" : "Payment"}</summary>
            <div>
              {draft.payments.map((p, i) => (
                <Card key={i}>
                  <div className="rv-grid2">
                    <Select
                      label="Method"
                      value={p.method}
                      onChange={(method) =>
                        setDraft({
                          ...draft,
                          payments: draft.payments.map((x, n) =>
                            n === i ? { ...x, method } : x,
                          ),
                        })
                      }
                      options={["UPI", "Cash", "Card", "Bank"]}
                    />
                    <Field
                      label="Amount received (INR)"
                      type="number"
                      min="0"
                      step="0.01"
                      value={p.amount / 100}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          payments: draft.payments.map((x, n) =>
                            n === i
                              ? {
                                  ...x,
                                  amount: Math.round(
                                    Number(e.target.value) * 100,
                                  ),
                                }
                              : x,
                          ),
                        })
                      }
                    />
                  </div>
                  <Field
                    label="Payment reference"
                    value={p.reference}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        payments: draft.payments.map((x, n) =>
                          n === i ? { ...x, reference: e.target.value } : x,
                        ),
                      })
                    }
                  />
                </Card>
              ))}
              <div className="rv-spread">
                <LinkButton
                  onClick={() =>
                    setDraft({
                      ...draft,
                      payments: [
                        ...draft.payments,
                        { method: "Cash", amount: 0, reference: "" },
                      ],
                    })
                  }
                >
                  Add split payment
                </LinkButton>
                <LinkButton
                  onClick={() =>
                    setDraft({
                      ...draft,
                      payments: [
                        {
                          method: "UPI",
                          amount: Math.max(0, totals.total - draft.advance),
                          reference: "",
                        },
                      ],
                    })
                  }
                >
                  Record paid in full
                </LinkButton>
              </div>
              {draft.sourceOrder && draft.kind === "SI" && (
                <Field
                  label={`Apply ${draft.sourceOrder} advance · ${money(advanceAvailable(state, draft.sourceOrder))} available`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={draft.advance / 100}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      advance: Math.round(Number(e.target.value) * 100),
                    })
                  }
                />
              )}
              <Row
                label={
                  draft.kind === "SO"
                    ? "Remaining at delivery"
                    : "Balance after payment / advance"
                }
                value={money(balanceNow)}
              />
              {draft.kind === "SI" && (
                <label className="rv-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.allowCredit}
                    onChange={(e) =>
                      setDraft({ ...draft, allowCredit: e.target.checked })
                    }
                  />
                  Allow credit for this invoice
                </label>
              )}
              <Field
                label="Due / requested date"
                type="date"
                value={draft.due}
                onChange={(e) => setDraft({ ...draft, due: e.target.value })}
              />
            </div>
          </details>
          {!draft.sourceOrder && draft.kind === "SI" && (
            <LinkButton onClick={() => setSheet("link-order")}>
              Link Sales Order explicitly
            </LinkButton>
          )}
          {draft.kind === "SO" && (
            <LinkButton onClick={() => setSheet("custom")}>
              Add Custom Item
            </LinkButton>
          )}
          {(stockError || calcError) && (
            <Notice danger>{stockError || calcError}</Notice>
          )}
          <p className="rv-caption">
            {draft.kind === "SO"
              ? "Sales Orders create no stock reservation or sale."
              : "Confirming an invoice deducts only eligible stock in this godown once. Payments are employee recorded."}
          </p>
        </div>
      </div>
      <div className="rv-dock">
        <div>
          <small>
            {draft.kind === "SO" ? "Order estimate" : "Invoice total"}
          </small>
          <strong>
            {draft.kind === "SO" && draft.lines.some((l) => l.rate === null)
              ? totals.total
                ? `${money(totals.total)} + pending quotes`
                : "Quote pending"
              : money(totals.total)}
          </strong>
        </div>
        <Button primary disabled={!!calcError} onClick={confirm}>
          Confirm {draft.kind === "SO" ? "sales order" : "invoice"}
          <ChevronRight size={13} />
        </Button>
      </div>
      {sheet === "customer" && (
        <PartyPicker
          kind="Customers"
          onSelect={(p) =>
            setDraft({
              ...draft,
              customerId: p.id,
              name: p.name,
              phone: p.phone,
              address: p.address,
              gstin: p.gstin,
            })
          }
          onClose={() => setSheet("")}
        />
      )}{" "}
      {sheet === "item" && (
        <ItemPicker
          title="Add checkout item"
          includeMaterials={false}
          onSelect={(item, qty) =>
            setDraft({
              ...draft,
              lines: draft.lines.some(
                (l) => l.itemId === item.id && !l.soLineId,
              )
                ? draft.lines.map((l) =>
                    l.itemId === item.id && !l.soLineId
                      ? { ...l, qty: l.qty + qty }
                      : l,
                  )
                : [
                    ...draft.lines,
                    { ...saleLine(item, qty), id: uid("checkout-line") },
                  ],
            })
          }
          onClose={() => setSheet("")}
        />
      )}{" "}
      {sheet === "custom" && (
        <CustomItem
          onClose={() => setSheet("")}
          onSave={(line) => {
            setDraft({ ...draft, kind: "SO", lines: [...draft.lines, line] });
            setSheet("");
          }}
        />
      )}{" "}
      {sheet === "link-order" && (
        <Sheet title="Link Sales Order" onClose={() => setSheet("")}>
          {state.sales
            .filter((s) => s.kind === "SO" && s.customerId === draft.customerId)
            .map((s) => (
              <Button
                className="block rv-mb"
                key={s.id}
                onClick={() => {
                  setDraft({
                    ...draft,
                    sourceOrder: s.id,
                    advance: Math.min(
                      advanceAvailable(state, s.id),
                      totals.total,
                    ),
                  });
                  setSheet("");
                }}
              >
                {s.id} · {s.name}
              </Button>
            ))}
          <p className="rv-caption">
            Starting from the recorded SO also prefills its exact remaining
            lines. Additional ready-made items remain unlinked.
          </p>
        </Sheet>
      )}
      {groupIndex !== null && (
        <InstructionSheet
          line={draft.lines[groupIndex]}
          onClose={() => setGroupIndex(null)}
          onSave={(groups) => {
            patchLine(groupIndex, { groups });
            setGroupIndex(null);
          }}
        />
      )}
    </>
  );
}
function InstructionSheet({
  line,
  onSave,
  onClose,
}: {
  line: SaleLine;
  onSave: (groups: Instruction[]) => void;
  onClose: () => void;
}) {
  const [groups, setGroups] = useState<Instruction[]>(
    line.groups.length
      ? structuredClone(line.groups)
      : [
          {
            id: uid("group"),
            qty: line.qty,
            work: "Standard",
            notes: "",
            media: [],
            version: 1,
            history: [],
          },
        ],
  );
  const sum = groups.reduce((n, g) => n + g.qty, 0);
  function patch(i: number, value: Partial<Instruction>) {
    setGroups(groups.map((g, n) => (n === i ? { ...g, ...value } : g)));
  }
  return (
    <Sheet
      title="Quantity-based instructions"
      subtitle={`${line.name} · ${line.qty} ${line.unit}`}
      onClose={onClose}
      footer={
        <Button
          primary
          disabled={sum !== line.qty || groups.some((g) => g.qty <= 0)}
          onClick={() =>
            onSave(
              groups.map((g) => {
                const old = line.groups.find((x) => x.id === g.id);
                if (!old || JSON.stringify(old) === JSON.stringify(g)) return g;
                return {
                  ...g,
                  version: old.version + 1,
                  history: [
                    ...old.history,
                    {
                      version: old.version,
                      work: old.work,
                      notes: old.notes,
                      media: old.media,
                      at: new Date().toISOString(),
                    },
                  ],
                };
              }),
            )
          }
        >
          Save groups
        </Button>
      }
    >
      {groups.map((g, i) => (
        <Card key={g.id}>
          <Field
            label="Quantity for these instructions"
            type="number"
            min="1"
            value={g.qty}
            onChange={(e) => patch(i, { qty: Number(e.target.value) })}
          />
          <Field
            label="Work requirement"
            value={g.work}
            onChange={(e) => patch(i, { work: e.target.value })}
          />
          <Notes
            label="Notes"
            value={g.notes}
            onChange={(notes) => patch(i, { notes })}
          />
          <AttachmentPicker
            ids={g.media}
            onChange={(media) => patch(i, { media })}
          />
          <LinkButton
            onClick={() => setGroups(groups.filter((x) => x.id !== g.id))}
          >
            Remove group
          </LinkButton>
        </Card>
      ))}
      <Button
        className="block"
        onClick={() =>
          setGroups([
            ...groups,
            {
              id: uid("group"),
              qty: Math.max(1, line.qty - sum),
              work: "",
              notes: "",
              media: [],
              version: 1,
              history: [],
            },
          ])
        }
      >
        <Plus size={14} />
        Add instruction group
      </Button>
      <Notice danger={sum !== line.qty}>
        {sum} of {line.qty} assigned. Group quantities must equal the line
        quantity.
      </Notice>
    </Sheet>
  );
}
function SalesRecords() {
  const { state, go } = useReview(),
    [query, setQuery] = useState(""),
    [tab, setTab] = useState("All");
  return (
    <>
      <Header
        title="Sales records"
        subtitle="Orders, invoices & linked history"
      />
      <div className="rv-scroll">
        <div className="rv-page">
          <Tabs
            options={["All", "Sales Orders", "Sales Invoices"]}
            value={tab}
            onChange={setTab}
          />
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search reference, customer or phone"
          />
          {[...state.sales]
            .reverse()
            .filter(
              (s) =>
                (tab === "All" ||
                  s.kind === (tab === "Sales Orders" ? "SO" : "SI")) &&
                `${s.id} ${s.name} ${s.customer.name} ${s.customer.phone}`
                  .toLowerCase()
                  .includes(query.toLowerCase()),
            )
            .map((s) => (
              <Card key={s.id}>
                <button
                  className="rv-list-button"
                  onClick={() =>
                    go({ module: "Sales", screen: "record", id: s.id })
                  }
                >
                  <div className="rv-grow">
                    <strong>
                      {s.id} · {s.customer.name}
                    </strong>
                    <small>
                      {s.kind === "SO"
                        ? s.name || "Sales Order"
                        : "Sales Invoice"}{" "}
                      · {s.date}
                    </small>
                  </div>
                  <strong>{money(s.total)}</strong>
                  <ChevronRight size={16} />
                </button>
              </Card>
            ))}
        </div>
      </div>
    </>
  );
}
function RecordedSale({ id }: { id: string }) {
  const { state, commit, go, toast, view } = useReview(),
    s = state.sales.find((s) => s.id === id),
    [sheet, setSheet] = useState(() =>
      view.prompt === "production" &&
      s?.kind === "SO" &&
      s.lines.some(
        (l) =>
          l.ownership !== "owned" ||
          l.groups.some((g) => g.work !== "Standard"),
      ) &&
      !sessionStorage.getItem(`review-production-prompt-${id}`)
        ? "production-prompt"
        : "",
    ),
    [lineIndex, setLineIndex] = useState<number | null>(null),
    [custodyName, setCustodyName] = useState(""),
    [custodyQty, setCustodyQty] = useState(1),
    [custodyPhotos, setCustodyPhotos] = useState<string[]>([]),
    [cancelLine, setCancelLine] = useState(""),
    [cancelQty, setCancelQty] = useState(1),
    [reason, setReason] = useState(""),
    [advanceTreatment, setAdvanceTreatment] = useState(
      "Keep linked advance for review",
    ),
    [courier, setCourier] = useState({ name: "", reference: "", date: "" });
  if (!s) return <Empty>Recorded transaction unavailable.</Empty>;
  const prd = state.prds.find((p) => p.sourceOrder === s.id);
  function finishPrompt() {
    sessionStorage.setItem(`review-production-prompt-${id}`, "seen");
    setSheet("");
  }
  return (
    <>
      <Header
        title={
          s.kind === "SI" ? "Recorded sales invoice" : "Confirmed sales order"
        }
        subtitle={`${s.id} · ${s.date}`}
      />
      <div className="rv-scroll">
        <div className="rv-page">
          {s.kind === "SI" ? (
            <InvoicePreview sale={s} />
          ) : (
            <>
              <Card>
                <strong>{s.name || "Sales Order"}</strong>
                <Row
                  label="Customer"
                  value={`${s.customer.name} · ${s.customer.phone}`}
                />
                <Row
                  label="Estimate"
                  value={
                    s.lines.some((l) => l.rate === null)
                      ? s.total
                        ? `${money(s.total)} + pending quotes`
                        : "Quote pending"
                      : money(s.total)
                  }
                />
                <Row
                  label="Unused advance"
                  value={money(advanceAvailable(state, s.id))}
                />
              </Card>
              {s.lines.map((l, i) => (
                <Card key={l.id}>
                  <ItemRow
                    name={l.name}
                    code={l.code || "Custom request / customer-owned work"}
                    photo={
                      state.items.find((item) => item.id === l.itemId)
                        ?.photos[0]
                    }
                    amount={`${l.qty} ${l.unit}`}
                  />
                  <Row
                    label="Remaining to invoice"
                    value={remainingOrder(state, s, l)}
                  />
                  {l.groups.map((g) => (
                    <p className="rv-caption" key={g.id}>
                      {g.qty} {l.unit} · {g.work} · revision {g.version}
                    </p>
                  ))}
                  <LinkButton onClick={() => setLineIndex(i)}>
                    Revise instructions
                  </LinkButton>
                </Card>
              ))}
            </>
          )}
          <Button
            primary
            className="block rv-mt"
            onClick={() => setSheet("share")}
          >
            <Share2 size={16} />
            Share
          </Button>
          {s.kind === "SI" ? (
            <>
              <div className="rv-spread">
                <LinkButton onClick={() => setSheet("share")}>
                  Print / Save PDF
                </LinkButton>
                <LinkButton onClick={() => setSheet("adjust")}>
                  Return / Adjust
                </LinkButton>
              </div>
              <Card>
                <Row
                  label="Current balance"
                  value={money(Math.max(0, balance(state, s)))}
                />
                {balance(state, s) < 0 && (
                  <Row
                    label="Customer credit"
                    value={money(-balance(state, s))}
                  />
                )}
                <Row
                  label="Accounting"
                  value={
                    <LinkButton onClick={() => setSheet("accounting")}>
                      <Tag tone="warn">
                        {state.outbox.find((o) => o.sourceId === s.id)
                          ?.status ?? "Not connected"}
                      </Tag>
                    </LinkButton>
                  }
                />
              </Card>
              <div className="rv-grid2">
                <Button onClick={() => setSheet("payment")}>
                  Record payment
                </Button>
                <Button onClick={() => setSheet("courier")}>
                  Courier details
                </Button>
              </div>
            </>
          ) : (
            <>
              <Card>
                <div className="rv-spread">
                  <strong>Production</strong>
                  {prd ? (
                    <LinkButton
                      onClick={() =>
                        go({ module: "Production", screen: "prd", id: prd.id })
                      }
                    >
                      {prd.id}
                      <ChevronRight size={14} />
                    </LinkButton>
                  ) : (
                    <LinkButton
                      onClick={() =>
                        go({
                          module: "Production",
                          screen: "prd-edit",
                          id: s.id,
                        })
                      }
                    >
                      Create one PRD
                    </LinkButton>
                  )}
                </div>
                <p className="rv-caption">
                  Only work requiring production is included. Choosing later
                  keeps this SO pending.
                </p>
              </Card>
              <div className="rv-grid2">
                <Button
                  onClick={() =>
                    go({ module: "Sales", screen: "checkout", id: s.id })
                  }
                >
                  Invoice remaining
                </Button>
                <Button onClick={() => setSheet("payment")}>
                  Record advance
                </Button>
              </div>
              <div className="rv-spread">
                <LinkButton onClick={() => setSheet("custody")}>
                  Receive customer garment
                </LinkButton>
                <LinkButton onClick={() => setSheet("cancel")}>
                  Cancel outstanding
                </LinkButton>
              </div>
            </>
          )}
          <Section title="Linked history" />
          {state.adjustments
            .filter((a) => a.sourceId === s.id)
            .map((a) => (
              <Card key={a.id}>
                <strong>
                  {a.id} · {a.kind}
                </strong>
                <Row label={a.reason} value={money(a.amount)} />
              </Card>
            ))}
          {state.sales
            .filter((x) => x.sourceOrder === s.id)
            .map((x) => (
              <Button
                className="block rv-mb"
                key={x.id}
                onClick={() =>
                  go({ module: "Sales", screen: "record", id: x.id })
                }
              >
                {x.id} · {money(x.total)}
              </Button>
            ))}
          <LinkButton onClick={() => setSheet("activity")}>
            Activity history
          </LinkButton>
          <LinkButton
            onClick={() =>
              go({ module: "More", screen: "party", id: s.customerId })
            }
          >
            Open Customer account
          </LinkButton>
        </div>
      </div>
      {sheet === "production-prompt" && (
        <Sheet
          title="Create Production Order?"
          subtitle={s.id}
          onClose={finishPrompt}
          footer={
            <Button
              primary
              onClick={() => {
                const record = {
                  id: nextId("PRD", state.prds, 103),
                  name: s.name || `${s.customer.name} · custom work`,
                  sourceOrder: s.id,
                  work: "Custom work",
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
                      qty: l.groups.length
                        ? l.groups
                            .filter((g) => g.work !== "Standard")
                            .reduce((n, g) => n + g.qty, 0)
                        : l.qty,
                      unit: l.unit,
                      instructions: l.groups
                        .filter((g) => g.work !== "Standard")
                        .map(
                          (g) =>
                            `${g.work}: ${g.notes} · revision ${g.version}`,
                        )
                        .join("\n"),
                      media: l.groups.flatMap((g) => g.media),
                      soLineId: l.id,
                      ownership: l.ownership,
                    })),
                };
                if (commit(`prd-from-${s.id}`, { type: "prd", record })) {
                  finishPrompt();
                  go({ module: "Production", screen: "prd", id: record.id });
                }
              }}
            >
              Yes · create one multi-item PRD
            </Button>
          }
        >
          <Notice>
            Carry the quantities, current instruction revisions and media for
            the items requiring work into one Production Order. No stock is
            reserved or moved.
          </Notice>
          <Button className="block" onClick={finishPrompt}>
            Not now · keep SO pending
          </Button>
        </Sheet>
      )}
      {sheet === "share" && (
        <ShareFiles
          sale={s.kind === "SI" ? s : undefined}
          slip={
            s.kind === "SO"
              ? {
                  name: s.id,
                  text: `${state.business.name}\nSALES ORDER ${s.id}\n${s.customer.name}\n${s.lines.map((l) => `${l.name} · ${l.qty} ${l.unit}`).join("\n")}\nEstimate ${money(s.total)}`,
                }
              : undefined
          }
          onClose={() => setSheet("")}
        />
      )}{" "}
      {sheet === "adjust" && (
        <AdjustSheet sale={s} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "payment" && (
        <PaymentSheet sale={s} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "accounting" && (
        <AccountingSheet id={id} onClose={() => setSheet("")} />
      )}{" "}
      {sheet === "activity" && (
        <ActivitySheet id={id} onClose={() => setSheet("")} />
      )}{" "}
      {lineIndex !== null && (
        <InstructionSheet
          line={s.lines[lineIndex]}
          onClose={() => setLineIndex(null)}
          onSave={(groups) => {
            if (
              commit(uid("instructions"), {
                type: "instructions",
                orderId: s.id,
                lineId: s.lines[lineIndex].id,
                groups,
              })
            )
              setLineIndex(null);
          }}
        />
      )}{" "}
      {sheet === "custody" && (
        <Sheet
          title="Customer-owned garment intake"
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                if (
                  commit(uid("intake"), {
                    type: "custody",
                    record: {
                      id: uid("CUST"),
                      customerId: s.customerId,
                      orderId: s.id,
                      name: custodyName,
                      qty: custodyQty,
                      location: state.business.godown,
                      photos: custodyPhotos,
                    },
                  })
                ) {
                  toast(
                    "Physical custody recorded. Owned stock remains unchanged.",
                  );
                  setSheet("");
                }
              }}
            >
              Confirm physical intake
            </Button>
          }
        >
          <Field
            label="Actual garment description *"
            value={custodyName}
            onChange={(e) => setCustodyName(e.target.value)}
          />
          <Field
            label="Quantity physically received"
            type="number"
            min="1"
            value={custodyQty}
            onChange={(e) => setCustodyQty(Number(e.target.value))}
          />
          <AttachmentPicker ids={custodyPhotos} onChange={setCustodyPhotos} />
          <Notice>
            Custody reference links to this order and can be selected in a Job
            Issue. This is not a purchase or saleable stock receipt.
          </Notice>
        </Sheet>
      )}
      {sheet === "cancel" && (
        <Sheet
          title="Cancel outstanding quantities"
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                if (
                  commit(uid("cancel-order"), {
                    type: "cancelOrder",
                    orderId: s.id,
                    lineId: cancelLine,
                    qty: cancelQty,
                    reason,
                    advanceTreatment,
                  })
                ) {
                  toast(
                    "Cancellation recorded. Linked production remains for review.",
                  );
                  setSheet("");
                }
              }}
            >
              Record cancellation
            </Button>
          }
        >
          <Select
            label="Order line"
            value={cancelLine}
            onChange={setCancelLine}
            options={[
              { value: "", label: "Choose an outstanding line" },
              ...s.lines.map((l) => ({
                value: l.id,
                label: `${l.name} · ${remainingOrder(state, s, l)} remaining`,
              })),
            ]}
          />
          <Field
            label="Cancel quantity"
            type="number"
            min="1"
            value={cancelQty}
            onChange={(e) => setCancelQty(Number(e.target.value))}
          />
          <Field
            label="Reason *"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Select
            label="Advance treatment"
            value={advanceTreatment}
            onChange={setAdvanceTreatment}
            options={[
              "Keep linked advance for review",
              "Refund to be recorded separately",
              "Carry-forward credit to be recorded separately",
              "Retained by customer agreement",
            ]}
          />
          <Notice>
            Existing JIs, receipts, consumed materials and charges are retained.
            Advance settlement is a separate record.
          </Notice>
        </Sheet>
      )}
      {sheet === "courier" && (
        <Sheet
          title="Courier metadata"
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                if (
                  commit(uid("courier"), {
                    type: "courier",
                    saleId: s.id,
                    record: courier,
                  })
                ) {
                  toast(
                    "Courier metadata saved. The issued invoice is unchanged.",
                  );
                  setSheet("");
                }
              }}
            >
              Save courier details
            </Button>
          }
        >
          <Field
            label="Courier / transporter"
            value={courier.name}
            onChange={(e) => setCourier({ ...courier, name: e.target.value })}
          />
          <Field
            label="LR / AWB / tracking reference"
            value={courier.reference}
            onChange={(e) =>
              setCourier({ ...courier, reference: e.target.value })
            }
          />
          <Field
            label="Dispatch date"
            type="date"
            value={courier.date}
            onChange={(e) => setCourier({ ...courier, date: e.target.value })}
          />
          <Notice>
            Transport metadata does not rewrite the issued financial snapshot.
          </Notice>
        </Sheet>
      )}
    </>
  );
}
export function InvoicePreview({ sale: s }: { sale: Sale }) {
  return (
    <div className="rv-invoice">
      <h2>{s.seller.name.toUpperCase()}</h2>
      <p className="rv-caption" style={{ textAlign: "center" }}>
        TAX INVOICE · FICTIONAL DESIGN REVIEW
      </p>
      <p className="rv-caption rv-mt">
        {s.seller.address}
        <br />
        GSTIN {s.seller.gstin}
      </p>
      <Row label="Bill to" value={s.customer.name} />
      <Row label="Invoice" value={`${s.id} · ${s.date}`} />
      <table>
        <thead>
          <tr>
            <th>Item / code</th>
            <th>Qty</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {calculate(s.lines, s.billDiscount, s.charges, s.chargeTax).rows.map(
            (r, i) => (
              <tr key={r.lineId}>
                <td>
                  {s.lines[i].name}
                  <small>
                    {s.lines[i].code} · {s.lines[i].colour} / {s.lines[i].size}
                  </small>
                  <small>
                    HSN {s.lines[i].hsn} · GST {s.lines[i].tax}% incl.
                  </small>
                </td>
                <td>{s.lines[i].qty}</td>
                <td>{money(r.gross)}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      <Row label="Taxable" value={money(s.taxable)} />
      {s.taxMode === "IGST" ? (
        <Row label="IGST" value={money(s.tax)} />
      ) : (
        <>
          <Row label="CGST" value={money(Math.floor(s.tax / 2))} />
          <Row label="SGST" value={money(s.tax - Math.floor(s.tax / 2))} />
        </>
      )}
      <Row
        label={<strong>Total</strong>}
        value={<strong>{money(s.total)}</strong>}
      />
      <Row
        label="Advance / receipts at issue"
        value={`${money(s.advanceApplied)} / ${money(s.paid)}`}
      />
      <Row
        label="Due at issue"
        value={money(s.total - s.paid - s.advanceApplied)}
      />
      <p className="rv-caption rv-mt">
        Authorised signature · immutable issue snapshot
      </p>
    </div>
  );
}
