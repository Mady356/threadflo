"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, Plus } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useOSAccess } from "@/components/os/useOSAccess";
import {
  productPhoto,
  recordDocuments,
  type Store,
} from "@/lib/threadflo/data";
import { locationName } from "@/lib/threadflo/branch";
import { canReadMaster } from "@/lib/threadflo/access";
import {
  Screen,
  SearchInput,
  Photo,
  Empty,
  Button,
  Badge,
  Alert,
  Row,
  money,
} from "./ui";
import { Disclosure } from "./OperationFlow";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  selectedSearchText,
  selectedSummary,
  type CatalogueProfile,
} from "@/lib/smart-capture/catalogue";
import { PassportButton } from '@/components/passport/PassportButton';
import { ItemCapture } from "./ItemCapture";
function extra(notes?: string | null): {
  photo?: string;
  inventoryStage?: string;
} {
  try {
    return JSON.parse(notes || "{}");
  } catch {
    return {};
  }
}
function items(s: Store) {
  const linked = new Set(s.products.map((p) => p.item_master_id));
  return [
    ...s.products.map((p) => {
      const item = s.itemMasters.find((i) => i.id === p.item_master_id);
      return {
        id: p.id,
        itemId: item?.id,
        name: p.title,
        code: p.business_product_code || item?.business_item_code || "",
        photo: productPhoto(s, p.id) || extra(item?.notes).photo,
        stage:
          item?.inventory_class === "raw"
            ? "Raw material"
            : item?.inventory_class === "semi_finished"
              ? "Work in progress"
              : "Finished goods",
        rate: item?.sale_rate || item?.default_rate || 0,
        unit: item?.default_unit || "pcs",
        item,
        product: p,
      };
    }),
    ...s.itemMasters
      .filter((i) => !linked.has(i.id))
      .map((item) => ({
        id: item.id,
        itemId: item.id,
        name: item.item_name,
        code: item.business_item_code || "",
        photo: extra(item.notes).photo,
        stage:
          item.inventory_class === "raw"
            ? "Raw material"
            : item.inventory_class === "semi_finished"
              ? "Work in progress"
              : "Finished goods",
        rate: item.sale_rate || item.default_rate || 0,
        unit: item.default_unit || "pcs",
        item,
        product: undefined,
      })),
  ];
}
export function ItemCatalog() {
  const s = useOSStore(),
    access = useOSAccess();
  const [q, setQ] = useState(""),
    [stage, setStage] = useState("All"),
    [profiles, setProfiles] = useState<CatalogueProfile[]>([]);
  const [profileRevision,setProfileRevision]=useState(0);
  useEffect(()=>{const changed=()=>setProfileRevision(n=>n+1);window.addEventListener('passport-reviewed',changed);return()=>window.removeEventListener('passport-reviewed',changed);},[]);
  useEffect(() => {
    let active = true;
    setProfiles([]);
    void (async () => {
      let offset: number | null = 0;
      const found: CatalogueProfile[] = [];
      while (offset !== null && active) {
        const r = await captureJSON(
          `/api/capture/profiles?entity=${encodeURIComponent(s.activeEntityId)}&offset=${offset}`,
        );
        found.push(...(r.rows as CatalogueProfile[]));
        offset = r.next as number | null;
        if (active) setProfiles([...found]);
      }
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [s.activeEntityId,profileRevision]);
  const all = items(s);
  const rows = all.filter(
    (i) =>
      `${i.name} ${i.code} ${profiles.some(p=>p.productId===i.product?.id)?'':i.item?.colour || ""} ${selectedSearchText(profiles.find((p) => p.productId === i.product?.id))}`
        .toLowerCase()
        .includes(q.toLowerCase()) &&
      (stage === "All" || i.stage === stage),
  );
  if (!canReadMaster(access, "products"))
    return (
      <Screen title="Item Master" back="/more" detail>
        <Alert title="These records are hidden for your role" />
      </Screen>
    );
  return (
    <Screen
      title="Item Master"
      back="/more"
      detail
      action={
        access.functionAccess.includes("item_master_create") ? (
          <Link className="tf-button tf-primary" href="/more/products/new">
            <Plus />
            Add item
          </Link>
        ) : null
      }
    >
      <SearchInput
        value={q}
        onChange={setQ}
        placeholder="Search name, code, colour"
      />
      <div className="tf-chips">
        {["All", "Raw material", "Work in progress", "Finished goods"].map(
          (v) => (
            <button
              key={v}
              className="tf-chip"
              aria-pressed={stage === v}
              onClick={() => setStage(v)}
            >
              {v}
            </button>
          ),
        )}
      </div>
      {all.length && !rows.length ? (
        <Empty title="No matching items">
          Try another search or clear the stage filter.
        </Empty>
      ) : null}
      {!all.length ? (
        <>
          <Empty title="No items yet">
            Add your first item, or start with a purchase photo.
          </Empty>
          <Link className="tf-button tf-primary" href="/more/products/new">
            Add item
          </Link>
          <Link
            className="tf-button"
            href="/purchase/purchase-entry?source=photo"
          >
            New purchase from photo
          </Link>
        </>
      ) : (
        <div className="tf-photo-grid">
          {rows.map((i) => {
            const qty = s.inventoryUnits
              .filter(
                (u) =>
                  u.product_id === i.product?.id &&
                  u.company_entity_id === s.activeEntityId &&
                  u.status === "in_stock",
              )
              .reduce((n, u) => n + u.quantity, 0);
            return (
              <Link
                className="tf-photo-card"
                href={`/more/products/${i.id}`}
                key={i.id}
              >
                <div className="tf-catalog-image">
                  <Photo src={i.photo} />
                  {i.stage !== "Finished goods" ? (
                    <Badge>{i.stage === "Raw material" ? "Raw" : "WIP"}</Badge>
                  ) : null}
                </div>
                <div className="tf-photo-card-body">
                  <b>{i.name}</b>
                  <p className="tf-meta">{i.code}</p>
                  {selectedSummary(profiles.find(p=>p.productId===i.product?.id))?<p className="tf-meta">{selectedSummary(profiles.find(p=>p.productId===i.product?.id))}</p>:null}
                  {q &&
                  profiles
                    .find((p) => p.productId === i.product?.id)
                    ?.selected.some(
                      (v) =>
                        v.availability === "value" &&
                        JSON.stringify(v.value)
                          .toLowerCase()
                          .includes(q.toLowerCase()),
                    ) ? (
                    <p className="tf-cap">
                      Matched selected detail ·{" "}
                      {profiles
                        .find((p) => p.productId === i.product?.id)
                        ?.selected.filter(
                          (v) =>
                            v.availability === "value" &&
                            JSON.stringify(v.value)
                              .toLowerCase()
                              .includes(q.toLowerCase()),
                        )
                        .map((v) => v.basis.replaceAll("_", " "))
                        .join(", ")}
                    </p>
                  ) : null}
                  <div className="tf-doc-kv tf-meta">
                    <span>
                      {qty} {i.unit}
                    </span>
                    <b>{money(i.rate)}</b>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </Screen>
  );
}
export function ItemDetail({ id }: { id: string }) {
  const s = useOSStore(),
    access = useOSAccess();
  const item = items(s).find((i) => i.id === id || i.itemId === id);
  if (!canReadMaster(access, "products"))
    return (
      <Screen title="Item" back="/more" detail>
        <Alert title="This item is hidden for your role" />
      </Screen>
    );
  if (!item)
    return (
      <Screen title="Item" back="/more/products" detail>
        <Empty title="Item not found" />
      </Screen>
    );
  const units = s.inventoryUnits.filter(
    (u) => u.product_id === item.product?.id && u.status === "in_stock",
  );
  const qty = units.reduce((n, u) => n + u.quantity, 0);
  const docs = recordDocuments(s).filter((d) =>
    d.lines.some(
      (l) => l.pid === item.product?.id || l.itemMasterId === item.itemId,
    ),
  );
  return (
    <Screen title="Item" back="/more/products" detail>
      {item.photo ? (
        <img className="tf-full-photo" src={item.photo} alt={item.name} />
      ) : (
        <div className="tf-photo-slot">
          <Camera />
          <p>No photo yet</p>
        </div>
      )}
      <div>
        <h1>{item.name}</h1>
        {item.product ? <PassportButton productId={item.product.id}/> : null}
        <p className="tf-sub">{item.code}</p>
      </div>
      <Badge>{item.stage}</Badge>
      <div className="tf-grid">
        <div className="tf-card">
          <p className="tf-cap">Available</p>
          <strong className="tf-payment-total">{qty}</strong>
          <span> {item.unit}</span>
        </div>
        <div className="tf-card">
          <p className="tf-cap">Current rate</p>
          <strong className="tf-payment-total">{money(item.rate)}</strong>
        </div>
      </div>
      <Disclosure title="Stock by branch and location">
        {s.companyEntities.map((b) => (
          <div key={b.id}>
            <b className="tf-name">{b.name}</b>
            {s.locations
              .filter((l) => l.company_entity_id === b.id)
              .map((l) => (
                <div className="tf-doc-kv tf-meta" key={l.id}>
                  <span>{l.name}</span>
                  <b>
                    {units
                      .filter((u) => u.location_id === l.id)
                      .reduce((n, u) => n + u.quantity, 0)}{" "}
                    {item.unit}
                  </b>
                </div>
              ))}
          </div>
        ))}
      </Disclosure>
      <Disclosure title="Legacy item fields · current reviews in Product detail">
        {Object.entries({
          Category: item.item?.category || item.product?.category,
          Colour: item.item?.colour,
          Material: item.item?.fabric,
          Pattern: item.item?.print_design_type,
        }).map(([k, v]) => (
          <div className="tf-doc-kv" key={k}>
            <span>{k}</span>
            <b>{v || "Not identified"}</b>
          </div>
        ))}
      </Disclosure>
      <Disclosure title="Source">
        {docs
          .filter((d) => ["pe", "jr"].includes(d.form))
          .map((d) => (
            <Row
              key={d.id}
              title={String(d.h.vchr)}
              meta={String(d.h.date)}
              href={`/r/${d.id}`}
            />
          ))}
        {!docs.length ? (
          <p className="tf-cap">
            Added to Item Master · No stock received yet.
          </p>
        ) : null}
      </Disclosure>
      <Disclosure title="Activity and history">
        {docs.map((d) => (
          <Row
            key={d.id}
            title={String(d.h.vchr)}
            meta={String(d.h.date)}
            href={`/r/${d.id}`}
          />
        ))}
      </Disclosure>
      {item.stage !== "Raw material" ? (
        <Disclosure title="Material lineage">
          {s.getProductVersions(item.product?.id || "").map((v) => (
            <div className="tf-lineage-node" key={v.id}>
              {v.stage} · {v.quantity} {v.unit}
            </div>
          ))}
          {!item.product ? (
            <p className="tf-cap">
              Production history appears after the first job.
            </p>
          ) : null}
        </Disclosure>
      ) : null}
      {item.itemId && access.functionAccess.includes("item_master_edit") ? (
        <Link className="tf-button" href={`/more/items/${item.itemId}/edit`}>
          Edit item
        </Link>
      ) : null}
    </Screen>
  );
}
export function AddItem() {
  const router = useRouter(),
    access = useOSAccess();
  return (
    <Screen title="Add item" back="/more/products" detail>
      {access.functionAccess.includes("item_master_create") ? (
        <ItemCapture
          onSaved={(l) => router.push(`/more/items/${l.itemMasterId}`)}
        />
      ) : (
        <Alert title="Your role cannot add items" />
      )}
    </Screen>
  );
}
