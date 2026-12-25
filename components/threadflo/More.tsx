"use client";
import { useState } from "react";
import { HomeHeader } from "./foundation";
import { Row, Sheet } from "./ui";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { useOSAccess } from "@/components/os/useOSAccess";
import { canReadMaster } from "@/lib/threadflo/access";
import { HelpReport } from "@/components/observability/HelpReport";
import { InlineConnections } from "./MoreConnections";
import "./more.css";

/** Masters and task pickers use the same operational records. */
export function More() {
  const { signOut } = useAuth();
  const access = useOSAccess(),
    [account, setAccount] = useState(false);
  const whatsapp = useWorkspaceBootstrap().data?.whatsapp;
  const groups = [
    ...(whatsapp ? [{ title: "WhatsApp", rows: [["Demand", "/whatsapp/demand"], ["People", "/whatsapp/people"], ["Your WhatsApp and parts", "/whatsapp/more"]] }] : []),
    {
      title: "Records",
      rows: [
        ["Sales invoices", "/sales/history?issued=1&from=more"],
        ["Purchase records", "/more/purchases"],
        ["Production records", "/more/production"],
      ],
    },
    {
      title: "Masters",
      rows: [
        ["Items", "/more/products", "products"],
        ["Customers", "/more/customers", "customers"],
        ["Employees", "/more/staff", "staff"],
        ["Job workers", "/more/karigars", "karigars"],
        ["Suppliers", "/more/suppliers", "suppliers"],
      ],
    },
    {
      title: "Inventory & locations",
      rows: [
        ["Godowns", "/more/locations", "locations"],
        ["Stock movements", "/more/stock-movements", "products"],
      ],
    },
  ];
  return (
    <section className="tf-more-home more-home" data-figma-node="2567:5372">
      <HomeHeader
        title="More"
        action={
          <button
            type="button"
            className="more-account"
            aria-label="Account and administration"
            onClick={() => setAccount(true)}
          >
            ···
          </button>
        }
      />
      <div className="tf-more-groups">
        {groups.map((group) => (
          <section
            key={group.title}
            className="tf-more-group"
            aria-label={group.title}
          >
            <h2>{group.title}</h2>
            <div className="tf-list">
              {/* Integration: keep master-level read access from main (#15/#29). */}
              {group.rows
                .filter((row) => !row[2] || canReadMaster(access, row[2]))
                .map(([title, href]) => (
                  <Row key={href} title={title} href={href} />
                ))}
            </div>
          </section>
        ))}
        <section className="tf-more-group" aria-label="Settings & connections">
          <h2>Settings &amp; connections</h2>
          <div className="tf-list">
            <InlineConnections />
            <Row title="Settings" href="/more/settings" />
          </div>
        </section>
      </div>
      {account ? (
        <Sheet title="Account" onClose={() => setAccount(false)}>
          <div className="tf-list">
            {access.functionAccess.includes("manage_permissions") ? (
              <>
                <Row title="Users and permissions" href="/more/users" />
                <Row title="Audit log" href="/more/audit" />
              </>
            ) : null}
            <Row title="Team & businesses" href="/more/team" />
            {access.role === "owner" ? (
              <Row title="Return approvals" href="/more/return-approvals" />
            ) : null}
            {["owner", "admin", "manager"].includes(access.role) ? (
              <Row
                title="Documents and numbering"
                href="/more/settings/documents"
              />
            ) : null}
            {access.functionAccess.includes("view_analytics") ? (
              <Row title="Intelligence" href="/intelligence" />
            ) : null}
            {["owner", "admin"].includes(access.role) ? (
              <Row title="Threadflo Bridge" href="/more/settings/bridge" />
            ) : null}
            <HelpReport presentation="row" />
            <Row title="Log out" onClick={() => void signOut().finally(() => window.location.replace("/login"))} />
          </div>
        </Sheet>
      ) : null}
    </section>
  );
}
