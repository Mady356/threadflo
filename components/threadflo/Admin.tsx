"use client";
import { useState } from "react";
import Link from "next/link";
import { MonitorCog } from "lucide-react";
import { ListImport } from "./ListImport";
import {
  MasterDirectory,
  LocationMasterDetail,
  UserMasterDetail,
} from "./MasterRecords";
import { useOSStore } from "@/lib/os-store";
import { useOSAccess } from "@/components/os/useOSAccess";
import {
  Screen,
  Row,
  Field,
  Button,
  Badge,
  Sheet,
  SearchInput,
  Empty,
  Alert,
  Photo,
} from "./ui";

export function AdminPage({ kind, id, bridgeCanManage = false }: { kind: string; id?: string; bridgeCanManage?: boolean }) {
  const s = useOSStore(),
    access = useOSAccess();
  const [filter, setFilter] = useState("All people"),
    [q, setQ] = useState("");
  const title =
    (
      {
        users: "Users and permissions",
        audit: "Audit log",
        settings: "Settings",
        integrations: "Integrations",
        "import-export": "Import / export",
        locations: "Location",
      } as Record<string, string>
    )[kind] || "Settings";
  const allowed =
    kind === "settings" ||
    kind === "locations" ||
    access.functionAccess.includes("manage_permissions");
  if (!allowed)
    return (
      <Screen title={title} back="/more" detail>
        <Alert title="This area is hidden for your role" tone="watch" />
      </Screen>
    );
  if (kind === "users")
    return id ? (
      <UserMasterDetail key={id} id={id} />
    ) : (
      <MasterDirectory kind="users" />
    );
  if (kind === "locations" && id)
    return <LocationMasterDetail key={id} id={id} />;
  return (
    <Screen title={title} back="/more" detail>
      {kind === "audit" ? (
        <>
          <div className="tf-chips">
            {["All people", "Edits", "Deletes", "This week"].map((f) => (
              <button
                className="tf-chip"
                key={f}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder="Search audit log"
          />
          <div className="tf-list">
            {s.activity
              .filter(
                (e) =>
                  `${e.summary} ${e.action}`
                    .toLowerCase()
                    .includes(q.toLowerCase()) &&
                  (filter === "All people" ||
                    (filter === "Edits" &&
                      /edit|updat|correct/.test(e.action)) ||
                    (filter === "Deletes" && /delet|cancel/.test(e.action)) ||
                    (filter === "This week" &&
                      Date.now() - new Date(e.created_at).getTime() <
                        7 * 86400000)),
              )
              .slice(0, 100)
              .map((e) => (
                <Row
                  key={e.id}
                  title={e.summary}
                  meta={`${s.users.find((u) => u.id === e.actor_user_id)?.name || "System"} · ${new Date(e.created_at).toLocaleString("en-IN")}`}
                />
              ))}
          </div>
        </>
      ) : kind === "integrations" ? (
        <>
          <div className="tf-list">
            <Row
              title="Tally Prime"
              meta="Accounting · not connected"
              href="/more/integrations/tally"
              end={<Badge>Off</Badge>}
            />
            <Row
              title="WhatsApp Business"
              meta="Sharing and OTP"
              href="/more/integrations/whatsapp"
            />
            <Row
              title="Label printer"
              href="/more/unavailable?from=%2Fprint%2Fbarcodes"
            />
            <Row
              title="Zoho Books"
              meta="Accounting"
              href="/more/settings/bridge/zoho"
            />
          </div>
        </>
      ) : kind === "import-export" ? (
        <ImportExport />
      ) : (
        <>
          <div className="tf-fields">
            <Field label="Business" value={s.businessGroup.name} readOnly />
            <Field label="Your name" value={s.activeUser.name} readOnly />
            <Field label="Role" value={s.activeUser.role} readOnly />
          </div>
          <div className="tf-list">
            <Row title="Locations and channels" href="/more/locations" />
            {access.functionAccess.includes("manage_permissions") ? (
              <>
                <Row title="Users and permissions" href="/more/users" />
                <Row title="Team invitations" href="/more/team" />
                <Row title="Audit log" href="/more/audit" />
              </>
            ) : null}
            <Row
              title="Documents and numbering"
              href="/more/settings/documents"
            />
            <Row title="Integrations" href="/more/integrations" />
            <Row title="Intelligence" href="/intelligence" />
            <Row title="Naming logic" href="/more/naming-logic" />
            {access.role==='owner'?<Row title="Return approvals" href="/more/return-approvals" />:null}
            {bridgeCanManage ? (
              <Row
                title="Threadflo Bridge"
                meta="Printers, barcodes and accounting software"
                href="/more/settings/bridge"
                photo={<Photo icon={<MonitorCog />} />}
              />
            ) : null}
            <Row title="Log out" href="/logout" />
          </div>
        </>
      )}
    </Screen>
  );
}
function ImportExport() {
  const s = useOSStore();
  const [message, setMessage] = useState("");
  const download = (name: string, data: unknown) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      }),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };
  const csv = () => {
    const rows = [
      ["Code", "Name", "Category", "Fabric", "Colour", "HSN", "Stock"],
      ...s.itemMasters.map((i) => [
        i.business_item_code,
        i.item_name,
        i.category,
        i.fabric,
        i.colour,
        i.hsn_sac,
        i.current_stock_quantity,
      ]),
    ];
    const quote = (v: unknown) =>
      `"${String(v ?? "")
        .replace(/^[=+@-]/, "'$&")
        .replaceAll('"', '""')}"`;
    const blob = new Blob(
        ["\uFEFF" + rows.map((r) => r.map(quote).join(",")).join("\r\n")],
        { type: "text/csv;charset=utf-8" },
      ),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = "threadflo-products.csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <>
      {message ? <Alert title={message} /> : null}
      <div className="tf-stack">
        <div className="tf-eyebrow">Import</div>
        <ListImport />
      </div>
      <div className="tf-stack">
        <div className="tf-eyebrow">Export</div>
        <div className="tf-list">
          <Row title="Products to CSV" onClick={csv} />
          <Row
            title="Transactions"
            onClick={() =>
              download("threadflo-transactions.json", {
                purchases: s.purchases,
                purchaseLines: s.purchaseLines,
                sales: s.saleEntries,
                saleLines: s.saleLines,
                movements: s.movements,
              })
            }
          />
          <Row
            title="Business snapshot"
            onClick={() => {
              download("threadflo-snapshot.json", {
                business: s.businessGroup,
                products: s.products,
                itemMasters: s.itemMasters,
                parties: s.parties,
                purchases: s.purchases,
                purchaseLines: s.purchaseLines,
                sales: s.saleEntries,
                saleLines: s.saleLines,
                inventory: s.inventoryUnits,
                locations: s.locations,
                jobIssues: s.jobIssueSlips,
                jobReceipts: s.jobReceiveRecords,
              });
              setMessage("Snapshot downloaded");
            }}
          />
        </div>
      </div>
    </>
  );
}
export function IntegrationDetail({ kind }: { kind: string }) {
  return (
    <Screen
      title={
        kind === "tally"
          ? "Tally"
          : kind === "whatsapp"
            ? "WhatsApp Business"
            : "Documents"
      }
      back={kind === "documents" ? "/more/settings" : "/more/integrations"}
      detail
    >
      <Alert
        title={
          kind === "documents"
            ? "Automatic document numbering"
            : "Not connected"
        }
      >
        {kind === "tally"
          ? "A Tally connector is not configured for this application. Your operational records remain in Threadflo."
          : kind === "whatsapp"
            ? "WhatsApp OTP and automatic delivery require a configured WhatsApp Business provider."
            : "Voucher numbering is assigned by the existing operational service when a record is confirmed."}
      </Alert>
      {kind === "tally" ? (
        <Link
          className="tf-button"
          href="/more/integrations"
        >
          Available accounting integrations
        </Link>
      ) : null}
    </Screen>
  );
}
