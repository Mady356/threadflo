"use client";
import type { ReactNode } from "react";
import { Boxes, ClipboardList, HelpCircle, MapPin, Plug, Scissors, Settings, Shield, Sparkles, Store, Truck, Users, UserRound } from "lucide-react";
import Link from "next/link";
import { useOSStore } from "@/lib/os-store";
import { useOSAccess } from "@/components/os/useOSAccess";
import { Screen } from "./ui";

function Item({ href, icon, title, end }: { href: string; icon: ReactNode; title: string; end?: ReactNode }) {
  return <Link className="tf-dir" href={href}>{icon}<span className="tf-grow">{title}</span>{end}</Link>;
}

export function More() {
  const store = useOSStore(), access = useOSAccess();
  const manage = access.functionAccess.includes("manage_permissions");
  const initial = (store.businessGroup.name || "B").slice(0, 1).toUpperCase();
  return (
    <Screen title="More">
      <Link className="tf-attn" href={manage ? "/more/team" : "/more/settings"}>
        <span className="tf-mark blue">{initial}</span>
        <span><b>{store.businessGroup.name}</b><small>{store.activeUser.role}</small></span>
      </Link>
      <div className="tf-card" style={{ padding: "4px 12px" }}>
        <Item href="/more/products" icon={<Boxes />} title="Products / SKUs" end={<span className="tf-cap">{store.products.length}</span>} />
        <Item href="/more/suppliers" icon={<Truck />} title="Suppliers" end={<span className="tf-cap">{store.parties.filter((party) => ["supplier", "manufacturer"].includes(party.party_type)).length}</span>} />
        <Item href="/more/customers" icon={<Store />} title="Customers" end={<span className="tf-cap">{store.customerPassports.length}</span>} />
        <Item href="/more/karigars" icon={<Scissors />} title="Karigars / jobbers" end={<span className="tf-cap">{store.parties.filter((party) => ["karigar", "tailor", "dyer", "finisher", "jobber", "embroiderer"].includes(party.party_type)).length}</span>} />
        <Item href="/more/staff" icon={<UserRound />} title="Staff and salespeople" end={<span className="tf-cap">{store.users.length}</span>} />
        <Item href="/more/locations" icon={<MapPin />} title="Godowns / locations" end={<span className="tf-cap">{store.locations.length}</span>} />
      </div>
      <div className="tf-card" style={{ padding: "4px 12px" }}>
        {manage ? <Item href="/more/users" icon={<Users />} title="Users and permissions" /> : null}
        {manage ? <Item href="/more/team" icon={<Shield />} title="Invitations" /> : null}
        {manage ? <Item href="/more/vision-lab" icon={<Sparkles />} title="Visual decomposition" /> : null}
        {manage ? <Item href="/more/integrations" icon={<Plug />} title="Integrations" /> : null}
        {manage ? <Item href="/more/audit" icon={<ClipboardList />} title="Audit log" /> : null}
        <Item href="/more/settings" icon={<Settings />} title="Settings" />
        <Item href="/more/settings" icon={<HelpCircle />} title="Help and support" />
      </div>
    </Screen>
  );
}
