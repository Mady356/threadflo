"use client";
import { useState } from "react";
import Link from "next/link";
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
  Button,
  Badge,
  Sheet,
  SearchInput,
  Empty,
  Alert,
  NavigationRow,
} from "./ui";

export function AdminPage({ kind, id, vyapar }: { kind: string; id?: string; vyapar?: boolean }) {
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
  if (kind === "import-export")
    return (
      <ListImport key={s.activeUserId + ":" + s.activeEntityId} entity={s.activeEntityId} actor={s.activeUserId} vyapar={vyapar}
        canImport={{ items: access.functionAccess.includes("item_master_create"),
          supplier: access.functionAccess.includes("manage_people"), customer: access.functionAccess.includes("manage_people") }}>
        <ImportExport entity={s.activeEntityId} />
      </ListImport>
    );
  if (kind === "users")
    return id ? (
      <UserMasterDetail key={id} id={id} />
    ) : (
      <MasterDirectory kind="users" />
    );
  if (kind === "locations" && id)
    return <LocationMasterDetail key={id} id={id} />;
  if (kind === "settings")
    return (
      <Screen title="Settings" back="/more" detail className="tf-settings">
        <NavigationRow
          title="Naming logic"
          detail="Item codes, aliases and naming rules"
          href="/more/naming-logic"
        />
      </Screen>
    );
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
      ) : (
        <Empty title="Area not available" />
      )}
    </Screen>
  );
}
function ImportExport({ entity }: { entity: string }) {
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  async function downloadProducts() {
    setMessage("");
    setLoading(true);
    try {
      const params = new URLSearchParams({ entity });
      const response = await fetch("/api/workspace/product-export?" + params, { cache: "no-store" });
      if (!response.ok) throw new Error((await response.json()).error || "Could not export the catalogue.");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "threadflo-products.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setMessage((error as Error).message || "Could not export the catalogue.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className="tf-stack">
      <h2 className="tf-eyebrow">Export</h2>
      <Button disabled={!entity} loading={loading} onClick={downloadProducts}>
        {loading ? "Preparing catalogue…" : "Products to CSV"}
      </Button>
      <p className="tf-cap">Active catalogue records in authorised branches. Stock quantities and transactions are excluded.</p>
      <div className="tf-list">
        <Row title="Transactions" meta="Unavailable" />
        <Row title="Business snapshot" meta="Unavailable" />
      </div>
      {message ? <Alert title={message} tone="urgent" /> : null}
    </section>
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
        <Link className="tf-button" href="/more/integrations">
          Available accounting integrations
        </Link>
      ) : null}
    </Screen>
  );
}
