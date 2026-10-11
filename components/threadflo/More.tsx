"use client";
import {
  Building2,
  LogOut,
  Scissors,
  Shirt,
  Truck,
  Upload,
  User,
  Users,
} from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useAuth } from "@/lib/auth";
import { Screen, Row, Photo } from "./ui";
import { useOSAccess } from "@/components/os/useOSAccess";
import { canReadMaster } from "@/lib/threadflo/access";
import "./masters.css";
export function More() {
  const s = useOSStore(),
    auth = useAuth(),
    access = useOSAccess();
  return (
    <div className="ms-surface">
      <Screen title="More">
        <div className="tf-stack">
          <div className="tf-eyebrow">Masters</div>
          <div className="tf-list">
            <Row
              title="Item Master"
              meta={`${s.itemMasters.length || s.products.length} items`}
              href="/more/products"
              photo={<Photo icon={<Shirt />} primary />}
            />
            <Row
              title="Suppliers"
              meta={`${s.parties.filter((p) => ["supplier", "manufacturer"].includes(p.party_type)).length} suppliers`}
              href="/more/suppliers"
              photo={<Photo icon={<Truck />} />}
            />
            <Row
              title="Customers"
              meta={`${s.parties.filter((p) => p.party_type === "customer").length} customers`}
              href="/more/customers"
              photo={<Photo icon={<User />} />}
            />
            <Row
              title="Job workers"
              meta="Karigars, tailors, dyers, workshops"
              href="/more/karigars"
              photo={<Photo icon={<Scissors />} />}
            />
            {canReadMaster(access, "staff") ? (
              <Row
                title="Staff and salespeople"
                meta="People and branch assignments"
                href="/more/staff"
                photo={<Photo icon={<Users />} />}
              />
            ) : null}
          </div>
        </div>
        <div className="tf-stack">
          <div className="tf-eyebrow">Organization</div>
          <div className="tf-list">
            <Row
              title="Branches and locations"
              meta={`${s.companyEntities.length} branches · ${s.locations.length} locations`}
              href="/more/locations"
              photo={<Photo icon={<Building2 />} />}
            />
            <Row
              title="Import / export"
              meta="CSV lists, transactions and snapshots"
              href="/more/import-export"
              photo={<Photo icon={<Upload />} />}
            />
            {["owner", "admin"].includes(auth.user?.role || "") ? (
              <Row
                title="Internal diagnostics · Product analysis"
                href="/more/product-analysis"
              />
            ) : null}
            <Row title="Settings" href="/more/settings" />
            <Row
              title="Log out"
              meta={auth.user?.email}
              href="/logout"
              photo={<Photo icon={<LogOut />} />}
            />
          </div>
        </div>
      </Screen>
    </div>
  );
}
