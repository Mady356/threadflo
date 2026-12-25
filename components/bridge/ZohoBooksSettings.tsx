"use client";
import { useCallback, useEffect, useState } from "react";
import { MoreSurface } from "@/components/threadflo/MoreSurface";
import {
  Badge,
  Button,
  DirectoryRecord,
  Field,
  Screen,
  money,
} from "@/components/threadflo/ui";
import { ZOHO_REGIONS } from "@/lib/integrations/accounting/providers/zoho-books/config";
import { ZohoDeviceAccess } from "./ZohoDeviceAccess";
import "./zoho.css";
type State = {
  configured: boolean;
  writesLocked?: boolean;
  setupRequired: boolean;
  connection: null | {
    id: string;
    status: string;
    organizationId: string | null;
    organizationName: string | null;
  };
  settings: null | { company_entity_id: string; enabled: boolean };
  branches: Array<{ id: string; name: string }>;
  jobs: Array<{
    id: string;
    kind: string;
    record_id: string;
    created_at?: string;
    status: string;
    error: string | null;
  }>;
  links: Array<{
    local_entity_type: string;
    local_entity_id: string;
    remote_entity_id: string;
  }>;
  mappings: Array<{
    mapping_kind: string;
    local_key: string;
    remote_id: string;
    remote_label: string | null;
  }>;
  receipts: Array<{
    id: string;
    payment_id: string;
    invoice_id: string;
    amount: number;
    status: string;
    error: string | null;
  }>;
};
async function json(url: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    signal,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok)
    throw Error(data.error || "Zoho Books is temporarily unavailable");
  return data;
}
const label = (row: Record<string, any>) =>
  row.invoice_number ||
  row.bill_number ||
  row.name ||
  row.contact_name ||
  row.item_name ||
  row.account_name ||
  row.tax_name ||
  row.tax_group_name ||
  row.payment_number ||
  row.payment_id ||
  row.id;
const identity = (row: Record<string, any>) =>
  row.invoice_id ||
  row.bill_id ||
  row.contact_id ||
  row.item_id ||
  row.account_id ||
  row.tax_id ||
  row.tax_group_id ||
  row.payment_id ||
  row.id;
