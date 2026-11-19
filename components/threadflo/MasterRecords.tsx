"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Building2,
  MapPin,
  Plus,
  Scissors,
  ShieldCheck,
  Truck,
  User,
  Users,
} from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useOSAccess } from "@/components/os/useOSAccess";
import { canReadMaster } from "@/lib/threadflo/access";
import { recordDocuments } from "@/lib/threadflo/data";
import { getFunctionAccessForPerson } from "@/lib/person-layout";
import type { FunctionKey } from "@/lib/function-access";
import type { ExternalParty, InventoryLocation } from "@/lib/os-types";
import { F } from "@/lib/threadflo/voucher-config";
import { GodownEditor } from "./GodownEditor";
import { ContactEditor } from "./ContactEditor";
import {
  Alert,
  Button,
  Empty,
  Field,
  Row,
  SearchInput,
  Sheet,
  money,
  NewAction,
  DirectoryRecord,
} from "./ui";
import {
  MasterFacts,
  MasterIdentity,
  MasterPanel,
  MasterSummary,
  MasterSurface,
  MasterTabs,
} from "./MasterSurface";

const human = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const workerTypes = [
  "karigar",
  "jobber",
  "tailor",
  "dyer",
  "finisher",
  "embroiderer",
  "external_workshop",
];
const titles: Record<string, string> = {
  suppliers: "Suppliers",
  customers: "Customers",
  karigars: "Workers",
  staff: "Staff and salespeople",
  users: "Users and permissions",
  locations: "Branches and locations",
};
function DirectoryIcon({ kind }: { kind: string }) {
  const Icon =
    kind === "suppliers"
      ? Truck
      : kind === "karigars"
        ? Scissors
        : kind === "locations"
          ? Building2
          : kind === "users"
            ? ShieldCheck
            : User;
  return <Icon size={23} />;
}
function partyKind(p: ExternalParty) {
  return p.party_type === "customer"
    ? "customers"
    : ["supplier", "manufacturer"].includes(p.party_type)
      ? "suppliers"
      : "karigars";
}

