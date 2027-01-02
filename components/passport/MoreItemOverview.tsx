"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { useSearchParams } from "next/navigation";
import { ItemExtractionPreview } from "./ItemExtractionPreview";
import { VariantMovementPreview } from "./VariantMovementPreview";
import { MoreItemEditor } from "./MoreItemEditor";
import { MoreItemStock } from "./MoreItemStock";
import type { PassportOverviewProps } from "./PassportOverview";
import { knowledgeDetails } from "@/lib/passport/resolved";
import { passportDetails, label } from "@/lib/passport/shared";
import vocabulary from '@/lib/smart-capture/contracts/clothing-vocabulary.v1.json';
import { MoreSurface } from "@/components/threadflo/MoreSurface";
import { Button } from "@/components/threadflo/ui";
import { ItemReturns } from "@/components/threadflo/checks/ItemReturns";
import { SlotLines } from "@/components/threadflo/agents/slots";
import { ItemAsked } from "@/components/threadflo/online-agent/ItemAsked";
import { PermanentLabels } from "@/components/threadflo/PermanentLabels";
import { useCatalogueProfiles } from "@/lib/smart-capture/use-catalogue-profiles";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import { safeMoreReturn } from "@/lib/threadflo/more-stock";
import { ItemTaxProfile } from "@/components/master/ItemTaxProfile";
import {
  MoreCataloguePricing,
  catalogueMoney,
  useCatalogueContext,
} from "./CataloguePanels";
const attributes: Record<string, string> = {
  ...Object.fromEntries(vocabulary.attributes.filter(a=>a.key.startsWith('cap.')).map(a=>[a.key,a.label])),
  "colour.primary": "Colour",
  "colour.shade_label": "Colour shade",
  "motif.family": "Motif",
  "border.visual_width": "Border width",
  "dimensions.border_width": "Border measurement",
  "pattern.family": "Pattern",
  "materials.fabric_name": "Fabric",
  "work.appearance": "Work",
  "sleeve.length": "Sleeve",
};
const apparelSizes = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL", "5XL"];
function sizeRank(size?: string | null) {
  const normalized = (size || "").toUpperCase().replace(/^2XL$/, "XXL").replace(/^XXXL$/, "3XL");
  const position = apparelSizes.indexOf(normalized);
  return position < 0 ? apparelSizes.length : position;
}
function availableLabel(quantity: number, unit = "pcs") {
  return quantity + " " + (quantity === 1 && quantityUnit(unit) === "pcs" ? "pc" : unit);
}
type Section =
  | "item"
  | "pricing"
  | "stock"
  | "labels"
  | "activity"
  | "price-history";
