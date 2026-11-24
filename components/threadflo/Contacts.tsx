"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import type { ExternalParty } from "@/lib/os-types";
import type { Job } from "@/lib/production/workspace";
import { contactGstStatus } from "@/lib/threadflo/contact-gst";
import { gstStates } from "@/lib/tax/states";
import { safeMoreReturn } from "@/lib/threadflo/more-stock";
import { MoreDisclosure, MoreSurface } from "./MoreSurface";
import { ContactEditor } from "./ContactEditor";
import { Button, SearchInput, money } from "./ui";
const recordedCode = (party: ExternalParty) =>
  party.supplier_code || String(party.metadata?.supplier_code || "");
const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
export function Contacts({ kind }: { kind: "suppliers" | "karigars" }) {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedContacts
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}:${kind}`}
      kind={kind}
      entity={entity}
    />
  );
}
function ScopedContacts({
  kind,
  entity,
}: {
  kind: "suppliers" | "karigars";
  entity: string;
}) {
  const params = useSearchParams(),
    [query, setQuery] = useState(params.get("q") || ""),
    [rows, setRows] = useState<ExternalParty[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [canWrite, setCanWrite] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void fetch(
        `/api/workspace/contacts?${new URLSearchParams({ entity, kind, q: query, offset: String(offset) })}`,
        { cache: "no-store", signal: controller.signal },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok) throw Error(body.error || "Contacts unavailable.");
          if (!controller.signal.aborted) {
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.rows.filter(
                      (row: ExternalParty) =>
                        !old.some((prior) => prior.id === row.id),
                    ),
                  ]
                : body.rows,
            );
            setNext(body.next ?? null);
            setCanWrite(Boolean(body.canWrite));
          }
        })
        .catch((reason) => {
          if (!controller.signal.aborted) setError(reason.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [kind, entity, query, offset, attempt]);
  const context = `/more/${kind}${query ? `?${new URLSearchParams({ q: query })}` : ""}`;
  return (
    <MoreSurface
      title={kind === "suppliers" ? "Suppliers" : "Job workers"}
      node={kind === "suppliers" ? "2655:6811" : "2642:6365"}
      action={
        canWrite ? (
          <Button variant="primary" onClick={() => setAdding(true)}>
            + New
          </Button>
        ) : null
      }
    >
      <SearchInput
        value={query}
        onChange={(value) => {
          setQuery(value);
          setRows([]);
          setOffset(0);
          setNext(null);
          const url = new URL(window.location.href);
          if (value) url.searchParams.set("q", value);
          else url.searchParams.delete("q");
          window.history.replaceState(
            window.history.state,
            "",
            url.pathname + url.search,
          );
        }}
        placeholder="Search name, phone or code"
      />
      {loading ? <p role="status">Loading contacts…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry contacts
          </Button>
        </p>
      ) : null}
      <div>
        {!error
          ? rows.map((party) => (
              <Link
                className="more-person-row"
                key={party.id}
                href={`/more/parties/${party.id}?return=${encodeURIComponent(context)}`}
              >
                <span className="wf-initials">{initials(party.name)}</span>
                <span>
                  <strong>{party.name}</strong>
                  <small>
                    {kind === "suppliers"
                      ? [
                          gstStates[String(party.metadata?.stateCode || "")] ||
                            party.location,
                          recordedCode(party),
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : [
                          party.metadata?.workerType,
                          Array.isArray(party.metadata?.workTypes)
                            ? party.metadata.workTypes.join(", ")
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                  </small>
                </span>
                <span aria-hidden="true">›</span>
              </Link>
            ))
          : null}
      </div>
      {!loading && !error && !rows.length ? (
        <p>{query ? "No matching contacts." : "No contacts yet."}</p>
      ) : null}
      {next !== null && !error ? (
        <Button disabled={loading} onClick={() => setOffset(next)}>
          Load more contacts
        </Button>
      ) : null}
      {adding ? (
        <ContactEditor
          kind={kind}
          onClose={() => {
            setAdding(false);
            setOffset(0);
            setAttempt((n) => n + 1);
          }}
        />
      ) : null}
    </MoreSurface>
  );
}
type AccountEntry = {
  key: string;
  kind: string;
  invoice_id: string;
  reference: string;
  date: string;
  amount: number;
};
type WorkerRecord = {
  id: string;
  kind: string;
  reference: string;
  at: string;
  lines: unknown;
  href: string;
};
type WorkerData = {
  jobs: Job[];
  nextCursor: string | null;
  account: {
    recognised: number;
    paid: number;
    due: number;
    unknown: number;
  } | null;
};
export function ContactDetails({ id }: { id: string }) {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedContactDetails
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}:${id}`}
      id={id}
      entity={entity}
    />
  );
}
function ScopedContactDetails({ id, entity }: { id: string; entity: string }) {
  const auth = useAuth(),
    params = useSearchParams(),
    [party, setParty] = useState<ExternalParty | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [editing, setEditing] = useState(false),
    [pane, setPane] = useState<"details" | "purchases" | "work" | "charges">(
      () =>
        ["purchases", "work", "charges"].includes(params.get("view") || "")
          ? (params.get("view") as "purchases" | "work" | "charges")
          : "details",
    ),
    [tax, setTax] = useState(false),
    [account, setAccount] = useState<{
      summary: { balanceDue: number };
      entries: AccountEntry[];
      next: number | null;
    } | null>(null),
    [accountError, setAccountError] = useState(""),
    [accountLoading, setAccountLoading] = useState(false),
    [offset, setOffset] = useState(0),
    [workers, setWorkers] = useState<WorkerData | null>(null),
    [workerOffset, setWorkerOffset] = useState(0),
    [workerError, setWorkerError] = useState(""),
    [workerLoading, setWorkerLoading] = useState(false),
    [historyRows, setHistoryRows] = useState<WorkerRecord[]>([]),
    [historyOffset, setHistoryOffset] = useState(0),
    [historyNext, setHistoryNext] = useState<number | null>(null);
  const supplier =
      party && ["supplier", "manufacturer"].includes(party.party_type),
    customer = party?.party_type === "customer",
    kind = supplier ? "suppliers" : customer ? "customers" : "karigars",
    back = safeMoreReturn(params.get("return"), `/more/${kind}`),
    canEdit = ["owner", "admin", "manager"].includes(auth.user?.role || "");
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/workspace/contacts?${new URLSearchParams({ entity, id })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Contact unavailable.");
        if (!controller.signal.aborted) setParty(body);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, attempt]);
  useEffect(() => {
    if (!entity || !supplier) return;
    const controller = new AbortController();
    setAccountLoading(true);
    setAccountError("");
    void fetch(
      `/api/workspace/party-account?${new URLSearchParams({ entity, party: id, kind: "supplier", offset: String(offset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Account unavailable.");
        if (!controller.signal.aborted)
          setAccount((old) =>
            offset && old
              ? {
                  ...body,
                  entries: [
                    ...old.entries,
                    ...body.entries.filter(
                      (row: AccountEntry) =>
                        !old.entries.some((prior) => prior.key === row.key),
                    ),
                  ],
                }
              : body,
          );
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setAccountError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAccountLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, supplier, offset, attempt]);
  useEffect(() => {
    if (!entity || !party || supplier || customer || pane !== "charges") return;
    const controller = new AbortController();
    setWorkerLoading(true);
    setWorkerError("");
    void fetch(
      `/api/production/home?${new URLSearchParams({ entity, view: "workers", worker: id, filter: "All", cursor: String(workerOffset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Worker records unavailable.");
        if (!controller.signal.aborted)
          setWorkers((old) =>
            workerOffset && old
              ? {
                  ...body,
                  jobs: [
                    ...old.jobs,
                    ...body.jobs.filter(
                      (row: Job) =>
                        !old.jobs.some((prior) => prior.id === row.id),
                    ),
                  ],
                }
              : body,
          );
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setWorkerError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setWorkerLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, party, supplier, customer, pane, workerOffset, attempt]);
  useEffect(() => {
    if (!entity || !party || supplier || customer || pane !== "work") return;
    const controller = new AbortController();
    setWorkerLoading(true);
    setWorkerError("");
    void fetch(
      `/api/workspace/worker-records?${new URLSearchParams({ entity, worker: id, offset: String(historyOffset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Worker records unavailable.");
        if (!controller.signal.aborted) {
          setHistoryRows((old) =>
            historyOffset
              ? [
                  ...old,
                  ...body.rows.filter(
                    (row: WorkerRecord) =>
                      !old.some((prior) => prior.id === row.id),
                  ),
                ]
              : body.rows,
          );
          setHistoryNext(body.next ?? null);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setWorkerError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setWorkerLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, party, supplier, customer, pane, historyOffset, attempt]);
  const paneReturn = `/more/parties/${id}?${new URLSearchParams({ view: pane, return: back })}`;
  function selectPane(value: "details" | "purchases" | "work" | "charges") {
    setPane(value);
    const url = new URL(window.location.href);
    if (value === "details") url.searchParams.delete("view");
    else url.searchParams.set("view", value);
    window.history.replaceState(
      window.history.state,
      "",
      url.pathname + url.search,
    );
  }
  const fact = (label: string, value: string) => (
    <div className="more-fact">
      <span>{label}</span>
      <strong>{value || "Not set"}</strong>
    </div>
  );
  const title =
    pane === "purchases"
      ? "Purchases"
      : pane === "work"
        ? "Work history"
        : pane === "charges"
          ? "Charges & payments"
          : supplier
            ? "Supplier details"
            : customer
              ? "Customer details"
              : "Job worker details";
  return (
    <MoreSurface
      title={title}
      back={back}
      onBack={pane !== "details" ? () => selectPane("details") : undefined}
      node={supplier ? "2658:6846" : "2645:6400"}
      action={
        party && canEdit ? (
          <Button onClick={() => setEditing(true)}>Edit</Button>
        ) : null
      }
    >
      {loading ? <p role="status">Loading contact…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry contact
          </Button>
        </p>
      ) : null}
      {party && !error ? (
        <>
          <div className="more-identity">
            <span className="wf-initials">{initials(party.name)}</span>
            <span>
              <h2>{party.name}</h2>
              <small>
                {recordedCode(party) ||
                  String(
                    party.metadata?.workerType ||
                      party.party_type.replaceAll("_", " "),
                  )}
              </small>
            </span>
          </div>
          {pane === "details" ? (
            <>
              {fact("Phone", party.phone || "")}
              {supplier
                ? fact(
                    "State",
                    gstStates[String(party.metadata?.stateCode || "")] ||
                      party.location ||
                      "",
                  )
                : fact(
                    "Work types",
                    Array.isArray(party.metadata?.workTypes)
                      ? party.metadata.workTypes.join(", ")
                      : "",
                  )}
              <div>
                {supplier ? (
                  <>
                    <button
                      className="more-menu-row"
                      onClick={() => selectPane("purchases")}
                    >
                      <span>
                        <strong>Purchases</strong>
                        <small>Original posted purchases</small>
                      </span>
                      <span aria-hidden="true">›</span>
                    </button>
                    <Link
                      className="more-menu-row"
                      href={`/more/parties/${id}/account`}
                    >
                      <span>
                        <strong>Supplier account</strong>
                        <small>
                          {accountError
                            ? "Account restricted or unavailable"
                            : accountLoading
                              ? "Checking balance…"
                              : account
                                ? `${money(account.summary.balanceDue)} due`
                                : "Balance not confirmed"}
                        </small>
                      </span>
                      <span aria-hidden="true">›</span>
                    </Link>
                    <MoreDisclosure
                      title="Tax details"
                      description={
                        contactGstStatus(party.metadata) === "Registered"
                          ? "Not verified"
                          : contactGstStatus(party.metadata)
                      }
                      open={tax}
                      onToggle={() => setTax((value) => !value)}
                    >
                      {fact("GST status", contactGstStatus(party.metadata))}
                      {party.gstin &&
                      contactGstStatus(party.metadata) === "Registered" ? (
                        <>
                          {fact("GSTIN", party.gstin)}
                          <p className="more-caption">
                            GSTIN verification: Not verified
                          </p>
                        </>
                      ) : null}
                    </MoreDisclosure>
                  </>
                ) : customer ? (
                  <Link
                    className="more-menu-row"
                    href={`/more/customers/${id}`}
                  >
                    <strong>Open customer record</strong>
                    <span aria-hidden="true">›</span>
                  </Link>
                ) : (
                  <>
                    <button
                      className="more-menu-row"
                      onClick={() => selectPane("work")}
                    >
                      <span>
                        <strong>Work history</strong>
                        <small>Linked issues and receipts</small>
                      </span>
                      <span aria-hidden="true">›</span>
                    </button>
                    <button
                      className="more-menu-row"
                      onClick={() => selectPane("charges")}
                    >
                      <span>
                        <strong>Charges & payments</strong>
                        <small>
                          Approved work charges and recorded payments
                        </small>
                      </span>
                      <span aria-hidden="true">›</span>
                    </button>
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              {pane === "purchases" ? (
                <>
                  {accountLoading ? (
                    <p role="status">Loading purchases…</p>
                  ) : null}
                  {accountError ? (
                    <p role="alert">
                      {accountError}
                      <Button onClick={() => setAttempt((n) => n + 1)}>
                        Retry purchases
                      </Button>
                    </p>
                  ) : null}
                  {!accountError
                    ? account?.entries
                        .filter((entry) => entry.kind === "purchase")
                        .map((entry) => (
                          <Link
                            className="more-record-row"
                            key={entry.key}
                            href={`/r/${entry.invoice_id}?return=${encodeURIComponent(paneReturn)}`}
                          >
                            <span>
                              <strong>{entry.reference}</strong>
                              <small>
                                {entry.date} · {money(entry.amount)}
                              </small>
                            </span>
                            <span aria-hidden="true">›</span>
                          </Link>
                        ))
                    : null}
                  {account?.next !== null && account?.next !== undefined ? (
                    <Button
                      disabled={accountLoading}
                      onClick={() => setOffset(account.next!)}
                    >
                      Load earlier purchases
                    </Button>
                  ) : !accountLoading &&
                    !accountError &&
                    !account?.entries.some((row) => row.kind === "purchase") ? (
                    <p>No recorded purchases.</p>
                  ) : null}
                </>
              ) : (
                <>
                  {workerLoading ? (
                    <p role="status">Loading linked work…</p>
                  ) : null}
                  {workerError ? (
                    <p role="alert">
                      {workerError}
                      <Button onClick={() => setAttempt((n) => n + 1)}>
                        Retry worker records
                      </Button>
                    </p>
                  ) : null}
                  {pane === "charges" && workers?.account && !workerError ? (
                    <>
                      {fact(
                        "Recognised charges",
                        money(workers.account.recognised),
                      )}
                      {fact("Payments recorded", money(workers.account.paid))}
                      {fact("Amount due", money(workers.account.due))}
                      {workers.account.unknown ? (
                        <p>
                          {workers.account.unknown} jobs have charges not yet
                          confirmed.
                        </p>
                      ) : null}
                      <Link
                        className="more-menu-row"
                        href={`/production?worker=${id}`}
                      >
                        <span>
                          <strong>Record payment</strong>
                          <small>Open the original job ledger</small>
                        </span>
                        <span aria-hidden="true">›</span>
                      </Link>
                    </>
                  ) : null}
                  {pane === "work" && !workerError
                    ? historyRows.map((row) => (
                        <Link
                          className="more-record-row"
                          key={row.id}
                          href={`${row.href}${row.href.includes("?") ? "&" : "?"}return=${encodeURIComponent(paneReturn)}`}
                        >
                          <span>
                            <strong>
                              {row.reference} ·{" "}
                              {row.kind === "issue" ? "Issue" : "Receipt"}
                            </strong>
                            <small>
                              {new Date(row.at).toLocaleDateString("en-IN", {
                                day: "numeric",
                                month: "short",
                              })}
                            </small>
                          </span>
                          <span aria-hidden="true">›</span>
                        </Link>
                      ))
                    : null}
                  {pane === "work" && historyNext !== null ? (
                    <Button
                      disabled={workerLoading}
                      onClick={() => setHistoryOffset(historyNext)}
                    >
                      Load earlier work
                    </Button>
                  ) : pane === "work" &&
                    !workerLoading &&
                    !workerError &&
                    !historyRows.length ? (
                    <p>No issues or receipts linked to this worker.</p>
                  ) : null}
                  {pane === "charges" && !workerError
                    ? workers?.jobs
                        .filter((job) => job.status !== "draft")
                        .map((job) => (
                          <Link
                            className="more-record-row"
                            key={job.id}
                            href={`/production?job=${job.id}`}
                          >
                            <span>
                              <strong>
                                {job.reference} · {job.process}
                              </strong>
                              <small>
                                {job.status} · {job.createdAt.slice(0, 10)}
                              </small>
                            </span>
                            <span aria-hidden="true">›</span>
                          </Link>
                        ))
                    : null}
                  {pane === "charges" && workers?.nextCursor ? (
                    <Button
                      disabled={workerLoading}
                      onClick={() =>
                        setWorkerOffset(Number(workers.nextCursor))
                      }
                    >
                      Load earlier jobs
                    </Button>
                  ) : pane === "charges" &&
                    !workerLoading &&
                    !workerError &&
                    workers &&
                    !workers.jobs.length ? (
                    <p>No work history linked to this worker.</p>
                  ) : null}
                </>
              )}
            </>
          )}
          {party.notes ? fact("Notes", party.notes) : null}
          {editing ? (
            <ContactEditor
              party={party}
              kind={kind}
              onClose={() => {
                setEditing(false);
                setAttempt((n) => n + 1);
              }}
            />
          ) : null}
        </>
      ) : null}
    </MoreSurface>
  );
}
