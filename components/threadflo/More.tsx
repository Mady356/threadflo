"use client";
import { BarChart3, LogOut, Scissors, Settings, Shirt, Truck, User, Users } from "lucide-react";
import { AppHeader } from "./foundation";
import { useAuth } from "@/lib/auth";
import { Screen, Row, Photo } from "./ui";
import { useOSAccess } from "@/components/os/useOSAccess";
import { canReadMaster } from "@/lib/threadflo/access";
import { HelpReport } from "@/components/observability/HelpReport";
import "./masters.css";

export function More() {
  const auth = useAuth();
  const access = useOSAccess();
  return (
    <div className="ms-surface ms-more">
      <Screen>
        <AppHeader/>
        <h1 className="sr-only">More</h1>
        <div className="tf-stack">
          <div className="tf-eyebrow">Masters</div>
          <div className="tf-list">
            <Row title="Item Master" meta="Products, variants and codes" href="/purchase/inventory-master" photo={<Photo icon={<Shirt />} primary />} />
            <Row title="Customers" meta="Customer details and sales history" href="/more/customers" photo={<Photo icon={<User />} />} />
            <Row title="Suppliers" meta="Supplier details and purchase history" href="/more/suppliers" photo={<Photo icon={<Truck />} />} />
            {canReadMaster(access, "staff") ? <Row title="Employees" meta="Staff, access and assigned locations" href="/more/staff" photo={<Photo icon={<Users />} />} /> : null}
            <Row title="Job Workers" meta="Karigars, tailors, dyers, workshops" href="/more/karigars" photo={<Photo icon={<Scissors />} />} />
          </div>
        </div>
        <div className="tf-list">
          <Row title="Intelligence" meta="Ask, explore and reports" href="/intelligence" photo={<Photo icon={<BarChart3 />} />} />
          <Row title="Naming logic" meta="Item identity, business codes and colour names" href="/more/naming-logic" photo={<Photo icon={<Settings />} />} />
          <Row title="Settings" meta="App preferences and organization" href="/more/settings" photo={<Photo icon={<Settings />} />} />
          <HelpReport presentation="row" />
          <Row title="Log out" meta={auth.user?.email} href="/logout" photo={<Photo icon={<LogOut />} />} />
        </div>
      </Screen>
    </div>
  );
}
