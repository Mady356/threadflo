"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useOSStore } from "@/lib/os-store";
import { useOSAccess } from "@/components/os/useOSAccess";
import { canReadMaster } from "@/lib/threadflo/access";
import { Screen, Empty, Alert } from "./ui";
import { ItemCatalog, ItemDetail } from "./ItemMasterV2";
import { MasterDirectory, ContactMasterDetail } from "./MasterRecords";
import { Employees } from "./Employees";
import { NewMasterItem } from "./NewMasterItem";
import { Contacts,ContactDetails } from "./Contacts";
const Customers = dynamic(() => import("./Customers").then(module => module.Customers));
export function MasterList({ kind }: { kind: string }) {
  return kind === "suppliers"||kind === "karigars" ? <Contacts kind={kind}/> : kind === "customers" ? <Customers/> : kind === "staff" ? <Employees/> : kind === "products" ? (
    <ItemCatalog />
  ) : (
    <MasterDirectory key={kind} kind={kind} />
  );
}
export function ProductPage({ id }: { id: string }) {
  return <ItemDetail id={id} />;
}
export function PartyPage({ id }: { id: string }) {
  return <ContactDetails key={id} id={id} />;
}
export function ItemEditor({ id }: { id?: string }) {
  return id ? <EditItem id={id} /> : <NewMasterItem />;
}
function EditItem({ id }: { id?: string }) {
  const s = useOSStore(),
    access = useOSAccess();
  const products = s.products.filter(
    (p) => p.id === id || p.item_master_id === id,
  );
  return (
    <Screen title="Edit catalogue details" back="/more/products" detail>
      {!canReadMaster(access, "products") ? (
        <Alert title="These records are hidden for your role" />
      ) : (
        <>
          <p className="tf-cap">
            Catalogue attributes are corrected through the shared product
            passport. Issued codes cannot be changed in this legacy form.
          </p>
          {products.map((p) => (
            <Link
              key={p.id}
              className="tf-button"
              href={`/more/products/${p.id}`}
            >
              {p.title} · Open exact product
            </Link>
          ))}
          {!products.length ? (
            <Empty title="No persisted product linked">
              Keep this local draft and finish matching it through Purchase. No
              catalogue change has been saved.
            </Empty>
          ) : null}
        </>
      )}
    </Screen>
  );
}