/** URL state keeps directory search/filter intact across detail navigation. */
function useDirectoryState() {
  const [q, setQ] = useState(""),
    [filter, setFilter] = useState("All");
  useEffect(() => {
    const read = () => {
      const p = new URLSearchParams(window.location.search);
      setQ(p.get("q") || "");
      setFilter(p.get("filter") || "All");
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  function change(key: string, value: string) {
    const p = new URLSearchParams(window.location.search);
    if (value && value !== "All") p.set(key, value);
    else p.delete(key);
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${p.size ? `?${p}` : ""}`,
    );
    if (key === "q") setQ(value);
    else setFilter(value);
  }
  return {
    q,
    filter,
    setQ: (value: string) => change("q", value),
    setFilter: (value: string) => change("filter", value),
  };
}

export function MasterDirectory({ kind }: { kind: string }) {
  const s = useOSStore(),
    access = useOSAccess(),
    { q, filter, setQ, setFilter } = useDirectoryState();
  const [adding, setAdding] = useState(false),
    [limit, setLimit] = useState(40);
  useEffect(() => setLimit(40), [q, filter, kind]);
  const users = kind === "users" || kind === "staff",
    locations = kind === "locations";
  const allowed =
    kind === "users"
      ? access.functionAccess.includes("manage_permissions")
      : canReadMaster(access, kind);
  const title = titles[kind] || "Masters",
    branch = s.companyEntities.find((e) => e.id === s.activeEntityId)?.name;
  const parties = s.parties.filter((p) =>
    kind === "suppliers"
      ? ["supplier", "manufacturer"].includes(p.party_type)
      : kind === "customers"
        ? p.party_type === "customer"
        : workerTypes.includes(p.party_type),
  );
  const rows = users
    ? s.users.map((u) => ({
        id: u.id,
        name: u.name,
        type: human(u.role),
        filterType: human(u.role),
        meta:
          s.companyEntities.find((e) => e.id === u.default_company_entity_id)
            ?.name || "Branch not set",
        search: `${u.phone} ${u.email}`,
        href: `/more/users/${encodeURIComponent(u.id)}${kind === "staff" ? "?from=staff" : ""}`,
      }))
    : locations
      ? s.locations
          .filter((l) => l.company_entity_id === s.activeEntityId)
          .map((l) => ({
            id: l.id,
            name: l.name,
            type: human(l.location_type),
            filterType: human(l.location_type),
            meta: branch || "Branch not set",
            search: "",
            href: `/more/locations/${encodeURIComponent(l.id)}`,
          }))
      : parties.map((p) => ({
          id: p.id,
          name: p.name,
          type:
            kind === "karigars"
              ? Array.isArray(p.metadata?.workTypes)
                ? p.metadata.workTypes.join(" & ")
                : human(p.party_type)
              : human(p.party_type),
          filterType: human(p.party_type),
          code: p.supplier_code,
          directoryDetail: kind === "suppliers" ? p.location : undefined,
          meta:
            [p.location, p.phone].filter(Boolean).join(" · ") ||
            "Contact details not set",
          search: [p.supplier_code, p.phone, p.location, p.party_type]
            .filter(Boolean)
            .join(" "),
          href: `/more/parties/${encodeURIComponent(p.id)}`,
        }));
  const filtered = rows.filter(
    (r) =>
      `${r.name} ${r.type} ${r.meta} ${r.search}`
        .toLowerCase()
        .includes(q.trim().toLowerCase()) &&
      (filter === "All" || r.type === filter || r.filterType === filter),
  );
  const types = Array.from(new Set(rows.map((r) => r.type))).sort();
  const canAdd = access.functionAccess.includes("manage_people") && !users;
  return (
    <MasterSurface
      title={title}
      directory={!users && !locations}
      action={
        allowed && canAdd ? (
          <NewAction
            aria-label={
              kind === "karigars"
                ? "New worker"
                : kind === "suppliers"
                  ? "New supplier"
                  : "New contact"
            }
            onClick={() => setAdding(true)}
          />
        ) : null
      }
    >
      {!allowed ? (
        <Alert title="These records are hidden for your role" tone="watch" />
      ) : (
        <>
          <SearchInput
            density={!users && !locations ? "directory" : "standard"}
            value={q}
            onChange={setQ}
            placeholder={
              locations
                ? "Search location or type"
                : users
                  ? "Search name, role or branch"
                  : "Search name, phone or code"
            }
          />
          {(users || locations) && types.length > 1 ? (
            <div className="ms-filters" aria-label="Filter records">
              {["All", ...types].map((type) => (
                <button
                  type="button"
                  key={type}
                  aria-pressed={type === filter}
                  onClick={() => setFilter(type)}
                >
                  {type}
                </button>
              ))}
            </div>
          ) : null}
          {users || locations ? (
            <p className="ms-muted ms-result-count">
              {filtered.length} {filtered.length === 1 ? "record" : "records"}
              {locations && branch ? ` · ${branch}` : ""}
            </p>
          ) : filter !== "All" ? (
            <Button variant="navigation" onClick={() => setFilter("All")}>
              Clear {filter} filter
            </Button>
          ) : null}
          {s.operationalLoadError ? (
            <Alert title="Records could not be refreshed" tone="watch">
              <p>{s.operationalLoadError}</p>
              <Button onClick={s.retryOperationalLoad}>Retry records</Button>
            </Alert>
          ) : !s.operationalHydrated && !s.isSyntheticDemo ? (
            <p role="status">Loading records…</p>
          ) : null}
          {filtered.length ? (
            <div className="ms-directory tf-directory-list">
              {filtered.slice(0, limit).map((row) => {
                const href = `${row.href}${row.href.includes("?") ? "&" : "?"}return=${encodeURIComponent(`/more/${kind}${q || filter !== "All" ? `?${new URLSearchParams({ ...(q ? { q } : {}), ...(filter !== "All" ? { filter } : {}) })}` : ""}`)}`;
                return users || locations ? (
                  <Row
                    key={row.id}
                    title={row.name}
                    meta={
                      <>
                        <span className="ms-row-type">{row.type}</span>
                        <span>{row.meta}</span>
                      </>
                    }
                    photo={
                      <span className="ms-row-icon" aria-hidden="true">
                        <DirectoryIcon kind={kind} />
                      </span>
                    }
                    href={href}
                  />
                ) : (
                  <DirectoryRecord
                    key={row.id}
                    name={row.name}
                    detail={[
                      ("directoryDetail" in row && row.directoryDetail) ||
                        row.type,
                      "code" in row && row.code,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    href={href}
                  />
                );
              })}
            </div>
          ) : (
            <Empty
              title={q || filter !== "All" ? "No matches" : "No records yet"}
            >
              {q || filter !== "All" ? (
                <>
                  <p>Try another search or clear the filters.</p>
                  <Button
                    onClick={() => {
                      setQ("");
                      setFilter("All");
                    }}
                  >
                    Clear filters
                  </Button>
                </>
              ) : canAdd ? (
                "Add the first contact to this directory."
              ) : (
                "Records will appear here when they are available to your role."
              )}
            </Empty>
          )}
          {filtered.length > limit ? (
            <Button onClick={() => setLimit((n) => n + 40)}>Show more</Button>
          ) : null}
          {adding && locations ? (
            <GodownEditor
              entity={s.activeEntityId}
              onClose={() => setAdding(false)}
              onSaved={s.retryOperationalLoad}
            />
          ) : adding ? (
            <ContactEditor kind={kind} onClose={() => setAdding(false)} />
          ) : null}
        </>
      )}
    </MasterSurface>
  );
}
function useReturnPath(fallback: string) {
  const [path, setPath] = useState(fallback);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("return");
    setPath(fallback);
    if (value) {
      try {
        const url = new URL(value, "https://threadflo.invalid");
        if (
          url.origin === "https://threadflo.invalid" &&
          /^\/more\/(suppliers|customers|karigars|staff|users|locations)$/.test(
            url.pathname,
          )
        )
          setPath(url.pathname + url.search);
      } catch {
        /* Ignore external/unrecognised return targets. */
      }
    }
  }, [fallback]);
  return path;
}

export function ContactMasterDetail({ id }: { id: string }) {
  const s = useOSStore(),
    access = useOSAccess(),
    [tab, setTab] = useState("Overview"),
    [editing, setEditing] = useState(false);
  const passport = s.customerPassports.find((c) => c.id === id),
    p = s.parties.find((p) => p.id === (passport?.customer_id || id));
  const kind = p ? partyKind(p) : "customers",
    back = useReturnPath(`/more/${kind}`);
  if (!p)
    return (
      <MasterSurface title="Contact" back={back}>
        <Empty title="Contact not found" />
      </MasterSurface>
    );
  if (!canReadMaster(access, kind))
    return (
      <MasterSurface title="Contact" back={back}>
        <Alert title="This contact is hidden for your role" tone="watch" />
      </MasterSurface>
    );
  const docs = recordDocuments(s).filter((d) => d.h.party === p.id),
    customer = kind === "customers",
    supplier = kind === "suppliers";
  const due = customer
    ? s.saleEntries
        .filter((r) => r.customer_id === p.id)
        .reduce((a, r) => a + Math.max(0, r.total - (r.payment_amount || 0)), 0)
    : s.purchases
        .filter((r) => r.supplier_id === p.id)
        .reduce((a, r) => a + r.total, 0);
  const canEdit = access.functionAccess.includes("manage_people"),
    canAct = access.functionAccess.includes(
      customer ? "sales_entry" : supplier ? "purchase_entry" : "job_issue",
    );
  const records = (
    <>
      {docs.length ? (
        <div className="tf-list ms-records">
          {docs.map((d) => (
            <Row
              key={d.id}
              title={`${d.h.vchr} · ${F[d.form].name}`}
              meta={String(d.h.date)}
              href={`/r/${encodeURIComponent(d.id)}`}
            />
          ))}
        </div>
      ) : (
        <Empty title="No records yet">
          Transactions linked to this contact will appear here.
        </Empty>
      )}
    </>
  );
  return (
    <MasterSurface
      title={titles[kind]}
      back={back}
      action={
        canEdit ? <Button onClick={() => setEditing(true)}>Edit</Button> : null
      }
      footer={
        <div className="ms-footer-actions">
          <Link className="tf-button" href={back}>
            {titles[kind]}
          </Link>
          {canAct ? (
            <Link
              className="tf-button tf-primary"
              href={`${customer ? "/sales/record-sale" : supplier ? "/purchase/purchase-entry" : "/production/job-issue"}?party=${encodeURIComponent(p.id)}`}
            >
              {customer ? "New sale" : supplier ? "New purchase" : "Issue job"}
            </Link>
          ) : null}
        </div>
      }
    >
      <MasterIdentity
        name={p.name}
        type={human(p.party_type)}
        icon={<DirectoryIcon kind={kind} />}
      >
        {p.location ? (
          <p className="ms-location">
            <MapPin size={14} />
            {p.location}
          </p>
        ) : null}
      </MasterIdentity>
      <MasterSummary
        items={[
          {
            label: customer
              ? "Balance due"
              : supplier
                ? "Purchases"
                : "Worker type",
            value: customer || supplier ? money(due) : human(p.party_type),
          },
          { label: "Saved vouchers", value: docs.length },
          { label: "Phone", value: p.phone ? "On file" : "Not set" },
        ]}
      />
      <MasterTabs
        tabs={["Overview", "Records", "Details"]}
        current={tab}
        onChange={setTab}
      />
      {supplier ? (
        <Link className="wf-people-record" href={`/more/parties/${id}/account`}>
          <span>
            <strong>Supplier account</strong>
            <small>Invoices, payments and supplier adjustments</small>
          </span>
          <img
            src="/approved/icons/people-chevron.svg"
            width="20"
            height="20"
            alt=""
          />
        </Link>
      ) : null}
      {tab === "Overview" ? (
        <div className="ms-columns">
          <MasterPanel
            title="Contact details"
            action={
              canEdit ? (
                <button className="tf-link" onClick={() => setEditing(true)}>
                  Edit
                </button>
              ) : null
            }
          >
            <MasterFacts
              rows={[
                ["Name", p.name],
                ["Phone", p.phone],
                ["City", p.location],
                ["GSTIN", p.gstin],
                ["Type", human(p.party_type)],
              ]}
            />
          </MasterPanel>
          <MasterPanel title="Notes">
            <p className="ms-note">{p.notes || "No notes added."}</p>
          </MasterPanel>
        </div>
      ) : tab === "Records" ? (
        <MasterPanel title="Linked transactions">{records}</MasterPanel>
      ) : (
        <MasterPanel title="Record details">
          <MasterFacts
            rows={[
              ["Contact ID", p.id],
              ["Supplier code", p.supplier_code],
              ["Payment terms", p.default_payment_terms],
              [
                "Created",
                p.created_at
                  ? new Date(p.created_at).toLocaleDateString("en-IN")
                  : null,
              ],
            ]}
          />
          <p className="ms-muted">
            Contact edits do not change the identity on existing transactions.
          </p>
        </MasterPanel>
      )}
      {editing ? (
        <ContactEditor
          party={p}
          kind={kind}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </MasterSurface>
  );
}

export function LocationMasterDetail({ id }: { id: string }) {
  const s = useOSStore(),
    access = useOSAccess(),
    [tab, setTab] = useState("Overview"),
    [q, setQ] = useState(""),
    [editing, setEditing] = useState(false),
    [freshLocation, setFreshLocation] = useState<InventoryLocation | null>(
      null,
    ),
    [detailError, setDetailError] = useState(""),
    [detailLoading, setDetailLoading] = useState(true),
    [detailAttempt, setDetailAttempt] = useState(0);
  const savedLocation = s.locations.find((l) => l.id === id),
    detailEntity = savedLocation?.company_entity_id || s.activeEntityId;
  useEffect(() => {
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError("");
    setFreshLocation(null);
    void fetch(
      `/api/workspace/locations?${new URLSearchParams({ entity: detailEntity, id })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Godown unavailable.");
        const row = body.locations?.[0];
        if (!row) throw Error("Godown not found.");
        if (!controller.signal.aborted) setFreshLocation(row);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setDetailError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [id, detailEntity, detailAttempt]);
  const back = useReturnPath("/more/locations"),
    location = freshLocation?.id === id ? freshLocation : undefined;
  const grant = location
    ? s.entityAccess.find(
        (a) =>
          a.user_id === s.activeUser.id &&
          a.company_entity_id === location.company_entity_id,
      )
    : null;
  const allowed =
    canReadMaster(access, "locations") &&
    location &&
    (location.company_entity_id === s.activeEntityId ||
      grant?.permissions.view === true) &&
    grant?.permissions.view !== false;
  if (!location)
    return (
      <MasterSurface title="Location" back={back}>
        {detailLoading ? (
          <p role="status">Loading godown…</p>
        ) : (
          <>
            <p role="alert">{detailError || "Godown unavailable."}</p>
            <Button onClick={() => setDetailAttempt((n) => n + 1)}>
              Retry
            </Button>
          </>
        )}
      </MasterSurface>
    );
  if (!allowed)
    return (
      <MasterSurface title="Location" back={back}>
        <Alert title="This location is hidden for your role" />
      </MasterSurface>
    );
  const units = s.inventoryUnits.filter(
      (u) => u.location_id === id && u.quantity > 0 && u.status === "in_stock",
    ),
    branch = s.companyEntities.find(
      (e) => e.id === location.company_entity_id,
    )?.name;
  const productsById = new Map(s.products.map((p) => [p.id, p]));
  const matchingUnits = units.filter((u) =>
    `${productsById.get(u.product_id)?.title || ""} ${u.sku}`
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  return (
    <MasterSurface
      title="Branches and locations"
      back={back}
      action={
        access.functionAccess.includes("manage_people") ? (
          <Button onClick={() => setEditing(true)}>Edit godown</Button>
        ) : null
      }
      footer={
        <div className="ms-footer-actions">
          <Link className="tf-button" href={back}>
            Locations
          </Link>
          {access.functionAccess.includes("godown_transfer") ? (
            <Link
              className="tf-button tf-primary"
              href="/production/godown-transfer"
            >
              Transfer stock
            </Link>
          ) : null}
        </div>
      }
    >
      <MasterIdentity
        name={location.name}
        type={human(location.location_type)}
        icon={<Building2 />}
      >
        <p className="ms-location">
          <MapPin size={14} />
          {branch || "Branch not set"}
        </p>
      </MasterIdentity>
      {editing ? (
        <GodownEditor
          id={id}
          entity={location.company_entity_id}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setDetailAttempt((n) => n + 1);
            s.retryOperationalLoad();
          }}
        />
      ) : null}
      <MasterSummary
        items={[
          { label: "Stock records", value: units.length },
          {
            label: "Products in stock",
            value: new Set(units.map((u) => u.product_id)).size,
          },
          { label: "Location type", value: human(location.location_type) },
        ]}
      />
      <MasterTabs
        tabs={["Overview", "Stock", "Details"]}
        current={tab}
        onChange={setTab}
      />
      {tab === "Stock" ? (
        <>
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder="Search stock at this location"
          />
          <MasterPanel title="In-stock records">
            {matchingUnits.map((u) => (
              <Row
                key={u.id}
                title={productsById.get(u.product_id)?.title || u.sku}
                meta={`${u.quantity} · in stock`}
                href={`/more/products/${encodeURIComponent(u.product_id)}`}
              />
            ))}
            {!matchingUnits.length ? (
              <Empty title={q ? "No matching stock" : "No in-stock records"}>
                {q
                  ? "Try another product name or code."
                  : "Stock is recorded through existing receipt and transfer workflows."}
              </Empty>
            ) : null}
          </MasterPanel>
        </>
      ) : (
        <MasterPanel
          title={tab === "Details" ? "Location details" : "Branch and location"}
        >
          <MasterFacts
            rows={[
              ["Location", location.name],
              ["Location note", location.location_note],
              ["Branch", branch],
              ["Type", human(location.location_type)],
              ...(tab === "Details"
                ? [["Location ID", location.id] as [string, string]]
                : []),
            ]}
          />
          <p className="ms-muted">
            Stock changes through existing receipt, transfer and sale workflows.
            This view does not move inventory.
          </p>
        </MasterPanel>
      )}
    </MasterSurface>
  );
}

const permissionFields: [string, FunctionKey][] = [
  ["Purchase entry", "purchase_entry"],
  ["Job issue", "job_issue"],
  ["Job receive", "job_receive"],
  ["Godown transfer", "godown_transfer"],
  ["Sale invoice", "sales_entry"],
  ["Edit confirmed records", "override_records"],
  ["Intelligence", "view_analytics"],
  ["Edit masters", "item_master_edit"],
  ["Users and permissions", "manage_permissions"],
];
function PermissionsEditor({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const s = useOSStore(),
    person = s.personForUser(id);
  const [functions, setFunctions] = useState<FunctionKey[]>(
      person
        ? getFunctionAccessForPerson(
            person,
            s.entityAccess.find(
              (a) =>
                a.user_id === id && a.company_entity_id === s.activeEntityId,
            ),
          )
        : [],
    ),
    [error, setError] = useState("");
  return (
    <Sheet title="Edit permissions" onClose={onClose}>
      <div className="ms-editor">
        <p className="ms-muted">
          Existing permission rules apply. Other role settings remain unchanged.
        </p>
        <div className="tf-fields">
          {permissionFields.map(([label, key]) => (
            <Field
              key={key}
              label={label}
              value={functions.includes(key)}
              type="toggle"
              onChange={(v) =>
                setFunctions((current) =>
                  v
                    ? Array.from(new Set([...current, key]))
                    : current.filter((f) => f !== key),
                )
              }
            />
          ))}
        </div>
        {error ? <Alert title={error} tone="urgent" /> : null}
        <div className="ms-editor-actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              if (
                person &&
                s.updatePersonAccess(person.id, { function_access: functions })
              )
                onClose();
              else
                setError(
                  "Permissions were not updated. Check your access and try again.",
                );
            }}
          >
            Save permissions
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
export function UserMasterDetail({ id }: { id: string }) {
  const s = useOSStore(),
    access = useOSAccess(),
    [tab, setTab] = useState("Overview"),
    [editing, setEditing] = useState(false),
    back = useReturnPath("/more/staff");
  const user = s.users.find((u) => u.id === id),
    person = s.personForUser(id),
    canManage = access.functionAccess.includes("manage_permissions");
  if (!canManage)
    return (
      <MasterSurface title="Staff" back={back}>
        <Alert title="This person is hidden for your role" />
      </MasterSurface>
    );
  if (!user)
    return (
      <MasterSurface title="Staff" back={back}>
        <Empty title="User not found" />
      </MasterSurface>
    );
  const branch = s.companyEntities.find(
    (e) => e.id === user.default_company_entity_id,
  )?.name;
  const functions = person
    ? getFunctionAccessForPerson(
        person,
        s.entityAccess.find(
          (a) => a.user_id === id && a.company_entity_id === s.activeEntityId,
        ),
      )
    : [];
  return (
    <MasterSurface
      title="Staff and access"
      back={back}
      action={
        canManage && person ? (
          <Button onClick={() => setEditing(true)}>Edit access</Button>
        ) : null
      }
      footer={
        <Link className="tf-button" href={back}>
          Back to directory
        </Link>
      }
    >
      <MasterIdentity name={user.name} type={human(user.role)} icon={<Users />}>
        <p className="ms-location">{branch || "Branch not set"}</p>
      </MasterIdentity>
      <MasterSummary
        items={[
          { label: "Role", value: human(user.role) },
          { label: "Default branch", value: branch || "Not set" },
          { label: "Phone", value: user.phone ? "On file" : "Not set" },
        ]}
      />
      <MasterTabs
        tabs={
          canManage
            ? ["Overview", "Permissions", "Details"]
            : ["Overview", "Details"]
        }
        current={tab}
        onChange={setTab}
      />
      {tab === "Permissions" && canManage ? (
        <MasterPanel title="Forms and information">
          {person ? (
            <MasterFacts
              rows={permissionFields.map(([label, key]) => [
                label,
                <span
                  key={key}
                  className={
                    functions.includes(key) ? "ms-allowed" : "ms-muted"
                  }
                >
                  {functions.includes(key) ? "Allowed" : "Not allowed"}
                </span>,
              ])}
            />
          ) : (
            <Empty title="No permission profile linked" />
          )}
        </MasterPanel>
      ) : (
        <MasterPanel
          title={tab === "Details" ? "Record details" : "Contact details"}
        >
          <MasterFacts
            rows={
              tab === "Details"
                ? [
                    ["User ID", user.id],
                    [
                      "Created",
                      new Date(user.created_at).toLocaleDateString("en-IN"),
                    ],
                    ["Default branch", branch],
                  ]
                : [
                    ["Name", user.name],
                    ["Email", user.email],
                    ["Phone", user.phone],
                    ["Role", human(user.role)],
                    ["Branch", branch],
                  ]
            }
          />
        </MasterPanel>
      )}
      {editing ? (
        <PermissionsEditor id={id} onClose={() => setEditing(false)} />
      ) : null}
    </MasterSurface>
  );
}
