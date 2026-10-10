"use client";
import { useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  MoreHorizontal,
  Plus,
  Maximize,
  Shirt,
  Camera,
  Check,
} from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useAuth } from "@/lib/auth";
import { ShareButton } from "@/components/share/ShareSheet";
import { productShareAdapter } from "@/lib/share/adapters/product";
import { canShareAny } from "@/lib/share/policy";
import {
  detailKey,
  label,
  passportDetails,
  passportHistory,
  type PassportData,
  type PassportStock,
} from "@/lib/passport/shared";
import { knowledgeDetails } from "@/lib/passport/resolved";
import type { Target } from "@/lib/smart-capture/generated/clothing-profile";
import { CategorySuggestion } from "./CategorySuggestion";
import "./passport-overview.css";

type Props = {
  data: PassportData;
  stock: PassportStock | null;
  stockError: string;
  image: string | null;
  photos: { asset_id: string; roles: string[] }[];
  selected?: string;
  photoUrl: (id: string, thumb?: boolean) => string;
  onPhoto: (id: string) => void;
  onImageError: React.ReactEventHandler<HTMLImageElement>;
  onViewer: () => void;
  onCapture: () => void;
  onBack: () => void;
  onManage: () => void;
  onEdit: (target: Target, attribute: string, title: string) => void;
  onManual: (attribute?: string) => void;
  onRefresh: () => void;
  onStock: () => void;
  onReviewAll: (
    items: { target: Target; attribute: string; title: string }[],
  ) => void;
  onHistory: () => void;
};
const tabs = ["Attributes", "Stock", "Pricing", "History", "Details"] as const;
const money = (n: number | null | undefined) =>
  n == null
    ? "Not set"
    : new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2,
      }).format(n);
