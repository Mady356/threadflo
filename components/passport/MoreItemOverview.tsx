"use client";
import { useState } from "react";
import Link from "next/link";
import type { PassportOverviewProps } from "./PassportOverview";
import { knowledgeDetails } from "@/lib/passport/resolved";
import { passportDetails, label } from "@/lib/passport/shared";
import { MoreSurface } from "@/components/threadflo/MoreSurface";
import { Button } from "@/components/threadflo/ui";
import { ItemTaxProfile } from "@/components/master/ItemTaxProfile";
import {
  CatalogueCodes,
  CataloguePricing,
  catalogueMoney,
  useCatalogueContext,
} from "./CataloguePanels";
const attributes: Record<string, string> = {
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
type Section = "item" | "pricing" | "stock" | "labels" | "activity";
/** Approved More presentation over the same passport, catalogue, tax and media services. */
export function MoreItemOverview(props: PassportOverviewProps) {
  const { data, stock } = props,
    catalogue = useCatalogueContext(data.product.id),
    context = catalogue.data,
    [section, setSection] = useState<Section>("item"),
    [options, setOptions] = useState(false);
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
      ) || [],
    variant = Boolean(context?.parentId),
    available = stock?.locations.reduce(
      (total, row) => total + row.available,
      0,
    );
  const title =
    section === "pricing"
      ? "Pricing & tax"
      : section === "stock"
        ? "Stock details"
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
  return (
    <MoreSurface
      title={title}
      onBack={section === "item" ? props.onBack : () => setSection("item")}
      node={variant ? "2588:5538" : "2582:5514"}
    >
      {section === "item" ? (
        <>
          {props.image ? (
            <button
              className={variant ? "more-variant-photo" : "more-item-photo"}
              aria-label="View original photo"
              onClick={props.onViewer}
            >
              <img
                src={props.image}
                alt={data.product.title}
                onError={props.onImageError}
              />
            </button>
          ) : data.canEdit ? (
            <Button onClick={props.onCapture}>+ Add photo</Button>
          ) : null}
          <div className="more-item-title">
            <span>
              <h2>{data.product.title}</h2>
              <small>{data.product.code || "Code not set"}</small>
            </span>
            {data.canEdit ? (
              <button className="more-text-action" onClick={props.onDetails}>
                Edit
              </button>
            ) : null}
          </div>
          {props.photos.length > 1 ? (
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
          ) : null}
          {known.length ? (
            <dl className="more-known-attributes">
              {known.map((observation) => (
                <div key={observation.observation_id}>
                  <dt>{attributes[observation.attribute_key]}</dt>
                  <dd>{label(observation.value)}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {!variant ? (
            <>
              <div className="more-section-heading">
                <h3>Variants</h3>
                {data.canEdit ? (
                  <Link href={`/more/products/new?parent=${data.product.id}`}>
                    + Add variant
                  </Link>
                ) : null}
              </div>
              {variants.map((row) => (
                <Link
                  className="more-variant-row"
                  key={row.id}
                  href={`/more/products/${row.id}`}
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
                      ? `${row.available} ${row.unit || "pcs"}`
                      : null}
                  </span>
                  <span aria-hidden="true">›</span>
                </Link>
              ))}
              {context && !variants.length ? (
                <p className="more-caption">No variants linked to this item.</p>
              ) : null}
              <h3 className="more-caption">About this design</h3>
            </>
          ) : (
            <>
              <div className="more-fact">
                <span>Variant code</span>
                <strong>{data.product.code || "Code not set"}</strong>
              </div>
              <div className="more-fact">
                <span>Selling price</span>
                <strong>
                  {context
                    ? catalogueMoney(context.price.amount)
                    : "Not available"}
                  {context?.unit ? ` / ${context.unit}` : ""}
                </strong>
              </div>
            </>
          )}
          {menu("Pricing & tax", "Rates and tax classification", () =>
            setSection("pricing"),
          )}
          {menu(
            "Stock & movements",
            props.stockError
              ? "Stock unavailable"
              : available === undefined
                ? "Checking availability…"
                : `${available} available across godowns`,
            () => setSection("stock"),
          )}
          {variant || !variants.length
            ? menu(
                "Barcodes & labels",
                "Existing stock identities and label printing",
                () => setSection("labels"),
              )
            : null}
          {menu("Activity", "Purchases, work issues and sales", () =>
            setSection("activity"),
          )}
          {data.canEdit ? (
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
                  <Button onClick={props.onCapture}>Add photo</Button>
                  <Button onClick={props.onManage}>
                    Manage catalogue entry
                  </Button>
                </div>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {section === "pricing" && context ? (
        <>
          <CataloguePricing data={context} onSaved={catalogue.reload} />
          <ItemTaxProfile productId={data.product.id} />
          <p className="more-caption">
            Rates apply through the existing pricing policy. Issued invoice
            snapshots remain unchanged.
          </p>
        </>
      ) : null}
      {section === "stock" ? (
        <>
          {props.stockError ? (
            <p role="alert">
              Stock unavailable, not zero. {props.stockError}
              <Button onClick={props.onStock}>Retry stock</Button>
            </p>
          ) : !stock ? (
            <p role="status">Loading stock…</p>
          ) : (
            <>
              {stock.locations.map((location) => (
                <div className="more-stock-location" key={location.id}>
                  <strong>{location.name}</strong>
                  <span>{location.available} available</span>
                  <small>
                    {location.onHand} on hand · {location.reserved} reserved ·{" "}
                    {location.held} held
                  </small>
                </div>
              ))}
              {stock.custody.map((custody, index) => (
                <div className="more-fact" key={index}>
                  <span>Worker custody · {custody.location}</span>
                  <strong>
                    {custody.quantity} {custody.unit}
                  </strong>
                  {custody.jobId ? (
                    <Link href={`/production?job=${custody.jobId}`}>
                      Original job ›
                    </Link>
                  ) : null}
                </div>
              ))}
              <p className="more-caption">
                Worker custody is separate from available godown stock.
              </p>
            </>
          )}
          <Link
            className="more-menu-row"
            href={`/more/products/${data.product.id}/journey`}
          >
            <span>
              <strong>Stock journey</strong>
              <small>Recorded events and linked production branches</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
          <Link
            className="more-menu-row"
            href={`/more/stock-movements?${new URLSearchParams({ product: data.product.id, return: `/more/products/${data.product.id}` })}`}
          >
            <span>
              <strong>Recorded movements</strong>
              <small>Original posted stock events</small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        </>
      ) : null}
      {section === "labels" && context ? (
        <CatalogueCodes
          data={context}
          title={data.product.title}
          entity={data.product.entity}
        />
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
