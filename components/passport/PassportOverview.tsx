"use client";
import {ColourChoices} from "@/components/threadflo/retail/ColourChoices";
import {StockColours} from "@/components/threadflo/retail/StockColours";
import { useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  MoreHorizontal,
  Plus,
  Maximize,
  Camera,
  Check,
  Shirt,
  Palette,
  Grid2X2,
  Tag,
  Layers,
  Image as ImageIcon,
  PenLine,
  Package,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Share2 } from "lucide-react";
import { ItemTaxProfile } from "@/components/master/ItemTaxProfile";
import { ProductShareSheet } from "@/components/share/ProductShareSheet";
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
import {
  CatalogueCodes,
  CataloguePricing,
  CatalogueVariants,
  catalogueMoney,
  useCatalogueContext,
} from "./CataloguePanels";
import "./passport-overview.css";
import "./item-master.css";
import {MoreItemOverview} from './MoreItemOverview';

export type PassportOverviewProps = {
  more?: boolean;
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
  onReplacePhoto?: () => void;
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
  onDetails: () => void;
};
const tabs = ["Overview", "Stock", "Pricing", "History"] as const;
type Section =
  (typeof tabs)[number] | "Photos & Documents" | "Codes & labels" | "Variants";
export function PassportOverview(props: PassportOverviewProps) {
  return props.more ? <MoreItemOverview {...props}/> : <StandardPassportOverview {...props}/>;
}
function StandardPassportOverview(props: PassportOverviewProps) {
  const { data, stock, image, photos, selected } = props,
    p = data.profile,
    auth = useAuth();
  const [sharing, setSharing] = useState(false);
  const [tab, setTab] = useState<Section>("Overview"),
    [menu, setMenu] = useState(false),
    [copied, setCopied] = useState(false);
  const catalogue = useCatalogueContext(data.product.id),
    context = catalogue.data;
  const component = p?.components.find((c) => c.role === "primary"),
    regions = component?.region_slots || [],
    body =
      regions.find((r) => ["body", "front"].includes(r.kind)) || regions[0];
  const fields = data.knowledge
    ? knowledgeDetails(data.knowledge)
    : p
      ? passportDetails(p)
      : null;
  const target: Target = {
    component_id: component?.component_id || "",
    region_id: body?.region_id || null,
  };
  const garment = ["kurta", "blouse", "dress", "jacket"].includes(
    component?.category || "",
  );
  const cards = [
    { title: "Colour", key: "colour.primary", target, icon: Palette },
    { title: "Pattern", key: "pattern.family", target, icon: Grid2X2 },
    {
      title: "Fabric",
      key: "materials.fabric_name",
      target: { ...target, region_id: null },
      icon: Layers,
    },
    garment
      ? {
          title: "Sleeve",
          key: "sleeve.length",
          target: { ...target, region_id: null },
          icon: Shirt,
        }
      : {
          title: "Work appearance",
          key: "work.appearance",
          target,
          icon: PenLine,
        },
  ].map((c) => ({
    ...c,
    accepted: fields?.selected.get(detailKey(c.target, c.key)),
    suggestion: fields?.suggestions.get(detailKey(c.target, c.key)),
    disagreement: fields?.disagreements.has(detailKey(c.target, c.key)),
  }));
  const pending = cards.filter((c) => !c.accepted && (c.suggestion || c.disagreement)),
    available = stock?.locations.reduce((n, l) => n + l.available, 0),
    unit = context?.unit;
  const change = (section: Section) => {
    setTab(section);
    setMenu(false);
  };
  const photoButtons = (rail = false) => (
    <div className={rail ? "im-photo-rail" : "im-photo-strip"}>
      {photos.map((a) => (
        <button
          key={a.asset_id}
          aria-label={`View ${label(a.roles)} photo`}
          aria-pressed={a.asset_id === selected}
          onClick={() => {
            props.onPhoto(a.asset_id);
            if (!rail) props.onViewer();
          }}
        >
          <img
            src={props.photoUrl(a.asset_id, true)}
            alt={label(a.roles)}
            loading="lazy"
            onError={props.onImageError}
          />
        </button>
      ))}
      {data.canEdit ? (
        <button
          aria-label="Add photo"
          className="im-add-photo"
          onClick={props.onCapture}
        >
          <Plus size={20} />
          <small>Add photo</small>
        </button>
      ) : null}
    </div>
  );
  return (
    <div className="po im-product">
      {sharing && <ProductShareSheet ids={[data.product.id]} onClose={() => setSharing(false)}
        supplement={item => productShareAdapter({ data: { ...data, product: { ...data.product, code: item.code || "" } }, photos: [], stock, price: item.retail, photoUrl: (id, view) => props.photoUrl(id, view === "thumbnail") })} />}
      <header className="im-toolbar">
        <button
          aria-label="Back to previous view"
          onClick={tab === "Overview" ? props.onBack : () => change("Overview")}
        >
          <ChevronLeft size={20} />
        </button>
        <span>
          {tabs.includes(tab as (typeof tabs)[number]) ? "Item Master" : tab}
        </span>
        {canShareAny((auth.user?.role ?? null) as never, "product") ? (
          <button type="button" className="sh-button sh-icon" aria-label="Share product" onClick={() => setSharing(true)}><Share2 size={18} /></button>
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
            <button onClick={props.onManage} disabled={!data.canEdit}>
              Manage catalogue entry
            </button>
            <button onClick={props.onHistory}>Full review history</button>
            {data.canInspect ? (
              <Link href={`/more/product-analysis?product=${data.product.id}`}>
                Inspect analysis
              </Link>
            ) : null}
          </div>
        ) : null}
      </header>
      {tab === "Overview" ? (
        <div className="im-product-top">
          <div className="im-photo-layout">
            <button
              className="im-hero"
              aria-label={image ? "View original photo" : "Add first photo"}
              onClick={image ? props.onViewer : props.onCapture}
              disabled={!image && !data.canEdit}
            >
              {image ? (
                <img
                  src={image}
                  alt={data.product.title}
                  onError={props.onImageError}
                />
              ) : (
                <span>
                  <Camera size={30} />
                  No photos yet{data.canEdit ? <small>Add photo</small> : null}
                </span>
              )}
              {image ? (
                <span className="im-expand">
                  <Maximize size={16} />
                </span>
              ) : null}
            </button>
            {photoButtons(true)}
          </div>
          <div className="im-product-info">
            <h1>{data.product.title}</h1>
            <div className="im-code">
              {data.product.code || "Code pending"}
              {data.product.code ? (
                <button
                  aria-label="Copy product code"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(data.product.code)
                      .then(() => setCopied(true))
                      .catch(() => setCopied(false))
                  }
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                </button>
              ) : null}
            </div>
            <div className="im-summary">
              <button onClick={() => change("Stock")}>
                <Package size={16} />
                <strong>
                  {props.stockError ? "—" : (available ?? "…")}
                  {unit ? <small> {unit}</small> : null}
                </strong>
                <span>
                  {props.stockError
                    ? "Stock unavailable"
                    : context?.branch || "Branch stock"}
                </span>
              </button>
              <button onClick={() => change("Pricing")}>
                <Tag size={16} />
                <strong>
                  {context ? catalogueMoney(context.price.amount) : "—"}
                </strong>
                <span>selling rate</span>
              </button>
              <button onClick={props.onManage} disabled={!data.canEdit}>
                <span className="im-tag">
                  {context ? label(context.status) : "Status unavailable"}
                </span>
                <span>in catalogue</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="im-compact">
          <h1>{data.product.title}</h1>
          <p className="im-muted">{data.product.code || "Code pending"}</p>
        </div>
      )}
      {tabs.includes(tab as (typeof tabs)[number]) ? (
        <nav className="im-tabs" aria-label="Product sections">
          {tabs.map((t) => (
            <button
              key={t}
              aria-current={t === tab ? "page" : undefined}
              onClick={() => change(t)}
            >
              {t}
            </button>
          ))}
        </nav>
      ) : null}
      <div className="im-body">
        {tab === "Overview" ? (
          <>
            <ItemTaxProfile key={data.product.id} productId={data.product.id} />
            <div className="im-design-colours"><span>Colour</span><ColourChoices product={data.product.id} entity={data.product.entity} canEdit={data.canEdit}/></div>
            <section className="im-panel">
              <header>
                <h2>Attributes</h2>
                <small>5 attributes</small>
              </header>
              <button className="im-attribute" onClick={props.onDetails}>
                <Shirt size={18} />
                <span>Category</span>
                <b>{label(component?.category || data.product.category)}</b>
                <em>Catalogue</em>
                <ChevronRight size={14} />
              </button>
              {cards.filter(c=>c.title!=='Colour').map((c) => {
                const o = c.accepted || c.suggestion,
                  value =
                    o?.availability === "value"
                      ? label(o.value)
                      : o
                        ? label(o.availability)
                        : "Not set";
                return (
                  <button
                    className="im-attribute"
                    key={c.key}
                    disabled={!data.canEdit}
                    onClick={() =>
                      !component || c.title === "Fabric"
                        ? props.onManual(c.key)
                        : props.onEdit(c.target, c.key, c.title)
                    }
                  >
                    <c.icon size={18} />
                    <span>{c.title}</span>
                    <b>{value}</b>
                    <em
                      className={
                        c.accepted
                          ? "reviewed"
                          : c.suggestion || c.disagreement
                            ? "suggested"
                            : ""
                      }
                    >
                      {c.accepted
                        ? "Reviewed"
                        : c.suggestion
                          ? "Suggested"
                          : c.disagreement ? "Review" : "Add"}
                    </em>
                    <ChevronRight size={14} />
                  </button>
                );
              })}
            </section>
            {p && data.canEdit ? (
              <CategorySuggestion profile={p} onChanged={props.onRefresh} />
            ) : null}
            {pending.length ? (
              <button
                className="im-notice im-review-all"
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
                {pending.length} suggestions to review{" "}
                <ChevronRight size={16} />
              </button>
            ) : null}
            <section className="im-panel">
              <header>
                <button onClick={() => change("Photos & Documents")}>
                  <h2>Photos & Documents</h2>
                  <ChevronRight size={16} />
                </button>
              </header>
              {photoButtons()}
            </section>
            <section className="im-panel">
              {[
                {
                  name: "Codes & labels",
                  detail: "Stable identity · Print or reprint",
                  icon: Tag,
                  click: () => change("Codes & labels"),
                },
                {
                  name: "Variants",
                  detail: "Exact identities and colourways",
                  icon: Grid2X2,
                  click: () => change("Variants"),
                },
                {
                  name: "More details",
                  detail: "Region-specific attributes and evidence",
                  icon: PenLine,
                  click: props.onDetails,
                },
              ].map((r) => (
                <button className="im-link-row" key={r.name} onClick={r.click}>
                  <r.icon size={18} />
                  <span>
                    <b>{r.name}</b>
                    <small>{r.detail}</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </section>
          </>
        ) : null}
        {tab === "Stock" ? (
          <>
            <StockColours product={data.product.id} entity={data.product.entity}/>
            <section className="im-panel">
              <header>
                <h2>Stock and worker custody</h2>
              </header>
              <div className="im-panel-body">
                {props.stockError ? (
                  <p role="alert">{props.stockError}</p>
                ) : !stock ? (
                  <p role="status">Loading stock…</p>
                ) : (
                  <>
                    <p className="im-muted">
                      As of {new Date(stock.at).toLocaleString()} ·{" "}
                      {context?.branch || "Authorised branch"}
                    </p>
                    {stock.locations.map((l) => (
                      <div key={l.id} className="im-location">
                        <b>{l.name}</b>
                        <small>
                          {l.onHand} on hand{unit ? ` · ${unit}` : ""}
                        </small>
                        <div className="im-balances">
                          <div>
                            <strong>{l.available}</strong>Available
                          </div>
                          <div>
                            <strong>{l.reserved}</strong>Reserved
                          </div>
                          <div>
                            <strong>{l.held}</strong>Held
                          </div>
                        </div>
                        {l.overlap > 0 ? (
                          <p className="im-muted">
                            {l.overlap} both reserved and held, counted once in
                            availability.
                          </p>
                        ) : null}
                      </div>
                    ))}
                    {stock.custody.map((c, i) => (
                      <div className="im-data-row" key={`${c.location}:${i}`}>
                        <span>
                          {c.location}
                          <small>Current worker custody</small>
                        </span>
                        {c.jobId ? (
                          <Link
                            href={`/production?job=${encodeURIComponent(c.jobId)}`}
                          >
                            {c.quantity} {c.unit} · Open job
                          </Link>
                        ) : (
                          <b>
                            {c.quantity} {c.unit}
                          </b>
                        )}
                      </div>
                    ))}
                    {!stock.custody.length ? (
                      <p className="im-muted">
                        No current worker custody recorded.
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            </section>
            <p className="im-notice">
              Read-only stock projection. Reservations and holds can overlap;
              worker-held goods are not available store stock.
            </p>
            <button className="im-link-row" onClick={props.onStock}>
              How is availability calculated?
              <ChevronRight size={16} />
            </button>
            <a className="im-link-row" href={`/more/products/${data.product.id}/journey`}>Stock journey <ChevronRight size={16} /></a>
          </>
        ) : null}
        {["Pricing", "Codes & labels", "Variants"].includes(tab) && !context ? (
          <p role={catalogue.error ? "alert" : "status"}>
            {catalogue.error || "Loading catalogue…"}
            {catalogue.error ? (
              <button onClick={catalogue.reload}>Retry</button>
            ) : null}
          </p>
        ) : null}
        {tab === "Pricing" && context ? (
          <CataloguePricing data={context} onSaved={catalogue.reload} />
        ) : null}
        {tab === "Codes & labels" && context ? (
          <CatalogueCodes data={context} title={data.product.title} entity={data.product.entity} />
        ) : null}
        {tab === "Variants" && context ? (
          <CatalogueVariants data={context} canCreate={data.canEdit} />
        ) : null}
        {tab === "Photos & Documents" ? (
          <>
            <p className="im-muted">
              Originals are preserved. Requested roles are hints, not proof of
              visible content. Private supplier documents stay in their source
              module.
            </p>
            <div className="im-gallery">
              {photos.map((a) => (
                <button
                  key={a.asset_id}
                  onClick={() => {
                    props.onPhoto(a.asset_id);
                    props.onViewer();
                  }}
                >
                  <img
                    src={props.photoUrl(a.asset_id, true)}
                    alt={label(a.roles)}
                    loading="lazy"
                    onError={props.onImageError}
                  />
                  <b>{label(a.roles)}</b>
                  <small>View source</small>
                </button>
              ))}
              {data.canEdit ? (
                <button onClick={props.onCapture}>
                  <ImageIcon />
                  <b>Add photograph</b>
                </button>
              ) : null}
            </div>
          </>
        ) : null}
        {tab === "History" ? (
          <>
            <section className="im-panel">
              <header>
                <h2>Product and review history</h2>
              </header>
              <div className="im-panel-body">
                {context?.history.map((e) => (
                  <div className="im-timeline" key={e.id}>
                    <b>
                      {e.action === "price"
                        ? `Selling price: ${catalogueMoney(e.after as number)}`
                        : "Catalogue identity created"}
                    </b>
                    <small>
                      {new Date(e.at).toLocaleString()} · {e.actor}
                    </small>
                  </div>
                ))}
                {p
                  ? passportHistory(p)
                      .slice(0, 20)
                      .map(({ event, observation }) => (
                        <div className="im-timeline" key={event.decision_id}>
                          <b>
                            {label(event.action)} · {label(event.attribute_key)}
                          </b>
                          <p>{label(observation?.value)}</p>
                          <small>{new Date(event.at).toLocaleString()}</small>
                        </div>
                      ))
                  : null}
                <button className="im-link-row" onClick={props.onHistory}>
                  Full review history and evidence
                  <ChevronRight size={16} />
                </button>
                <p className="im-muted">
                  Showing available catalogue events, not the stock or
                  accounting ledger.
                </p>
              </div>
            </section>
            <p className="im-notice">
              Current catalogue corrections never rewrite historical invoices,
              stock events or completed jobs.
            </p>
          </>
        ) : null}
      </div>
      <footer className="im-footer">
        <Link href="/more/products">Item Master</Link>
        <Link
          href={`/intelligence?${new URLSearchParams({product:data.product.id,...(data.profile && data.profiles.some(row => row.id === data.profile?.profile_id) ? {profile:data.profile.profile_id} : {})})}`}
        >
          Ask Threadflo
        </Link>
      </footer>
    </div>
  );
}
