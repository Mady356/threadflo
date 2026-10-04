"use client";
import { useEffect, useMemo, useState } from "react";
import {useCatalogueProfiles} from "@/lib/smart-capture/use-catalogue-profiles";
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
import {
  selectedSearchText,
  selectedSummary,
} from "@/lib/smart-capture/catalogue";
import { PassportButton } from '@/components/passport/PassportButton';
import { ItemCapture } from "./ItemCapture";
import { RetainedItemPhoto } from './RetainedItemPhoto';
import dynamic from 'next/dynamic';
const SharedPassport=dynamic(()=>import('@/components/passport/SharedPassport'),{loading:()=> <p role="status">Loading product…</p>});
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
  const masters = new Map(s.itemMasters.map(item => [item.id, item]));
  return [
    ...s.products.map((p) => {
      const item = masters.get(p.item_master_id || '');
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
  const [q, setQ] = useState(""), [stage, setStage] = useState("All");
  const [visible, setVisible] = useState(40);
  useEffect(() => setVisible(40), [q, stage, s.activeEntityId]);
  const profiles = useCatalogueProfiles(s.activeEntityId, s.products.map(p=>p.id));
  const profileById = useMemo(()=>new Map(profiles.map(p=>[p.productId,p])),[profiles]);
  const all = useMemo(() => items(s), [s.products, s.itemMasters, s.media, s.productVersions]);
  const quantities = useMemo(() => {
    const result = new Map<string, number>();
    for (const unit of s.inventoryUnits) if (unit.company_entity_id === s.activeEntityId && unit.status === 'in_stock') result.set(unit.product_id, (result.get(unit.product_id) || 0) + unit.quantity);
    return result;
  }, [s.inventoryUnits, s.activeEntityId]);
  const rows = all.filter(
    (i) =>
      i.product?.status!=='archived' &&
      `${i.name} ${i.code} ${profileById.has(i.product?.id || '')?'':i.item?.colour || ""} ${selectedSearchText(profileById.get(i.product?.id || ''))}`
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
          {rows.slice(0, visible).map((i) => {
            const qty = quantities.get(i.product?.id || '') || 0;
            return (
              <Link
                className="tf-photo-card"
                href={`/more/products/${i.id}`}
                key={i.id}
              >
                <div className="tf-catalog-image">
                  <Photo src={profileById.get(i.product?.id||'')?.photoUrl || i.photo} />
                  {i.stage !== "Finished goods" ? (
                    <Badge>{i.stage === "Raw material" ? "Raw" : "WIP"}</Badge>
                  ) : null}
                </div>
                <div className="tf-photo-card-body">
                  <b>{i.name}</b>
                  <p className="tf-meta">{i.code}</p>
                  {selectedSummary(profileById.get(i.product?.id || ''))?<p className="tf-meta">{selectedSummary(profileById.get(i.product?.id || ''))}</p>:null}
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
          {rows.length > visible ? <Button onClick={() => setVisible(n => n + 40)}>Show more items</Button> : null}
        </div>
      )}
    </Screen>
  );
}
export function ItemDetail({ id }: { id: string }) {
  const router=useRouter();
  const s = useOSStore(),
    access = useOSAccess();
  const item = items(s).find((i) => i.id === id || i.itemId === id);
  const profile=useCatalogueProfiles(s.activeEntityId,item?.product?[item.product.id]:[])[0];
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
  if(item.product)return <SharedPassport productId={item.product.id} returnLabel="Back to Item Master" onClose={()=>router.push('/more/products')}/>;
  return (
    <Screen title="Item" back="/more/products" detail>
      {item.itemId?<RetainedItemPhoto itemId={item.itemId} notes={item.item?.notes}/>:null}
      {profile?.photoUrl || item.photo ? (
        <img className="tf-full-photo" src={profile?.photoUrl || item.photo} alt={item.name} />
      ) : item.item?.notes?.includes('photoUploadId') ? null : (
        <div className="tf-photo-slot">
          <Camera />
          <p>No photo yet</p>
        </div>
      )}
      <div>
        <h1>{item.name}</h1>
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
      <Disclosure title="Item details">
        {Object.entries({
          Category: item.item?.category,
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