const colours: Record<string, string> = {
  navy: "#202953",
  blue: "#527ba4",
  red: "#a73537",
  green: "#506e48",
  black: "#222",
  white: "#f6f5ee",
  gold_tone: "#b99a42",
  pink: "#d591ad",
  beige: "#d4bea0",
  maroon: "#80384d",
  orange: "#bd562e",
  yellow: "#ddbd54",
  purple: "#81658e",
  brown: "#795743",
  ivory: "#fffff0",
  peach: "#ffcba4",
  mustard: "#c5a12e",
  teal: "#287d79",
  lavender: "#b49ad6",
  silver_tone: "#b8bcc3",
  copper_tone: "#b87333",
  grey: "#97979b",
};
export function PassportOverview(props: Props) {
  const { data, stock, image, photos, selected } = props,
    p = data.profile,
    s = useOSStore(),
    auth = useAuth();
  const [tab, setTab] = useState<(typeof tabs)[number]>("Attributes"),
    [menu, setMenu] = useState(false),
    [copied, setCopied] = useState(false),
    [filter, setFilter] = useState("All");
  const product = s.products.find((x) => x.id === data.product.id),
    item = s.itemMasters.find((x) => x.id === product?.item_master_id);
  const component = p?.components.find((x) => x.role === "primary"),
    regions = component?.region_slots || [],
    body =
      regions.find((x) => ["body", "front"].includes(x.kind)) || regions[0];
  const fields = data.knowledge
    ? knowledgeDetails(data.knowledge)
    : p
      ? passportDetails(p)
      : null;
  const here = stock?.locations.find((x) => x.here),
    available = here?.available,
    unit = item?.default_unit || "pcs",
    rate = item?.sale_rate ?? item?.default_rate;
  const target = (kind?: string): Target => ({
    component_id: component?.component_id || "",
    region_id:
      kind === "component"
        ? null
        : regions.find((x) => x.kind === kind)?.region_id ||
          body?.region_id ||
          null,
  });
  const cards = [
    { title: "Colour", key: "colour.primary", target: target("body") },
    { title: "Pattern", key: "pattern.family", target: target("body") },
    ...(["kurta", "blouse", "dress", "jacket"].includes(
      component?.category || "",
    )
      ? [
          {
            title: "Neckline",
            key: regions.some((x) => x.kind === "collar")
              ? "collar.type"
              : "neckline.shape",
            target: target(
              regions.some((x) => x.kind === "collar") ? "collar" : "neckline",
            ),
          },
          {
            title: "Sleeve",
            key: "sleeve.length",
            target: target("component"),
          },
        ]
      : []),
    ...(regions.find((x) => ["hem", "border", "pallu"].includes(x.kind))
      ? [
          {
            title: regions.find((x) =>
              ["hem", "border", "pallu"].includes(x.kind),
            )!.label,
            key: "pattern.family",
            target: target(
              regions.find((x) => ["hem", "border", "pallu"].includes(x.kind))!
                .kind,
            ),
          },
        ]
      : []),
    {
      title: "Material",
      key: "materials.fabric_name",
      target: target("component"),
    },
    { title: "Work", key: "work.appearance", target: target("body") },
  ].map((c) => {
    const k = detailKey(c.target, c.key);
    return {
      ...c,
      accepted: fields?.selected.get(k),
      suggestion: fields?.suggestions.get(k),
    };
  });
  const pending = cards.filter((c) => !c.accepted && c.suggestion);
  const changeTab = (next: typeof tab) => {
    setTab(next);
    setMenu(false);
  };
  const row = (name: string, value: React.ReactNode) => (
    <div className="po-row" key={name}>
      <span>{name}</span>
      <span>{value ?? "Not set"}</span>
    </div>
  );
  const editLink = item && data.canEdit ? `/more/items/${item.id}/edit` : null;
  const purchases = s.purchaseLines
    .filter((l) => l.product_id === data.product.id)
    .map((line) => ({
      line,
      invoice: s.purchases.find((p) => p.id === line.purchase_entry_id),
    }))
    .filter((x) => x.invoice?.status === "confirmed");
  const lastPurchase = [...purchases].sort((a, b) =>
    (b.invoice?.created_at || "").localeCompare(a.invoice?.created_at || ""),
  )[0];
  const history = [
    ...purchases.map(({ line, invoice }) => ({
      id: line.id,
      kind: "Stock",
      at: invoice!.created_at,
      title: `Purchased ${line.quantity} ${line.unit}`,
      detail: invoice!.invoice_number || "Purchase invoice",
    })),
    ...s.movements
      .filter((m) => m.product_id === data.product.id)
      .map((m) => ({
        id: m.id,
        kind: "Stock",
        at: m.created_at,
        title: label(m.movement_type),
        detail: `${m.quantity} ${m.unit || unit}`,
      })),
    ...s.jobs
      .filter((j) => j.product_id === data.product.id)
      .map((j) => ({
        id: j.id,
        kind: "Production",
        at: j.created_at,
        title: label(j.stage),
        detail: label(j.status),
      })),
    ...s.saleLines
      .filter((l) => l.product_id === data.product.id)
      .map((l) => ({
        id: l.id,
        kind: "Sales",
        at:
          s.saleEntries.find((sale) => sale.id === l.sale_entry_id)
            ?.created_at || "",
        title: `Sale · ${l.quantity} ${l.unit || unit}`,
        detail: money(l.selling_price),
      })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .filter((e) => filter === "All" || filter === e.kind);
  return (
    <div className={`po po-${tab.toLowerCase()}`}>
      <div className="po-toolbar">
        <button aria-label="Back to previous view" onClick={props.onBack}>
          <ChevronLeft size={20} />
        </button>
        {canShareAny((auth.user?.role ?? null) as never, "product") ? (
          <ShareButton
            className="sh-icon"
            label="Share product"
            adapter={() =>
              productShareAdapter({
                data,
                photos,
                stock: stock ?? null,
                price: null,
                photoUrl: (id, view) =>
                  view === "thumbnail"
                    ? props.photoUrl(id, true)
                    : view === "display"
                      ? `/api/products/${encodeURIComponent(data.product.id)}/passport/photo/${encodeURIComponent(id)}?profile=${encodeURIComponent(data.profile?.profile_id || "")}&view=display`
                      : props.photoUrl(id, false),
              })
            }
          />
        ) : null}
        <button
          aria-label="Product actions"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <MoreHorizontal size={22} />
        </button>
        {menu ? (
          <div className="po-menu">
            <button onClick={props.onManage}>Manage catalogue entry</button>
            {data.canInspect ? (
              <Link href={`/more/product-analysis?product=${data.product.id}`}>
                Inspect analysis
              </Link>
            ) : null}
            <button onClick={props.onHistory}>Full review history</button>
          </div>
        ) : null}
      </div>
      {tab === "Attributes" ? (
        <>
          <button
            className="po-hero"
            onClick={props.onViewer}
            disabled={!image}
            aria-label="View original photo"
          >
            {image ? (
              <img
                src={image}
                alt={data.product.title}
                onError={props.onImageError}
              />
            ) : (
              <span>
                <Camera />
                No photo yet
              </span>
            )}
            <span className="po-expand">
              <Maximize size={17} />
            </span>
          </button>
          <div className="po-thumbs">
            {photos.map((a) => (
              <button
                key={a.asset_id}
                aria-label={`View ${label(a.roles)} photo`}
                aria-pressed={a.asset_id === selected}
                onClick={() => props.onPhoto(a.asset_id)}
              >
                <img
                  src={props.photoUrl(a.asset_id, true)}
                  alt={label(a.roles)}
                  onError={props.onImageError}
                />
              </button>
            ))}
            {data.canEdit ? (
              <button aria-label="Add photo" onClick={props.onCapture}>
                <Plus size={20} />
              </button>
            ) : null}
          </div>
          <div className="po-identity">
            <h1>{data.product.title}</h1>
            <p>
              {data.product.code}
              <button
                aria-label="Copy product code"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(data.product.code)
                    .then(() => setCopied(true))
                    .catch(() => setCopied(false))
                }
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </p>
          </div>
          <div className="po-summary">
            <button onClick={() => changeTab("Stock")}>
              <strong>
                {available ?? "—"} <small>{unit}</small>
              </strong>
              <span>
                {props.stockError ? "Stock unavailable" : "in this branch"}
              </span>
            </button>
            <button onClick={() => changeTab("Pricing")}>
              <strong>{money(rate)}</strong>
              <span>current rate</span>
            </button>
          </div>
        </>
      ) : (
        <div className="po-compact">
          {image ? (
            <img src={image} alt="" onError={props.onImageError} />
          ) : null}
          <div>
            <h1>{data.product.title}</h1>
            <p>{data.product.code}</p>
          </div>
        </div>
      )}
      <nav className="po-tabs" aria-label="Product sections">
        {tabs.map((t) => (
          <button
            key={t}
            aria-current={t === tab ? "page" : undefined}
            onClick={() => changeTab(t)}
          >
            {t}
          </button>
        ))}
      </nav>
      <div className="po-panel">
        {tab === "Attributes" ? (
          <>
            <div className="po-legend">
              <span>
                {cards.length + 1} FOR A{" "}
                {label(
                  component?.category || data.product.category,
                ).toUpperCase()}
              </span>
              <span>
                <i /> Suggested <i className="reviewed" /> Reviewed
              </span>
            </div>
            <div className="po-grid">
              <button className="po-card" disabled>
                <span className="po-art">
                  <Shirt size={42} strokeWidth={1.4} />
                </span>
                <small>CATEGORY</small>
                <b>{label(component?.category || data.product.category)}</b>
                <em>{"Catalogue"}</em>
              </button>
              {cards.map((c) => {
                const o = c.accepted || c.suggestion,
                  value =
                    o?.availability === "value"
                      ? label(o.value)
                      : o
                        ? label(o.availability)
                        : "Add",
                  photo =
                    ["Pattern", "Hem border", "Border", "Pallu"].includes(
                      c.title,
                    ) &&
                    o &&
                    image;
                return (
                  <button
                    className="po-card"
                    key={`${c.title}:${c.key}`}
                    disabled={!data.canEdit || !component}
                    onClick={() =>
                      c.title === "Material"
                        ? props.onManual("materials.fabric_name")
                        : props.onEdit(c.target, c.key, c.title)
                    }
                  >
                    <span className={`po-art ${!o ? "po-empty" : ""}`}>
                      {!o ? (
                        <Plus size={21} />
                      ) : c.title === "Colour" ? (
                        <span
                          className="po-colour"
                          style={{
                            background: colours[String(o.value)] || "#b7b8bb",
                          }}
                        />
                      ) : photo ? (
                        <img
                          src={image!}
                          alt={`${c.title} source photo`}
                          onError={props.onImageError}
                        />
                      ) : (
                        <AttributeIcon title={c.title} />
                      )}
                    </span>
                    <small>{c.title.toUpperCase()}</small>
                    <b>{value}</b>
                    {o ? (
                      <em className={c.accepted ? "reviewed" : ""}>
                        {c.accepted ? "Reviewed" : "Suggested"}
                      </em>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {p && data.canEdit ? (
              <CategorySuggestion profile={p} onChanged={props.onRefresh} />
            ) : null}
            {pending.length ? (
              <div className="po-review">
                <span>
                  {pending.length} found from the photo
                  <small>Nothing is saved until you review</small>
                </span>
                <button
                  onClick={() =>
                    props.onReviewAll(
                      pending.map((c) => ({
                        target: c.target,
                        attribute: c.key,
                        title: c.title,
                      })),
                    )
                  }
                >
                  Review all
                </button>
              </div>
            ) : null}
          </>
        ) : null}
        {tab === "Stock" ? (
          <>
            <div className="po-big">
              <strong>{available ?? "—"}</strong>
              <p>
                {props.stockError
                  ? "Stock unavailable"
                  : `${unit} ready to sell in this branch`}
              </p>
            </div>
            <h2>BY STATUS</h2>
            {row("Available", available)}
            {row("Reserved", here?.reserved)}
            {row(
              "With karigars",
              stock
                ? stock.custody.reduce((n, c) => n + c.quantity, 0)
                : undefined,
            )}
            {row("Held or damaged", here?.held)}
            <h2>WHERE</h2>
            <button className="po-row" onClick={props.onStock}>
              <span>
                This branch<small>{here?.name || "Current branch"}</small>
              </span>
              <b>{here?.onHand ?? "—"}</b>
              <ChevronRight size={17} />
            </button>
            <button className="po-row" onClick={props.onStock}>
              Other locations in this branch
              <ChevronRight size={17} />
            </button>
          </>
        ) : null}
        {tab === "Pricing" ? (
          <>
            <div className="po-big">
              <strong>{money(rate)}</strong>
              <p>current rate · Item Master</p>
              {editLink ? <Link href={editLink}>Edit</Link> : null}
            </div>
            {row(
              "Last purchase rate",
              money(item?.last_purchase_rate ?? lastPurchase?.line.rate),
            )}
            {row("MRP", money(item?.retail_rate))}
            {row("Average cost", "Not available")}
            <p className="po-muted">Shown once costs are fully allocated</p>
            <h2>RATE HISTORY</h2>
            <div className="po-timeline">
              <b>{money(rate)}</b>
              <p>Current</p>
            </div>
            <p className="po-muted">
              Historical rate changes are not available in this view.
            </p>
          </>
        ) : null}
        {tab === "History" ? (
          <>
            <div className="po-filters">
              {["All", "Stock", "Production", "Sales", "Photos"].map((f) => (
                <button
                  key={f}
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                >
                  {f}
                </button>
              ))}
            </div>
            {["All", "Photos"].includes(filter) ? (
              <>
                {photos.map((a) => (
                  <div className="po-timeline" key={a.asset_id}>
                    <Camera size={18} />
                    <b>{label(a.roles)} photo saved</b>
                    <p>Product photo</p>
                  </div>
                ))}
                {data.analysis ? (
                  <div className="po-timeline">
                    <b>Photo analysis</b>
                    <p>{label(data.analysis.status)}</p>
                  </div>
                ) : null}
              </>
            ) : null}
            {filter === "All" && p
              ? passportHistory(p).map(({ event, observation }) => (
                  <div className="po-timeline" key={event.decision_id}>
                    <small>{new Date(event.at).toLocaleDateString()}</small>
                    <b>
                      {label(event.action)} · {label(event.attribute_key)}
                    </b>
                    <p>{label(observation?.value)}</p>
                  </div>
                ))
              : null}
            {history.map((e) => (
              <div className="po-timeline" key={e.id}>
                <small>{e.at ? new Date(e.at).toLocaleDateString() : ""}</small>
                <b>{e.title}</b>
                <p>{e.detail}</p>
              </div>
            ))}
            {!["All", "Photos"].includes(filter) && !history.length ? (
              <p className="po-muted">
                No {filter.toLowerCase()} records loaded for this product.
              </p>
            ) : null}
            <button className="po-row" onClick={props.onHistory}>
              Full review history
              <ChevronRight size={17} />
            </button>
          </>
        ) : null}
        {tab === "Details" ? (
          <>
            <h2>IDENTITY</h2>
            {row("Code", data.product.code)}
            {row("Barcode", item?.barcode || product?.barcode)}
            {row("Unit", unit)}
            <h2>TAX</h2>
            {row("HSN / SAC", item?.hsn_sac ?? lastPurchase?.line.hsn_code)}
            {row(
              "GST",
              lastPurchase?.line.gst_rate != null
                ? `${lastPurchase.line.gst_rate}% · last purchase`
                : "Not set",
            )}
            <h2>SUPPLIER</h2>
            {row("Supplier", item?.supplier_name)}
            {row("Their design ref", item?.supplier_item_code)}
            <button
              className="po-row"
              onClick={() => {
                setFilter("Stock");
                changeTab("History");
              }}
            >
              Source & first purchase
              <ChevronRight size={17} />
            </button>
            <h2>MANAGE</h2>
            <button
              className="po-row"
              onClick={props.onViewer}
              disabled={!photos.length}
            >
              Photos<span>{photos.length}</span>
            </button>
            {editLink ? (
              <Link className="po-row" href={editLink}>
                Edit catalogue details
                <ChevronRight size={17} />
              </Link>
            ) : null}
            <Link className="po-row" href={`/print/barcode/${data.product.id}`}>
              Print barcode
              <ChevronRight size={17} />
            </Link>
            <button
              className="po-row"
              onClick={props.onManage}
              disabled={!data.canEdit}
            >
              Archive
              <ChevronRight size={17} />
            </button>
          </>
        ) : null}
      </div>
      {tab === "Attributes" ? (
        <footer className="po-footer">
          <Link href="/more/products">Item Master</Link>
          <Link href={`/intelligence?product=${data.product.id}`}>Ask Threadflo</Link>
        </footer>
      ) : null}
      {tab === "Stock" ? (
        <footer className="po-footer po-stock-actions">
          {data.canEdit ? (
            <>
              <Link href="/production/godown-transfer">Move stock</Link>
              <Link href="/production/job-issue">Start job</Link>
            </>
          ) : null}
          <button
            onClick={() => {
              setFilter("Stock");
              changeTab("History");
            }}
          >
            Ledger
          </button>
        </footer>
      ) : null}
    </div>
  );
}

function AttributeIcon({ title }: { title: string }) {
  if (title === "Neckline")
    return (
      <svg
        width="48"
        height="48"
        viewBox="0 0 48 48"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M10 17l9-3V9q5-3 10 0v5l9 3M19 14q5-2 10 0M24 16v23M21 21l6 3-6 3 6 3-6 3" />
      </svg>
    );
  if (title === "Sleeve")
    return (
      <svg
        width="48"
        height="48"
        viewBox="0 0 48 48"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 8l-8 4-3 29h7l4-22v23h13V19l4 22h7l-4-29-8-4q-6 4-12 0Z" />
      </svg>
    );
  return <Shirt size={42} strokeWidth={1.4} />;
}