/** Approved More presentation over the same passport, catalogue, tax and media services. */
export function MoreItemOverview(props: PassportOverviewProps) {
  const params = useSearchParams();
  const {user} = useAuth();
  const fromDesign = params.get("view") === "identity";
  // Opened at its stock from a screen that is not an item, such as Stock differences: Back returns there.
  const cameFrom = params.get("section") === "stock" ? safeMoreReturn(params.get("return"), "") : "";
  const openedAtStock = Boolean(cameFrom) && !cameFrom.startsWith("/more/products");
  const [addedVariantId, setAddedVariantId] = useState("");
  const [previewAsset, setPreviewAsset] = useState("");
  const [priceSavedFor, setPriceSavedFor] = useState("");
  const asset = props.selected || props.photos[0]?.asset_id;
  const { data, stock } = props,
    catalogue = useCatalogueContext(data.product.id),
    context = catalogue.data,
    [section, setSection] = useState<Section>(
      params.get("section") === "stock" ? "stock" : "item",
    ),
    [options, setOptions] = useState(false),
    [editing, setEditing] = useState(false);
  const designId = !props.image && (section === "stock" || fromDesign) ? context?.parentId : null;
  const designPhoto = useCatalogueProfiles(data.product.entity, designId ? [designId] : [])
    .find(profile => profile.productId === designId)?.photoUrl;
  const details = data.knowledge
    ? knowledgeDetails(data.knowledge)
    : data.profile
      ? passportDetails(data.profile)
      : null;
  const known = Array.from(details?.selected.values() || []).filter(
    (observation) =>
      observation.availability === "value" &&
      attributes[observation.attribute_key],
  );
  const variants =
      context?.variants.filter(
        (row) => row.id !== data.product.id && row.id !== context.parentId,
      ).sort((a, b) => (a.colour || "").localeCompare(b.colour || "") ||
        sizeRank(a.size) - sizeRank(b.size) ||
        (a.size || "").localeCompare(b.size || "", undefined, {numeric:true})) || [],
    hasExtraction = Boolean(data.canInspect && asset && asset === previewAsset),
    onlyVariant = variants.length === 1 && !hasExtraction ? variants[0] : undefined,
    variant = Boolean(context?.parentId),
    available = stock?.locations.reduce(
      (total, row) => total + row.available,
      0,
    );
  const added = variants.find(row => row.id === addedVariantId);
  useEffect(() => {
    if (!user || !context || context.id !== data.product.id || context.parentId) return;
    const key = `threadflo:variant-added:${user.businessId}:${user.id}:${data.product.entity}:${data.product.id}`;
    try {
      const saved = sessionStorage.getItem(key);
      if (saved && context.variants.some(row => row.id === saved)) {
        setAddedVariantId(saved);
        sessionStorage.removeItem(key);
      }
    } catch {
      // Storage is optional for this acknowledgement. The saved variant is still in the directory.
    }
  }, [context, data.product.id, data.product.entity, user]);
  const title =
    section === "price-history"
      ? "Price history"
      : section === "pricing"
        ? "Pricing & tax"
        : section === "stock"
          ? "Stock & movements"
          : section === "labels"
            ? "Barcodes & labels"
            : section === "activity"
              ? "Activity"
              : variant
                ? "Variant details"
                : "Item details";
  const menu = (text: string, detail: string, onClick: () => void) => (
    <button className="more-menu-row" onClick={onClick}>
      <span>
        <strong>{text}</strong>
        <small>{detail}</small>
      </span>
      <span aria-hidden="true">›</span>
    </button>
  );
  const selectedVariant = context?.variants.find(
      (row) => row.id === data.product.id,
    ),
    parent = context?.variants.find((row) => row.id === context.parentId),
    displayName = variant
      ? [selectedVariant?.colour, selectedVariant?.size]
          .filter(Boolean)
          .join(" / ") || data.product.title
      : data.product.title;
  const colour = selectedVariant?.colour?.trim();
  const swatch = colour && (/^#[a-f0-9]{6}$/i.test(colour) || (/^[a-z]+$/i.test(colour) &&
    !/^(currentcolor|inherit|initial|unset|revert|transparent)$/i.test(colour) && typeof CSS !== "undefined" && CSS.supports("color",colour))) ? colour : undefined;
  const identity = (compact = false) => (
    <div
      className={`more-product-identity ${variant ? "is-variant" : ""} ${compact ? "is-compact" : ""}`}
    >
      <div className="more-identity-media">
      {props.image ? (
        <button
          className={
            variant || compact ? "more-variant-photo" : "more-item-photo"
          }
          aria-label="View original photo"
          onClick={props.onViewer}
        >
          <img
            src={props.image}
            alt={data.product.title}
            onError={props.onImageError}
          />
        </button>
      ) : designPhoto && designId ? (
        <Link className="more-variant-photo" href={`/more/products/${designId}`} aria-label="View original design">
          <img src={designPhoto} alt={parent?.title || "Design photo"} />
        </Link>
      ) : (
        <button
          className={
            variant || compact
              ? "more-variant-photo more-photo-empty"
              : "more-item-photo more-photo-empty"
          }
          disabled={!data.canEdit}
          onClick={props.onCapture}
          aria-label="Add photo"
        >
          {data.canEdit ? "+ Add photo" : data.product.title.slice(0, 1)}
        </button>
      )}
      {fromDesign && variant && !compact && swatch && <span className="more-family-swatch" role="img" aria-label={"Variant colour: " + colour} style={{backgroundColor: swatch}}/>}
      {!compact && !variant && data.canInspect && data.profile && asset && !asset.startsWith("legacy:") &&
        <ItemExtractionPreview key={asset} product={data.product.id} profile={data.profile.profile_id} asset={asset} onPreview={setPreviewAsset} colour={selectedVariant?.colour} />}
      </div>
      <div className="more-item-title">
        <span>
          <h2>{displayName}</h2>
          <small>
            {variant && parent ? <>{parent.title} · </> : null}
            {data.product.code || "Code not set"}
            {(section === "stock" || section === "pricing") && !variant && variants.length ? ` · ${variants.length} ${variants.length === 1 ? "variant" : "variants"}` : null}
          </small>
          {variant && !compact && data.canEdit ? (
            <button className="more-text-action" disabled={!context} onClick={() => setEditing(true)}>
              Edit
            </button>
          ) : null}
        </span>
        {!variant && !compact && data.canEdit ? (
          <button className="more-text-action" disabled={!context} onClick={() => setEditing(true)}>
            Edit
          </button>
        ) : null}
      </div>
    </div>
  );
  // Accepted photo details come first; what staff saved with the purchase fills in the rest.
  const saved = (data.product.savedDetails ?? []).filter((detail) => !known.some((observation) => attributes[observation.attribute_key] === detail.label));
  const knownAttributes = known.length || saved.length ? (
    <dl className="more-known-attributes">
      {known.map((observation) => (
        <div key={observation.observation_id}>
          <dt>{attributes[observation.attribute_key]}</dt>
          <dd>{label(observation.value)}</dd>
        </div>
      ))}
      {saved.map((detail) => <div key={detail.label}><dt>{detail.label}</dt><dd>{detail.value}</dd></div>)}
    </dl>
  ) : null;
  if (editing && context) return (
    <MoreItemEditor key={data.product.id} context={context} passport={props}
      onClose={() => { setEditing(false); catalogue.reload(); props.onRefresh(); }} onSaved={() => {
        setEditing(false);
        catalogue.reload();
        props.onRefresh();
        window.dispatchEvent(new Event("catalogue-changed"));
      }} />
  );
  return (
    <MoreSurface
      title={title}
      onBack={
        section === "item" || (section === "stock" && openedAtStock)
          ? props.onBack
          : () => setSection(section === "price-history" ? "pricing" : "item")
      }
      node={
        section === "labels"
          ? "2592:5546"
          : section === "pricing"
            ? "2598:5617"
            : variant && section === "item" ? (fromDesign ? "2965:34252" : "2965:35438") : variant
              ? "2588:5538"
              : "2582:5514"
      }
    >
      {section === "item" ? (
        <>
          {variant && context && !fromDesign ? <div className="more-purchased-identity">
            {props.image ? <button onClick={props.onViewer} aria-label="View original photo"><img src={props.image} alt={data.product.title} onError={props.onImageError}/></button> :
              <span aria-hidden="true">{(parent?.title || data.product.title).trim().split(/\s+/).slice(0,2).map(word=>word[0]).join("").toUpperCase()}</span>}
            <div><h2>{parent && displayName !== data.product.title ? parent.title + " · " + displayName : data.product.title}</h2><small>{data.product.code || context.code}</small></div>
          </div> : identity()}
          {!variant ? (
            <>
              <div className="more-section-heading">
                <h3>Variants</h3>
                {added ? <small role="status">{added.size || added.colour || added.title} variant added</small> : data.canEdit ? (
                  <Link href={`/more/products/new?parent=${data.product.id}`}>
                    + Add variant
                  </Link>
                ) : null}
              </div>
              <div className="more-variant-list">
                {variants.map((row) => (
                  <Link
                    className="more-variant-row"
                    key={row.id}
                    href={`/more/products/${row.id}?view=identity`}
                  >
                    <span>
                      <strong>
                        {[row.colour, row.size].filter(Boolean).join(" / ") ||
                          row.title}
                      </strong>
                      <small>{row.code || "Code not set"}</small>
                    </span>
                    <span>
                      {row.available !== undefined
                        ? availableLabel(row.available, row.unit)
                        : null}
                    </span>
                    <span aria-hidden="true">›</span>
                  </Link>
                ))}
              </div>
              {context && !variants.length ? (
                <p className="more-caption">No variants linked to this item.</p>
              ) : null}
              {onlyVariant ? <>
                <h3 className="more-caption more-section-label">Details</h3>
                <button className="more-fact more-fact-action" onClick={() => setSection("pricing")}>
                  <span>Selling price</span><strong>{catalogueMoney(onlyVariant.defaultPrice)}</strong>
                </button>
                <Link className="more-fact more-fact-action" href={`/more/products/${onlyVariant.id}?section=stock`}>
                  <span>Available stock</span><strong>{onlyVariant.available === undefined ? "Unavailable" : availableLabel(onlyVariant.available, onlyVariant.unit)}</strong>
                </Link>
                <ItemTaxProfile key={onlyVariant.id} productId={onlyVariant.id} more fact />
                <ItemReturns entity={data.product.entity} product={data.product.id} name={data.product.title} code={data.product.code || ""} />
                <SlotLines slot="item" look="menu" params={{ entity: data.product.entity, product: data.product.id }} />
                <ItemAsked product={data.product.id} />
                {menu("Activity", "View recorded movements", () => setSection("activity"))}
                {knownAttributes}
              </> : <>
              {knownAttributes ? <details className="more-design-attributes">
                <summary>About this design</summary>{knownAttributes}
              </details> : <h3 className="more-caption more-section-label">About this design</h3>}
              {menu(
                "Pricing & tax",
                "Rates and tax classification",
                () => setSection("pricing"),
              )}
              <ItemReturns entity={data.product.entity} product={data.product.id} name={data.product.title} code={data.product.code || ""} />
                <SlotLines slot="item" look="menu" params={{ entity: data.product.entity, product: data.product.id }} />
              <ItemAsked product={data.product.id} />
              {menu(
                "Stock & movements",
                props.stockError
                  ? "Stock unavailable"
                  : available === undefined
                    ? "Checking availability…"
                    : "Availability across godowns",
                () => setSection("stock"),
              )}
              {!variants.length
                ? menu(
                    "Barcodes & labels",
                    "Issued barcodes and label printing",
                    () => setSection("labels"),
                  )
                : null}
              {menu("Activity", "Purchases, work issues and sales", () =>
                setSection("activity"),
              )}
              </>}
            </>
          ) : (
            <>
              {fromDesign && <>
                <h3 className="more-caption more-section-label">Pricing &amp; identity</h3>
                <div className="more-fact"><span>Variant code</span><strong>{context?.code || data.product.code || "Code not set"}</strong></div>
              </>}
              <button className="more-fact more-fact-action" onClick={() => setSection("pricing")}>
                <span>Selling price</span><strong>{context ? catalogueMoney(context.price.amount) : "Not available"}
                  {context?.unit ? " / " + (quantityUnit(context.unit) === "pcs" ? "piece" : context.unit) : ""}</strong>
              </button>
              <ItemTaxProfile productId={data.product.id} more />
              {fromDesign && <h3 className="more-caption more-section-label">Inventory</h3>}
              <button className={fromDesign ? "more-menu-row more-family-availability" : "more-variant-availability"} onClick={()=>setSection("stock")}>
                {fromDesign ? <strong>{available === undefined ? "Availability unavailable" : `${availableLabel(available,context?.unit || "pcs")} available`}</strong> :
                  <><small>Available stock</small><strong>{available === undefined ? "Unavailable" : availableLabel(available,context?.unit || "pcs")}</strong></>}
                <small>{props.stockError || stock?.locations.filter(row=>fromDesign || row.available>0).map(row=>fromDesign ? row.name + " · " + row.available : row.name).join(" / ") || (stock ? "No available stock" : "Checking availability…")}</small>
              </button>
              {fromDesign ? <>
                {menu("Barcodes & labels","Unique piece IDs and label printing",()=>setSection("labels"))}
                <h3 className="more-caption more-section-label">Activity</h3>
                {menu("Recorded movements","Purchase, work issues and sales",()=>setSection("activity"))}
              </> : <VariantMovementPreview key={data.product.id} entity={data.product.entity} product={data.product.id}
                variant={[selectedVariant?.colour,selectedVariant?.size].filter(Boolean).join(" / ")}/>}
              {knownAttributes ? (
                <details className="more-item-extra">
                  <summary>Known attributes</summary>
                  {knownAttributes}
                </details>
              ) : null}
            </>
          )}
          {
            <>
              <button
                className="more-text-action"
                aria-expanded={options}
                onClick={() => setOptions((value) => !value)}
              >
                Item options
              </button>
              {options ? (
                <div className="more-actions">
                  {added && data.canEdit && <Link href={`/more/products/new?parent=${data.product.id}`}>Add variant</Link>}
                  {data.canEdit && <button onClick={props.onDetails}>{data.profile?.catalogue_kind==='cap'?'Edit product details':'Edit garment details'}</button>}
                  {variant && <>
                    {data.canEdit && <button onClick={() => setEditing(true)}>Edit variant</button>}
                    {data.canEdit && <button onClick={props.onCapture}>{props.image ? "Add photo" : "Add variant photo"}</button>}
                    {!fromDesign && menu("Barcodes & labels","Issued barcodes and label printing",()=>setSection("labels"))}
                    <Link href={`/more/stock-movements?product=${data.product.id}`}>Recorded movements</Link>
                  </>}
                  {onlyVariant && !variant && <>
                    {menu("Stock & movements", "Availability across godowns", () => setSection("stock"))}
                    {menu("Pricing & tax", "Rates and tax classification", () => setSection("pricing"))}
                  </>}
                  <Link href="/more/products?view=inventory">
                    Stock, pricing &amp; photo sharing
                  </Link>
                  {data.canEdit ? (
                    <>
                      <Button onClick={props.onCapture}>Add photo</Button>
                      <Button onClick={props.onManage}>
                        Manage catalogue entry
                      </Button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </>
          }
          {props.photos.length > 1 ? (
            <details className="more-item-extra">
              <summary>More photos</summary>
              <div className="more-item-photos">
                {props.photos.map((photo) => (
                  <button
                    key={photo.asset_id}
                    aria-label={`View ${label(photo.roles)} photo`}
                    onClick={() => props.onPhoto(photo.asset_id)}
                  >
                    <img
                      src={props.photoUrl(photo.asset_id, true)}
                      alt={label(photo.roles)}
                    />
                  </button>
                ))}
              </div>
            </details>
          ) : null}
        </>
      ) : null}
      {section === "pricing" && context ? (
        <>
          {identity(true)}
          <MoreCataloguePricing
            name={data.product.title}
            data={context}
            saved={priceSavedFor === context.id}
            onSaved={() => { setPriceSavedFor(context.id); catalogue.reload(); }}
            onHistory={() => setSection("price-history")}
          />
        </>
      ) : null}
      {section === "price-history" && context ? (
        <>
          {identity(true)}
          {(context.defaultHistory || context.history)
            .filter(
              (row) =>
                row.action === "price" || row.action === "wholesale_price",
            )
            .map((row) => (
              <div className="im-timeline" key={row.id}>
                <strong>
                  {row.code ? `${row.code} · ` : ""}
                  {row.action === "wholesale_price"
                    ? "Wholesale"
                    : "Retail"} · {catalogueMoney(row.after as number)}
                </strong>
                <small>
                  {new Date(row.at).toLocaleString()} · {row.actor}
                </small>
              </div>
            ))}
          {!(context.defaultHistory || context.history).some(
            (row) => row.action === "price" || row.action === "wholesale_price",
          ) ? (
            <p className="more-caption">
              No recorded price changes in this catalogue history.
            </p>
          ) : null}
        </>
      ) : null}
      {section === "stock" && context ? (
        <MoreItemStock
          data={context}
          entity={data.product.entity}
          stock={stock}
          error={props.stockError}
          onRetry={props.onStock}
          identity={identity(true)}
          variants={variants}
          fromFamily={Boolean(context.parentId && params.get("return") === `/more/products/${context.parentId}?section=stock`)}
        />
      ) : null}
      {section === "labels" && context ? (
        <>
          {identity(true)}
          <PermanentLabels
            more
            product={data.product.id}
            entity={data.product.entity}
            title={data.product.title}
            code={context.code || ""}
            available={available}
          />
        </>
      ) : null}
      {section === "activity" ? (
        <>
          <Link
            className="more-menu-row"
            href={`/more/stock-movements?${new URLSearchParams({ product: data.product.id, return: `/more/products/${data.product.id}` })}`}
          >
            <span>
              <strong>Recorded movements</strong>
              <small>Purchases, work issues, receipts and sales</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
          <Button onClick={props.onHistory}>Attribute review history</Button>
        </>
      ) : null}
      {catalogue.error ? (
        <p role="alert">
          {catalogue.error}
          <Button onClick={catalogue.reload}>Retry item details</Button>
        </p>
      ) : null}
      {!context && !catalogue.error ? (
        <p role="status">Loading item details…</p>
      ) : null}
    </MoreSurface>
  );
}