function Picker({
  title,
  rows,
  value,
  set,
  placeholder = "Choose an exact record",
}: {
  title: string;
  rows: Record<string, any>[];
  value: string;
  set: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <Field
      label={title}
      value={value}
      options={[
        { value: "", label: placeholder },
        ...rows.map((row) => ({
          value: String(identity(row)),
          label: `${label(row)} · ${identity(row)}`,
        })),
      ]}
      onChange={(v) => set(String(v))}
    />
  );
}
function ReviewLink({
  act,
  disabled,
}: {
  act: (body: unknown) => Promise<void>;
  disabled: boolean;
}) {
  const [kind, setKind] = useState("customer"),
    [localQuery, setLocalQuery] = useState(""),
    [remoteQuery, setRemoteQuery] = useState(""),
    [local, setLocal] = useState(""),
    [remote, setRemote] = useState(""),
    [locals, setLocals] = useState<Record<string, any>[]>([]),
    [remotes, setRemotes] = useState<Record<string, any>[]>([]),
    [localPage, setLocalPage] = useState(0),
    [remotePage, setRemotePage] = useState(1),
    [localNext, setLocalNext] = useState<number | null>(null),
    [remoteNext, setRemoteNext] = useState<number | null>(null),
    [error, setError] = useState(""),
    [localLoading, setLocalLoading] = useState(false),
    [remoteLoading, setRemoteLoading] = useState(false);
  useEffect(() => {
    setLocal("");
    setRemote("");
    setLocalPage(0);
    setRemotePage(1);
    setLocals([]);
    setRemotes([]);
  }, [kind]);
  useEffect(() => {
    const abort = new AbortController();
    setLocalLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void json(
        `/api/bridge/zoho?local=1&kind=${kind}&q=${encodeURIComponent(localQuery)}&page=${localPage}`,
        undefined,
        abort.signal,
      )
        .then((body) => {
          if (!abort.signal.aborted) {
            setLocals(body.rows);
            setLocalNext(body.nextPage);
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted) setError(e.message);
        })
        .finally(() => {
          if (!abort.signal.aborted) setLocalLoading(false);
        });
    }, 250);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [kind, localQuery, localPage]);
  useEffect(() => {
    const abort = new AbortController();
    setRemoteLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void json(
        `/api/bridge/zoho?resource=${kind === "sales_invoice" ? "invoices" : kind === "purchase_entry" ? "bills" : kind === "item" ? "items" : kind === "supplier" ? "suppliers" : "customers"}&q=${encodeURIComponent(remoteQuery)}&page=${remotePage}`,
        undefined,
        abort.signal,
      )
        .then((body) => {
          if (!abort.signal.aborted) {
            setRemotes(body.rows);
            setRemoteNext(body.nextPage);
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted) setError(e.message);
        })
        .finally(() => {
          if (!abort.signal.aborted) setRemoteLoading(false);
        });
    }, 250);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [kind, remoteQuery, remotePage]);
  return (
    <section className="zb-section">
      <h2>Review customers, suppliers and items</h2>
      <p>
        Link existing identities explicitly. This does not create stock or
        change item codes and barcodes.
      </p>
      <Field
        label="Record type"
        value={kind}
        options={[
          "customer",
          "supplier",
          "item",
          "sales_invoice",
          "purchase_entry",
        ].map((value) => ({
          value,
          label:
            value === "sales_invoice"
              ? "Existing sales invoices"
              : value === "purchase_entry"
                ? "Existing purchase bills"
                : value === "item"
                  ? "Items"
                  : value === "customer"
                    ? "Customers"
                    : "Suppliers",
        }))}
        onChange={(v) => {
          setKind(String(v));
          setLocalQuery("");
          setRemoteQuery("");
        }}
      />
      <Field
        label="Find Threadflo record"
        value={localQuery}
        onChange={(v) => {
          setLocalQuery(String(v));
          setLocal("");
          setLocalPage(0);
        }}
      />
      <Picker
        title="Threadflo record"
        rows={locals.map((r) => ({
          ...r,
          name: r.title || r.invoice_number || r.name,
        }))}
        value={local}
        set={setLocal}
      />
      <div className="zb-actions">
        {localPage > 0 ? (
          <Button
            disabled={localLoading}
            onClick={() => {
              setLocalPage((p) => p - 1);
              setLocal("");
            }}
          >
            Previous Threadflo records
          </Button>
        ) : null}
        {localNext !== null ? (
          <Button
            disabled={localLoading}
            onClick={() => {
              setLocalPage(localNext);
              setLocal("");
            }}
          >
            Next Threadflo records
          </Button>
        ) : null}
      </div>
      <Field
        label="Find Zoho record"
        value={remoteQuery}
        onChange={(v) => {
          setRemoteQuery(String(v));
          setRemote("");
          setRemotePage(1);
        }}
      />
      <Picker
        title="Zoho record"
        rows={remotes}
        value={remote}
        set={setRemote}
      />
      <div className="zb-actions">
        {remotePage > 1 ? (
          <Button
            disabled={remoteLoading}
            onClick={() => {
              setRemotePage((p) => p - 1);
              setRemote("");
            }}
          >
            Previous Zoho records
          </Button>
        ) : null}
        {remoteNext !== null ? (
          <Button
            disabled={remoteLoading}
            onClick={() => {
              setRemotePage(remoteNext);
              setRemote("");
            }}
          >
            Next Zoho records
          </Button>
        ) : null}
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {localLoading || remoteLoading ? (
        <p role="status">Reading records…</p>
      ) : null}
      <Button
        disabled={
          disabled || localLoading || remoteLoading || !local || !remote
        }
        onClick={() =>
          void act({ action: "link", kind, localId: local, remoteId: remote })
        }
      >
        Save reviewed link
      </Button>
    </section>
  );
}
function ShopReads() {
  const [kind, setKind] = useState("items"),
    [rows, setRows] = useState<Record<string, any>[]>([]),
    [page, setPage] = useState(1),
    [next, setNext] = useState<number | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function read(p = 1) {
    setBusy(true);
    setError("");
    try {
      const body = await json(`/api/bridge/zoho?resource=${kind}&page=${p}`);
      setRows(body.rows);
      setPage(p);
      setNext(body.nextPage);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="zb-section">
      <h2>Read existing shop data</h2>
      <p>
        View Zoho contacts, items, stock figures, invoice balances and bills.
        Missing source fields stay unavailable. Reading does not import opening
        balances or change stock.
      </p>
      <Field
        label="Shop data"
        value={kind}
        options={[
          { value: "customers", label: "Customers and receivables" },
          { value: "suppliers", label: "Suppliers and payables" },
          { value: "items", label: "Items and stock" },
          { value: "invoices", label: "Sales invoices and balances" },
          { value: "bills", label: "Purchase bills and balances" },
        ]}
        onChange={(v) => {
          setKind(String(v));
          setRows([]);
          setPage(1);
          setNext(null);
        }}
      />
      <Button disabled={busy} onClick={() => void read()}>
        Read shop data
      </Button>
      {rows.map((row) => (
        <div
          className="zb-record"
          key={String(identity(row) || row.invoice_id || row.bill_id)}
        >
          <strong>{label(row) || row.invoice_number || row.bill_number}</strong>
          <small>
            {row.sku || row.invoice_number || row.bill_number || identity(row)}
          </small>
          {[
            "date",
            "unit",
            "gst_no",
            "stock_on_hand",
            "available_stock",
            "outstanding_receivable_amount",
            "outstanding_payable_amount",
            "total",
            "balance",
            "status",
          ]
            .filter((k) => row[k] !== null && row[k] !== undefined)
            .map((k) => (
              <p key={k}>
                {k.replaceAll("_", " ")}: {String(row[k])}
              </p>
            ))}
        </div>
      ))}
      {error ? <p role="alert">{error}</p> : null}
      <div className="zb-actions">
        {page > 1 ? (
          <Button disabled={busy} onClick={() => void read(page - 1)}>
            Previous shop records
          </Button>
        ) : null}
        {next ? (
          <Button disabled={busy} onClick={() => void read(next)}>
            Next shop records
          </Button>
        ) : null}
      </div>
    </section>
  );
}
function MappingEditor({
  act,
  disabled,
}: {
  act: (body: unknown) => Promise<void>;
  disabled: boolean;
}) {
  const [kind, setKind] = useState("account"),
    [key, setKey] = useState("sales"),
    [query, setQuery] = useState(""),
    [rate, setRate] = useState("5"),
    [split, setSplit] = useState("intra"),
    [id, setId] = useState(""),
    [rows, setRows] = useState<Record<string, any>[]>([]),
    [page, setPage] = useState(1),
    [next, setNext] = useState<number | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    setId("");
    setError("");
    setRows([]);
    setNext(null);
    const timer = setTimeout(
      () =>
        void json(
          `/api/bridge/zoho?resource=${kind === "account" ? "accounts" : split === "intra" ? "taxgroups" : "taxes"}&page=${page}&q=${encodeURIComponent(kind === "account" ? query : "")}`,
          undefined,
          abort.signal,
        )
          .then((body) => {
            if (!abort.signal.aborted) {
              setRows(body.rows);
              setNext(body.nextPage);
            }
          })
          .catch((e) => {
            if (!abort.signal.aborted) setError(e.message);
          }),
      200,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [kind, split, page, query]);
  const mappingKey = kind === "tax" ? `gst_${Number(rate)}_${split}` : key;
  return (
    <section className="zb-section">
      <h2>Accounting mappings</h2>
      <p>
        Choose actual accounts and GST rates from this Zoho organization.
        Changing mappings pauses automatic posting until you review it again.
      </p>
      <Field
        label="Mapping type"
        value={kind}
        options={[
          { value: "account", label: "Account" },
          { value: "tax", label: "GST tax" },
        ]}
        onChange={(v) => {
          setKind(String(v));
          setPage(1);
        }}
      />
      {kind === "account" ? (
        <Field
          label="Threadflo account purpose"
          value={key}
          options={[
            "sales",
            "purchases",
            "payment:Cash",
            "payment:UPI",
            "payment:Card",
            "payment:Bank transfer",
          ].map((value) => ({
            value,
            label: value.replace("payment:", "Payment · "),
          }))}
          onChange={(v) => setKey(String(v))}
        />
      ) : (
        <>
          <Field
            label="GST percentage"
            value={rate}
            type="number"
            onChange={(v) => setRate(String(v))}
          />
          <Field
            label="GST treatment"
            value={split}
            options={[
              { value: "intra", label: "Within state · CGST and SGST group" },
              { value: "inter", label: "Other state · IGST" },
            ]}
            onChange={(v) => {
              setSplit(String(v));
              setPage(1);
            }}
          />
        </>
      )}
      {kind === "account" && (
        <Field
          label="Search Zoho accounts"
          value={query}
          onChange={(value) => {
            setQuery(String(value));
            setPage(1);
            setId("");
            setRows([]);
          }}
        />
      )}
      <Picker title="Zoho account or tax" value={id} set={setId} rows={rows} />
      {error ? <p role="alert">{error}</p> : null}
      <div className="zb-actions">
        <Button
          disabled={
            disabled ||
            !id ||
            (kind === "tax" &&
              (!Number.isFinite(Number(rate)) ||
                Number(rate) < 0 ||
                Number(rate) > 100))
          }
          onClick={() =>
            void act({ action: "mapping", kind, key: mappingKey, remoteId: id })
          }
        >
          Save mapping
        </Button>
        {page > 1 ? (
          <Button onClick={() => setPage((p) => p - 1)}>Previous</Button>
        ) : null}
        {next ? <Button onClick={() => setPage(next)}>Next</Button> : null}
      </div>
    </section>
  );
}
type CheckRow = {
  id: string;
  kind: "sale" | "purchase";
  number: string | null;
  date: string | null;
  total: number | null;
  lines: number | null;
  result: "ready" | "matches" | "differs" | "review";
  detail: string | null;
};
const CHECK_RESULT = {
  ready: "Ready to post",
  matches: "Already in Zoho and matches",
  differs: "Does not match Zoho",
  review: "Needs review",
} as const;
/** Prepares recent documents as posting would and compares them with Zoho. Sends nothing. */
function PostingCheck({ disabled }: { disabled: boolean }) {
  const [rows, setRows] = useState<CheckRow[] | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    setError("");
    setRows(null);
    try {
      setRows((await json("/api/bridge/zoho", { action: "check" })).rows);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="zb-section">
      <h2>Check before posting</h2>
      <p>
        Prepares your 5 newest sales invoices and 5 newest purchase bills as
        Threadflo would post them, then compares them with Zoho. Nothing is
        sent. Payments and returns are not included.
      </p>
      <Button loading={busy} disabled={disabled} onClick={() => void check()}>
        Run check
      </Button>
      {error ? <p role="alert">{error}</p> : null}
      {rows && !rows.length ? (
        <p role="status">This branch has no confirmed invoices or bills yet.</p>
      ) : null}
      {rows?.map((row) => (
        <div className="zb-record" key={`${row.kind}:${row.id}`}>
          <strong>
            {row.kind === "sale" ? "Sales invoice" : "Purchase bill"} ·{" "}
            {row.number || "No number"}
          </strong>
          <small>
            {[
              row.date,
              row.total === null ? null : money(row.total),
              row.lines === null
                ? null
                : `${row.lines} ${row.lines === 1 ? "line" : "lines"}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
          <p>{CHECK_RESULT[row.result]}</p>
          {row.detail ? <p>{row.detail}</p> : null}
        </div>
      ))}
    </section>
  );
}
function IncomingReceipts({
  state,
  act,
  disabled,
}: {
  state: State;
  act: (body: unknown) => Promise<void>;
  disabled: boolean;
}) {
  const [rows, setRows] = useState<Record<string, any>[]>([]),
    [mode, setMode] = useState("Cash"),
    [error, setError] = useState(""),
    [page, setPage] = useState(1),
    [next, setNext] = useState<number | null>(null);
  async function read(p = page) {
    try {
      setError("");
      const data = await json(`/api/bridge/zoho?resource=payments&page=${p}`);
      setRows(data.rows);
      setPage(p);
      setNext(data.nextPage);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="zb-section">
      <h2>Payments received in Zoho</h2>
      <p>
        Review a payment against the exact linked invoice and account before
        applying it in Threadflo. Returning Threadflo payments are acknowledged
        without recording money again.
      </p>
      <Button disabled={disabled} onClick={() => void read()}>
        Read Zoho payments
      </Button>
      {rows.map((row) => (
        <div className="zb-record" key={row.payment_id}>
          <strong>
            {row.customer_name} · {money(Number(row.amount))}
          </strong>
          <small>
            {row.date} · {row.payment_id}
          </small>
          <Button
            disabled={disabled}
            onClick={() =>
              void act({ action: "capture_receipt", paymentId: row.payment_id })
            }
          >
            Review this payment
          </Button>
        </div>
      ))}
      <div className="zb-actions">
        {page > 1 ? (
          <Button onClick={() => void read(page - 1)}>Previous payments</Button>
        ) : null}
        {next ? (
          <Button onClick={() => void read(next)}>Next payments</Button>
        ) : null}
      </div>
      <Field
        label="Verified payment method"
        value={mode}
        options={["Cash", "UPI", "Card", "Bank transfer"].map((value) => ({
          value,
          label: value,
        }))}
        onChange={(v) => setMode(String(v))}
      />
      {state.receipts.map((r) => (
        <div className="zb-record" key={r.id}>
          <strong>
            {money(Number(r.amount))} · {r.status}
          </strong>
          <small>
            Zoho payment {r.payment_id} · invoice {r.invoice_id}
          </small>
          {r.error ? <p>{r.error}</p> : null}
          {r.status === "pending" ? (
            <Button
              disabled={disabled}
              onClick={() => {
                if (
                  window.confirm(
                    "Apply this verified Zoho payment to the exact linked Threadflo invoice? This records existing money; it does not transfer funds.",
                  )
                )
                  void act({ action: "apply_receipt", evidenceId: r.id, mode });
              }}
            >
              Apply verified payment
            </Button>
          ) : null}
        </div>
      ))}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
export function ZohoBooksSettings() {
  const [loading, setLoading] = useState(true);
  const [state, setState] = useState<State | null>(null),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [region, setRegion] = useState("us"),
    [panel, setPanel] = useState<
      | "settings"
      | "organizations"
      | "disconnect"
      | "activity"
      | "issue"
      | "syncReview"
    >("settings"),
    [issueId, setIssueId] = useState(""),
    [orgs, setOrgs] = useState<
      Array<{ id: string; name: string; currency_code?: string }>
    >([]),
    [org, setOrg] = useState(""),
    [entity, setEntity] = useState(""),
    [reviewed, setReviewed] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("error"))
      setError(
        "Zoho authorization was not completed. Reconnect and approve access to the correct organization.",
      );
  }, []);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const next = await json("/api/bridge/zoho", undefined, signal);
    if (signal?.aborted) return;
    setState(next);
    setEntity((current) => current || next.settings?.company_entity_id || "");
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    void refresh(abort.signal)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [refresh]);
  const act = useCallback(
    async (body: unknown, saved?: () => void) => {
      if (busy) return;
      setBusy(true);
      setError("");
      setMessage("");
      try {
        await json("/api/bridge/zoho", body);
        await refresh();
        setReviewed(false);
        setMessage("Saved. Existing transactions were not reposted.");
        saved?.();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [busy, refresh],
  );
  const selected = Boolean(state?.connection?.organizationId),
    connected = state?.connection?.status === "connected";
  const settings = () => {
    if (!busy) {
      setPanel("settings");
      setError("");
    }
  };
  const failure = error && <p role="alert">{error}</p>;
  if (panel === "organizations" && connected)
    return (
      <MoreSurface
        title="Select organization"
        onBack={settings}
        operationalHeader
        footer={
          <Button
            variant="primary"
            disabled={busy || !orgs.some((row) => row.id === org)}
            onClick={async () => {
              if (busy || !orgs.some((row) => row.id === org)) return;
              setBusy(true);
              setError("");
              try {
                await json("/api/integrations/zoho/select-organization", {
                  organizationId: org,
                });
                await refresh();
                setPanel("settings");
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Continue
          </Button>
        }
      >
        <p>Choose the Zoho Books organization for this Threadflo workspace.</p>
        {failure}
        {orgs.length ? (
          orgs.map((o) => (
            <button
              type="button"
              key={o.id}
              className="tf-directory-row"
              aria-pressed={org === o.id}
              disabled={busy}
              onClick={() => setOrg(o.id)}
            >
              <span className="tf-directory-identity">
                <strong>{o.name}</strong>
                <small>
                  {[o.currency_code, o.id].filter(Boolean).join(" · ")}
                </small>
              </span>
              <span>{org === o.id ? "Selected" : "Select"}</span>
            </button>
          ))
        ) : (
          <p>No organizations were returned for this connection.</p>
        )}
      </MoreSurface>
    );
  if (panel === "syncReview" && selected && connected && state) {
    const branch = state.branches.find((row) => row.id === entity);
    return (
      <MoreSurface
        title="Review accounting sync"
        onBack={settings}
        operationalHeader
        footer={
          <>
            <Button
              variant="primary"
              disabled={busy || !branch || !reviewed}
              onClick={() =>
                void act(
                  { action: "configure", entity, enabled: true, reviewed },
                  () => setPanel("settings"),
                )
              }
            >
              Enable sync
            </Button>
            <Button disabled={busy} onClick={settings}>
              Back to settings
            </Button>
          </>
        }
      >
        <div className="tf-review-value">
          <span>Zoho organization</span>
          <span>
            {state.connection?.organizationName ||
              state.connection?.organizationId}
          </span>
        </div>
        <div className="tf-review-value">
          <span>Threadflo branch</span>
          <span>{branch?.name}</span>
        </div>
        <div className="tf-review-value">
          <span>Accounting sync</span>
          <span>New confirmed transactions</span>
        </div>
        <p>
          Earlier transactions stay in their original records. Items requiring
          review stay paused.
        </p>
        {failure}
      </MoreSurface>
    );
  }
  if (panel === "disconnect" && selected)
    return (
      <MoreSurface
        title="Disconnect Zoho Books"
        onBack={settings}
        operationalHeader
        footer={
          <>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                void act({ action: "disconnect" }, () => setPanel("settings"))
              }
            >
              Disconnect
            </Button>
            <Button disabled={busy} onClick={settings}>
              Cancel
            </Button>
          </>
        }
      >
        <h2>
          Disconnect {state?.connection?.organizationName || "Zoho Books"}?
        </h2>
        <p>
          New synchronization will stop. Existing accounting records remain in
          Zoho Books.
        </p>
        <p>Resolve any pending sync jobs before disconnecting.</p>
        {failure}
      </MoreSurface>
    );
  if ((panel === "activity" || panel === "issue") && selected && state) {
    const job = state.jobs.find((j) => j.id === issueId);
    if (panel === "issue" && job)
      return (
        <MoreSurface
          title="Review sync issue"
          onBack={() => setPanel("activity")}
          operationalHeader
          footer={
            <>
              <Button
                onClick={() => {
                  setPanel("settings");
                  requestAnimationFrame(() =>
                    document
                      .getElementById("zoho-account-mappings")
                      ?.scrollIntoView(),
                  );
                }}
              >
                Review mapping
              </Button>
              {["uncertain", "blocked"].includes(job.status) && (
                <Button
                  disabled={busy}
                  onClick={() =>
                    void act({ action: "retry", jobId: job.id }, () =>
                      setPanel("activity"),
                    )
                  }
                >
                  {job.status === "uncertain"
                    ? "Check existing Zoho record"
                    : "Recheck after review"}
                </Button>
              )}
            </>
          }
        >
          <h2>
            {job.kind.replaceAll("_", " ")} · {job.record_id}
          </h2>
          <div className="tf-review-value">
            <span>Status</span>
            <span>{job.status}</span>
          </div>
          {job.error && <p>{job.error}</p>}
          <div className="tf-review-value">
            <span>Destination</span>
            <span>{state.connection?.organizationName || "Zoho Books"}</span>
          </div>
          {failure}
        </MoreSurface>
      );
    return (
      <MoreSurface title="Sync activity" onBack={settings} operationalHeader>
        {state.jobs.map((j) => {
          const title = j.kind.replaceAll("_", " ") + " · " + j.record_id,
            detail = j.created_at
              ? new Date(j.created_at).toLocaleString()
              : "";
          return ["uncertain", "blocked"].includes(j.status) ? (
            <DirectoryRecord
              key={j.id}
              name={title}
              detail={detail}
              value={j.status}
              onClick={() => {
                setIssueId(j.id);
                setPanel("issue");
              }}
            />
          ) : (
            <div key={j.id} className="tf-directory-row">
              <span className="tf-directory-identity">
                <strong>{title}</strong>
                <small>{detail}</small>
              </span>
              <span>{j.status}</span>
            </div>
          );
        })}
        {!state.jobs.length && <p>No captured transactions yet.</p>}
        <p>Records with errors remain in the activity list until resolved.</p>
        {failure}
      </MoreSurface>
    );
  }
  return (
    <Screen title="Zoho Books" back="/more/settings/bridge" detail>
      <div className="zb-workspace">
        <p>
          Connect your cloud accounts through Threadflo Bridge. No shop computer
          is needed.
        </p>
        {error ? (
          <p role="alert" className="zb-error">
            {error}
          </p>
        ) : null}
        {message ? <p role="status">{message}</p> : null}
        {!state ? (
          loading ? (
            <p role="status">Loading Zoho Books…</p>
          ) : (
            <Button
              onClick={() => {
                setError("");
                setLoading(true);
                void refresh()
                  .catch((e) => setError(e.message))
                  .finally(() => setLoading(false));
              }}
            >
              Try again
            </Button>
          )
        ) : (
          <>
            <section className="zb-section">
              <h2>Connection</h2>
              <Badge tone={connected && selected ? "healthy" : "neutral"}>
                {connected && selected
                  ? "Connected"
                  : state.connection
                    ? "Setup needed"
                    : "Not connected"}
              </Badge>
              {state.connection?.organizationName ? (
                <p>{state.connection.organizationName}</p>
              ) : null}
              {!state.configured ? (
                <p>
                  Zoho Books setup is not enabled for this workspace yet. Your
                  administrator needs to register the Zoho OAuth client before
                  connecting.
                </p>
              ) : (
                <>
                  <Field
                    label="Zoho data center"
                    value={region}
                    options={Object.entries(ZOHO_REGIONS).map(([value, r]) => ({
                      value,
                      label: r.name,
                    }))}
                    onChange={(v) => setRegion(String(v))}
                  />
                  <a
                    className="tf-button tf-primary"
                    href={`/api/integrations/zoho/connect?region=${region}`}
                  >
                    {state.connection
                      ? "Reconnect Zoho Books"
                      : "Connect Zoho Books"}
                  </a>
                </>
              )}
              {state.connection && connected && <ZohoDeviceAccess key={state.connection.id} organization={state.connection.organizationName || state.connection.organizationId || "these Zoho books"} />}
              {state.connection && connected ? (
                <>
                  <Button
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        const result = await json(
                          "/api/integrations/zoho/organizations",
                        );
                        setOrgs(result.organizations || []);
                        setOrg(state.connection?.organizationId || "");
                        setPanel("organizations");
                      } catch (e) {
                        setError((e as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Read organizations
                  </Button>
                </>
              ) : null}
              {selected ? (
                <div className="zb-actions">
                  <Button
                    disabled={busy || !connected}
                    onClick={() => void act({ action: "test" })}
                  >
                    Check connection
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setError("");
                      setPanel("disconnect");
                    }}
                  >
                    Disconnect
                  </Button>
                </div>
              ) : null}
            </section>
            {state.setupRequired ? (
              <p role="alert">
                The cloud accounting database setup is pending. Existing
                Threadflo and Tally workflows remain available.
              </p>
            ) : null}
            {selected && connected && !state.setupRequired ? (
              <>
                <ShopReads />
                <ReviewLink act={act} disabled={busy} />
                <div id="zoho-account-mappings">
                  <MappingEditor act={act} disabled={busy} />
                </div>
                <details className="zb-section">
                  <summary>Saved links and mappings</summary>
                  <p>
                    {state.links.length} links shown · existing codes and
                    barcodes retained
                  </p>
                  {state.mappings.map((m) => (
                    <p key={`${m.mapping_kind}:${m.local_key}`}>
                      {m.local_key} → {m.remote_label || m.remote_id}
                    </p>
                  ))}
                </details>
                <PostingCheck disabled={busy || !state.settings} />
                <section className="zb-section">
                  <h2>Automatic posting</h2>
                  {state.writesLocked ? (
                    <p role="status">
                      Posting to Zoho Books is locked. Threadflo can only read,
                      so you can finish setup and run checks safely.
                    </p>
                  ) : null}
                  <Field
                    label="Threadflo branch"
                    value={entity}
                    options={[
                      { value: "", label: "Choose the branch for these books" },
                      ...state.branches.map((b) => ({
                        value: b.id,
                        label: b.name,
                      })),
                    ]}
                    onChange={(v) => {
                      setEntity(String(v));
                      setReviewed(false);
                    }}
                  />
                  <Button
                    disabled={busy || !entity}
                    onClick={() =>
                      void act({
                        action: "configure",
                        entity,
                        enabled: false,
                        reviewed: false,
                      })
                    }
                  >
                    Save branch with posting paused
                  </Button>
                  <p>
                    New confirmed sales, posted purchases, recorded collections,
                    supplier payments and returns queue automatically.
                    Historical transactions are not backfilled.
                  </p>
                  <p>
                    Unmapped identities, unsupported tax treatment and uncertain
                    writes stop for review. This records accounting; it does not
                    move money.
                  </p>
                  <label className="zb-check">
                    <input
                      type="checkbox"
                      checked={reviewed}
                      onChange={(e) => setReviewed(e.target.checked)}
                    />
                    I reviewed this branch, organization, identities and account
                    mappings.
                  </label>
                  <Button
                    variant="primary"
                    disabled={
                      busy || !entity || !reviewed || state.writesLocked === true
                    }
                    onClick={() => {
                      setError("");
                      setPanel("syncReview");
                    }}
                  >
                    Enable automatic posting
                  </Button>
                  {state.settings?.enabled ? (
                    <>
                      <Badge tone="healthy">Automatic posting enabled</Badge>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void act({
                            action: "configure",
                            entity: state.settings!.company_entity_id,
                            enabled: false,
                            reviewed: false,
                          })
                        }
                      >
                        Pause automatic posting
                      </Button>
                    </>
                  ) : (
                    <Badge>Automatic posting paused</Badge>
                  )}
                </section>
                <section className="zb-section">
                  <h2>Recent accounting activity</h2>
                  <Button
                    onClick={() => {
                      setError("");
                      setPanel("activity");
                    }}
                  >
                    View sync activity
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setError("");
                      void refresh().catch((e) => setError(e.message));
                    }}
                  >
                    Refresh saved status
                  </Button>
                  {!state.jobs.length ? (
                    <p>No captured transactions yet.</p>
                  ) : (
                    state.jobs.map((j) => (
                      <div className="zb-record" key={j.id}>
                        <strong>
                          {j.kind.replaceAll("_", " ")} · {j.status}
                        </strong>
                        <small>{j.record_id}</small>
                        {j.error ? <p>{j.error}</p> : null}
                        {["blocked", "uncertain"].includes(j.status) ? (
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void act({ action: "retry", jobId: j.id })
                            }
                          >
                            {j.status === "uncertain"
                              ? "Check existing Zoho record"
                              : "Recheck after review"}
                          </Button>
                        ) : null}
                      </div>
                    ))
                  )}
                </section>
                <IncomingReceipts state={state} act={act} disabled={busy} />
              </>
            ) : null}
          </>
        )}
      </div>
    </Screen>
  );
}
