"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import type { ExternalParty } from "@/lib/os-types";
import type { Job } from "@/lib/production/workspace";
import { contactGstStatus } from "@/lib/threadflo/contact-gst";
import { gstStates } from "@/lib/tax/states";
import { safeMoreReturn } from "@/lib/threadflo/more-stock";
import { MoreSurface } from "./MoreSurface";
import { ContactEditor } from "./ContactEditor";
import {
  Button,
  DirectoryRecord,
  IconButton,
  NewAction,
  SearchInput,
  money,
} from "./ui";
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
  const router = useRouter();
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
  function changeQuery(value: string) {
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
  }
  const context = `/more/${kind}${query ? `?${new URLSearchParams({ q: query })}` : ""}`;
  return (
    <MoreSurface
      title={kind === "suppliers" ? "Suppliers" : query ? "Workers" : "Job workers"}
      node={kind === "suppliers" ? "2655:6811" : query ? "2965:35549" : "2642:6365"}
      action={canWrite ? <NewAction onClick={() => setAdding(true)} /> : null}
    >
      <div className="more-contact-search">
        <SearchInput
          onChange={changeQuery}
          value={query}

          placeholder="Search name, phone or code"
        />
        {query && (
          <IconButton
            icon="return-close"
            surface="inset"
            label="Clear search"
            onClick={() => changeQuery("")}
          />
        )}
      </div>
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
              <DirectoryRecord
                key={party.id}
                name={party.name}
                href={`/more/parties/${party.id}?return=${encodeURIComponent(context)}`}
                detail={
                  kind === "suppliers"
                    ? [
                        gstStates[String(party.metadata?.stateCode || "")] ||
                          party.location,
                        recordedCode(party),
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : [
                        Array.isArray(party.metadata?.workTypes)
                          ? party.metadata.workTypes.join(", ")
                          : "",
                        recordedCode(party),
                      ]
                        .filter(Boolean)
                        .join(" · ")
                }
              />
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
          onSaved={(party) => {
            setAdding(false);
            router.push(
              `/more/parties/${party.id}?return=${encodeURIComponent(context)}${kind === "karigars" ? "&created=1" : ""}`,
            );
          }}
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
function workDescription(lines: unknown) {
  if (!Array.isArray(lines)) return "";
  return lines
    .slice(0, 3)
    .flatMap((line: unknown) => {
      if (!line || typeof line !== "object") return [];
      const row = line as Record<string, unknown>;
      const name =
        typeof row.name === "string"
          ? row.name
          : typeof row.description === "string"
            ? row.description
            : "";
      const quantity =
        typeof row.quantity === "number" && Number.isFinite(row.quantity)
          ? row.quantity
          : null;
      const unit = typeof row.unit === "string" ? row.unit : "";
      return (
        [name, quantity === null ? "" : `${quantity}${unit ? ` ${unit}` : ""}`]
          .filter(Boolean)
          .join(" · ") || []
      );
    })
    .join(" / ");
}
type WorkerData = {
  jobs: Job[];
  directoryAvailable?: boolean;
  directoryWorkers?: { id: string; activeCount: number }[];
  legacy?: unknown[];
  total?: number;
  draftCount?: number;
  completedTotal?: number;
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
    [pane, setPane] = useState<
      "details" | "purchases" | "work" | "charges" | "tax"
    >(() =>
      ["purchases", "work", "charges", "tax"].includes(params.get("view") || "")
        ? (params.get("view") as "purchases" | "work" | "charges" | "tax")
        : "details",
    ),
    [account, setAccount] = useState<{
      summary: Record<string, number>;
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
    [historyLoaded, setHistoryLoaded] = useState(false),
    [historyLoading, setHistoryLoading] = useState(false),
    [historyError, setHistoryError] = useState(""),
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
    if (
      !entity ||
      !party ||
      supplier ||
      customer ||
      !["details", "charges"].includes(pane)
    )
      return;
    const controller = new AbortController();
    setWorkerLoading(true);
    setWorkerError("");
    void fetch(
      `/api/production/home?${new URLSearchParams({ entity, view: "workers", worker: id, filter: pane === "details" ? "Completed" : "All", cursor: String(pane === "details" ? 0 : workerOffset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Worker records unavailable.");
        if (pane === "details" && body.directoryAvailable && Number.isSafeInteger(body.total))
          body.completedTotal = body.total;
        if (!controller.signal.aborted)
          setWorkers((old) =>
            pane === "charges" && workerOffset && old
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
    if (
      !entity ||
      !party ||
      supplier ||
      customer ||
      !["details", "work"].includes(pane)
    )
      return;
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError("");
    setHistoryLoaded(false);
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
          setHistoryLoaded(true);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setHistoryError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [entity, id, party, supplier, customer, pane, historyOffset, attempt]);
  const paneLoading = pane === "work" ? historyLoading : workerLoading,
    paneError = pane === "work" ? historyError : workerError;
  const paneReturn = `/more/parties/${id}?${new URLSearchParams({ view: pane, return: back })}`;
  function selectPane(
    value: "details" | "purchases" | "work" | "charges" | "tax",
  ) {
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
  const worker = Boolean(party && !supplier && !customer);
  const workshop = party?.metadata?.workerType === "Workshop";
  const noWork = historyLoaded &&
    !historyLoading &&
    !historyError &&
    !workerLoading &&
    !workerError &&
    !historyRows.length &&
    historyNext === null &&
    workers?.jobs.length === 0 &&
    !workers.legacy?.length &&
    !workers.draftCount &&
    !workers.directoryWorkers?.some(row => row.id === id && row.activeCount > 0) &&
    workers.nextCursor === null &&
    workers.account &&
    [
      workers.account.recognised,
      workers.account.paid,
      workers.account.due,
      workers.account.unknown,
    ].every((value) => value === 0);
  const createdWorker = worker && noWork && params.get("created") === "1";
  const closedCount = !workerLoading && !workerError ? workers?.completedTotal : undefined;
  const title =
    pane === "tax"
      ? "Tax details"
      : pane === "purchases"
        ? "Purchases"
        : pane === "work"
          ? "Work history"
          : pane === "charges"
            ? "Charges & payments"
            : supplier
              ? "Supplier details"
              : customer
                ? "Customer details"
                : noWork && !createdWorker ? "Worker details" : "Job worker details";
  return (
    <MoreSurface
      title={title}
      back={back}
      onBack={pane !== "details" ? () => selectPane("details") : undefined}
      node={
        pane === "tax"
          ? contactGstStatus(party?.metadata) === "Registered" ? "2965:35031" : "2658:6879"
          : pane === "work"
            ? "2645:6413"
            : supplier
              ? "2658:6846"
              : worker && pane === "details" ? (createdWorker ? "2965:34882" : noWork ? (workshop ? "2965:35569" : "2965:35558") : "2965:34809") : "2645:6400"
      }
      action={
        party && canEdit && pane === "details" ? (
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
          <div
            className={
              supplier
                ? "more-identity more-supplier-identity"
                : worker && pane === "details" ? "more-identity more-worker-identity" : "more-identity"
            }
          >
            <span className="wf-initials">{worker && !/\s/.test(party.name.trim()) ? party.name.slice(0,2).toUpperCase() : initials(party.name)}</span>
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
          {pane === "tax" ? (
            <>
              {fact(
                "State",
                gstStates[String(party.metadata?.stateCode || "")] ||
                  party.location ||
                  "",
              )}
              {contactGstStatus(party.metadata) === "Registered" ? <>
                {party.gstin ? <details className="more-tax-registration-number"><summary className="more-fact"><span>GSTIN</span><strong>On file</strong></summary><p>{party.gstin}</p></details> : fact("GSTIN","Not recorded")}
                {fact("Verification","Not verified")}
              </> : fact("GST status", contactGstStatus(party.metadata))}

            </>
          ) : null}
          {pane === "details" ? (
            <>
              {supplier
                ? party.phone
                  ? fact(
                      "Phone",
                      "•••• " + party.phone.replace(/\D/g, "").slice(-4),
                    )
                  : null
                : worker && party.phone ? <div className="more-fact"><span>Phone</span><a href={"tel:" + party.phone.replace(/[^+\d]/g,"")} aria-label={"Call " + party.name}>{workshop && !createdWorker ? "On file" : "•••• " + party.phone.replace(/\D/g,"").slice(-4)}</a></div> : fact("Phone", party.phone || "")}
              {!supplier && !customer
                ? fact("Type", String(party.metadata?.workerType || ""))
                : null}
              {supplier
                ? fact(
                    "State",
                    gstStates[String(party.metadata?.stateCode || "")] ||
                      party.location ||
                      "",
                  )
                : fact(
                    worker && !createdWorker ? "Work type" : "Work types",
                    Array.isArray(party.metadata?.workTypes)
                      ? party.metadata.workTypes.join(", ")
                      : "",
                  )}
              {party.notes ? fact("Contact note", party.notes) : null}
              <div>
                {supplier ? (
                  account?.summary.invoices === 0 &&
                  !accountLoading &&
                  !accountError &&
                  !account.entries.length &&
                  account.next === null &&
                  [
                    "balanceDue",
                    "purchases",
                    "payments",
                    "creditsApplied",
                    "supplierCredit",
                  ].every((key) => account.summary[key] === 0) ? (
                    <>
                      {fact(
                        "GST registration",
                        contactGstStatus(party.metadata),
                      )}
                      {contactGstStatus(party.metadata) === "Registered" ? (
                        <>
                          {fact("GSTIN", party.gstin || "")}
                          <p className="more-caption">
                            GSTIN verification: Not verified
                          </p>
                          <DirectoryRecord name="Tax details" detail="View registration" onClick={() => selectPane("tax")} />
                        </>
                      ) : null}
                      <p className="more-caption">No purchases recorded</p>
                    </>
                  ) : (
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
                      <button
                        className="more-menu-row"
                        onClick={() => selectPane("tax")}
                      >
                        <span>
                          <strong>Tax details</strong>
                          <small>
                            {contactGstStatus(party.metadata) === "Registered"
                              ? "Not verified"
                              : contactGstStatus(party.metadata)}
                          </small>
                        </span>
                        <span aria-hidden="true">›</span>
                      </button>
                    </>
                  )
                ) : customer ? (
                  <Link
                    className="more-menu-row"
                    href={`/more/customers/${id}`}
                  >
                    <strong>Open customer record</strong>
                    <span aria-hidden="true">›</span>
                  </Link>
                ) : noWork ? (
                  !createdWorker && <p className="more-worker-status">No work assigned</p>
                ) : (
                  <>
                    <button
                      className="more-menu-row"
                      onClick={() => selectPane("work")}
                    >
                      <span>
                        <strong>Work history</strong>
                        <small>{closedCount ? closedCount + (closedCount === 1 ? " completed job" : " completed jobs") : "Linked issues and receipts"}</small>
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
                  {paneLoading ? (
                    <p role="status">Loading linked work…</p>
                  ) : null}
                  {paneError ? (
                    <p role="alert">
                      {paneError}
                      <Button onClick={() => setAttempt((n) => n + 1)}>
                        Retry worker records
                      </Button>
                    </p>
                  ) : null}
                  {pane === "charges" && workers?.account && !paneError ? (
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
                  {pane === "work" && !paneError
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
                            {workDescription(row.lines) ? (
                              <small>{workDescription(row.lines)}</small>
                            ) : null}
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
                      disabled={paneLoading}
                      onClick={() => setHistoryOffset(historyNext)}
                    >
                      Load earlier work
                    </Button>
                  ) : pane === "work" &&
                    historyLoaded &&
                    !paneLoading &&
                    !paneError &&
                    !historyRows.length ? (
                    <p>No issues or receipts linked to this worker.</p>
                  ) : null}
                  {pane === "charges" && !paneError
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
                      disabled={paneLoading}
                      onClick={() =>
                        setWorkerOffset(Number(workers.nextCursor))
                      }
                    >
                      Load earlier jobs
                    </Button>
                  ) : pane === "charges" &&
                    !paneLoading &&
                    !paneError &&
                    workers &&
                    !workers.jobs.length ? (
                    <p>No linked job entries listed.</p>
                  ) : null}
                </>
              )}
            </>
          )}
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
