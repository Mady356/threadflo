import { useCallback, useEffect, useRef, useState } from "react";
import { Box, Check, Users } from "lucide-react";
import type { SourceKind, SourceRecord } from "@/lib/bridge/identity-review";
import {
  suggestTallyMappings,
  tallyMappingFields,
  type TallyLedger,
} from "@/lib/bridge/tally-setup";
import { BridgeAction, BridgeRow, ScreenTitle } from "./Chrome";
import { TallyPaymentAccounts } from "./TallyPaymentAccounts";
import type { DesktopAdapter } from "./adapter";

type SetupState = {
  identity: {
    rows: SourceRecord[];
    unresolved: SourceRecord[];
    pending: number;
    snapshots: { kind: SourceKind; count: number }[];
    counts: { kind: SourceKind; matched: number; pending: number }[];
  };
  ledgers: TallyLedger[];
  ledgerReady: boolean;
  mappings: { kind: string; local_key: string; remote_value: string }[];
  setupJobs: { id: string; status: string; error_message?: string }[];
};
const steps = [
  { kind: "customer", title: "Customers", noun: "customer" },
  { kind: "supplier", title: "Suppliers", noun: "supplier" },
  { kind: "product", title: "Products", noun: "product" },
] as const;

const mappingSections = [
  { title: "Sales and purchases", fields: tallyMappingFields.filter(field => field.kind !== "gst_ledger") },
  { title: "Payment accounts", fields: [] },
  { title: "GST collected", fields: tallyMappingFields.filter(field => field.key.startsWith("output_")) },
  { title: "GST paid and adjustments", fields: tallyMappingFields.filter(field => field.key.startsWith("input_") || field.key === "round_off") },
] as const;

export function TallySetup({
  adapter,
  id,
  companyName,
  done,
  finishLater,
  history,
  historySkipped = false,
}: {
  adapter: DesktopAdapter;
  id: string;
  companyName: string;
  done(): void;
  finishLater?(): void;
  history?(): void;
  historySkipped?: boolean;
}) {
  const [state, setState] = useState<SetupState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState(0),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(""),
    [diagnostic, setDiagnostic] = useState("");
  const [choices, setChoices] = useState<{ id: string; name: string }[]>([]);
  const [choice, setChoice] = useState(""),
    [note, setNote] = useState(""),
    [query, setQuery] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [prepared, setPrepared] = useState(false);
  const [searching, setSearching] = useState(false),
    [uncertain, setUncertain] = useState(false);
  const [review, setReview] = useState<"summary" | "mappings" | "sync">(
    "summary",
  );
  const [section, setSection] = useState<(typeof mappingSections)[number] | null>(null);
  const [identities, setIdentities] = useState(false);
  const [ledger, setLedger] = useState<
    (typeof tallyMappingFields)[number] | null
  >(null);
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [ledgerChoice, setLedgerChoice] = useState("");
  const [reviewed, setReviewed] = useState([0, 0, 0]);
  const live = useRef(true),
    generation = useRef(0),
    started = useRef(false);
  const invoke = useCallback(
    async (operation: string, payload: Record<string, unknown> = {}) => {
      if (!adapter.tallyReview)
        throw Error("Install the latest Threadflo Bridge update.");
      return adapter.tallyReview(id, operation, JSON.stringify(payload));
    },
    [adapter, id],
  );
  const reload = useCallback(async () => {
    const next = (await invoke("read")) as SetupState;
    if (live.current) setState(next);
    return next;
  }, [invoke]);
  const ready = Boolean(
    prepared &&
    state &&
    state.identity.snapshots.length === 3 &&
    state.ledgerReady &&
    !state.setupJobs.some((j) => ["queued", "running"].includes(j.status)),
  );
  useEffect(() => {
    live.current = true;
    let polling = false;
    const opened = Date.now();
    async function prepare() {
      if (polling) return;
      polling = true;
      try {
        let next = await reload();
        if (!live.current) return;
        if (!started.current) {
          if (
            (next.identity.snapshots.length !== 3 || !next.ledgerReady) &&
            !next.setupJobs.some((j) =>
              ["queued", "running"].includes(j.status),
            )
          ) {
            started.current = true;
            await invoke("masters");
            next = await reload();
          }
        }
        if (
          next.identity.snapshots.length === 3 &&
          next.ledgerReady &&
          !next.setupJobs.some((j) => ["queued", "running"].includes(j.status))
        ) {
          await invoke("prepare");
          next = await reload();
          if (live.current) {
            setValues((v) =>
              Object.keys(v).length
                ? v
                : suggestTallyMappings(next.ledgers, next.mappings),
            );
            setPrepared(true);
          }
          clearInterval(timer);
        } else if (
          Date.now() - opened > 120_000 ||
          (next.setupJobs.some((j) =>
            ["failed", "paused"].includes(j.status),
          ) &&
            !next.setupJobs.some((j) =>
              ["queued", "running"].includes(j.status),
            ))
        ) {
          throw Error(
            next.setupJobs.find((j) => j.error_message)?.error_message ||
              "Tally master read timed out.",
          );
        }
      } catch (e) {
        if (live.current) {
          setError(
            /paired store|intended store|Reconnect this computer/i.test(
              String(e),
            )
              ? "Reconnect this computer from the intended store in Threadflo."
              : "We couldn’t prepare TallyPrime. Open the selected company and try again.",
          );
          setDiagnostic(String(e));
        }
        clearInterval(timer);
      } finally {
        polling = false;
      }
    }
    const timer = setInterval(() => void prepare(), 1500);
    void prepare();
    return () => {
      live.current = false;
      clearInterval(timer);
    };
  }, [invoke, reload, attempt]);
  const current = identities ? steps[step] : undefined;
  const record = current
    ? state?.identity.unresolved.find((r) => r.kind === current.kind)
    : undefined;
  const recordId = record?.id;
  useEffect(() => {
    const request = ++generation.current;
    setChoice("");
    setNote("");
    setChoices([]);
    setQuery(record?.evidence.name || "");
    if (!record) return;
    setSearching(true);
    void invoke("search", { kind: record.kind, query: record.evidence.name })
      .then((rows) => {
        if (live.current && request === generation.current)
          setChoices(rows as typeof choices);
      })
      .catch((e) => {
        if (live.current && request === generation.current) {
          setError("We couldn’t load matching records. Try searching again.");
          setDiagnostic(String(e));
        }
      })
      .finally(() => {
        if (live.current && request === generation.current) setSearching(false);
      });
    // A changed source record must reset the decision even if its name is identical.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordId, invoke]);
  async function search() {
    if (!current) return;
    const request = ++generation.current;
    setSearching(true);
    setError("");
    setDiagnostic("");
    setChoice("");
    try {
      const rows = await invoke("search", { kind: current.kind, query });
      if (live.current && request === generation.current)
        setChoices(rows as typeof choices);
    } catch (e) {
      if (live.current) {
        setError("We couldn’t search Threadflo. Try again.");
        setDiagnostic(String(e));
      }
    } finally {
      if (live.current && request === generation.current) setSearching(false);
    }
  }
  async function next() {
    if (busy || uncertain) return;
    if (!record) {
      setStep((s) => s + 1);
      return;
    }
    setBusy(true);
    setError("");
    setDiagnostic("");
    try {
      await invoke(choice === "create" ? "createIdentity" : "identity", {
        action: "review",
        recordId: record.id,
        decision: choice === "exclude" ? "excluded" : "linked",
        canonicalId: ["exclude", "create"].includes(choice) ? null : choice,
        note: note.trim(),
        confirm: true,
      });
      const nextState = await reload();
      setReviewed((counts) => counts.map((n, i) => (i === step ? n + 1 : n)));
      if (
        !nextState.identity.counts.find((c) => c.kind === current?.kind)
          ?.pending
      )
        setStep((s) => s + 1);
    } catch (e) {
      setError(
        "We couldn’t confirm this review. Refresh to check it before continuing.",
      );
      setDiagnostic(String(e));
      setUncertain(true);
    } finally {
      setBusy(false);
    }
  }
  async function refreshReview() {
    setBusy(true);
    try {
      await reload();
      setUncertain(false);
      setError("");
      setDiagnostic("");
    } catch (e) {
      setDiagnostic(String(e));
    } finally {
      setBusy(false);
    }
  }
  const missing = tallyMappingFields.filter(
    (f) => !("optional" in f) && !values[`${f.kind}:${f.key}`],
  );
  const remainingDecisions = missing.length + (state?.identity.pending || 0);
  const selectLedger = (field: (typeof tallyMappingFields)[number]) => {
    setLedger(field);
    setLedgerSearch("");
    setLedgerChoice(values[`${field.kind}:${field.key}`] || "");
  };
  const count =
    current && state?.identity.counts.find((c) => c.kind === current.kind);
  const title = !ready
    ? error
      ? "Could not read accounting setup"
      : "Preparing accounting setup"
    : ledger
      ? `Choose ${ledger.label.toLowerCase().replace("account", "ledger")}`
      : section ? section.title
      : current
        ? current.title
        : review === "summary"
          ? "Review accounting setup"
          : review === "sync"
            ? "Review synchronization"
            : "Review all mappings";
  const back = () => {
    if (ledger) setLedger(null);
    else if (section) setSection(null);
    else if (current) setIdentities(false);
    else if (review !== "summary")
      setReview(review === "sync" ? "mappings" : "summary");
    else finishLater?.();
  };
  return (
    <section className="bd-setup" aria-label="TallyPrime setup">
      <ScreenTitle title={title} back={finishLater ? back : undefined} />
      {ready && error && (
        <div className="bd-setup-error" role="alert">
          <p>{error}</p>
          <BridgeAction disabled={busy} onClick={() => void refreshReview()}>
            Refresh review
          </BridgeAction>
        </div>
      )}
      {!ready ? (
        <div className="bd-screen">
          {error ? (
            <>
              <h2>Could not load existing records</h2>
              {diagnostic ? (
                <details className="bd-inline-diagnostic" role="group">
                  <summary className="bd-muted" title="View diagnostics"><span role="alert">{error}</span></summary>
                  <p>{diagnostic}</p>
                </details>
              ) : <p role="alert" className="bd-muted">{error}</p>}
              <p className="bd-muted">Review required mappings before enabling synchronization.</p>
              <div className="bd-actions">
                <BridgeAction
                  role="primary"
                  disabled={busy}
                  onClick={() => {
                    started.current = false;
                    setError("");
                    setDiagnostic("");
                    setAttempt((a) => a + 1);
                  }}
                >
                  Try again
                </BridgeAction>
                {finishLater && (
                  <BridgeAction className="bd-wide" onClick={finishLater}>
                    Finish later
                  </BridgeAction>
                )}
              </div>
            </>
          ) : (
            <>
              <h2 role="status">Reading TallyPrime records…</h2>
              <p className="bd-muted">Finding existing ledgers, payment accounts and GST ledgers.</p>
              <p className="bd-muted">Nothing is being written to your accounting system.</p>
              {finishLater && (
                <BridgeAction role="contextual" className="bd-tally-cancel" onClick={finishLater}>
                  Cancel
                </BridgeAction>
              )}
            </>
          )}
        </div>
      ) : ledger ? (
        <div className="bd-screen">
          <p className="bd-muted">{ledger.kind === "sales_ledger" ? "Which existing Tally ledger should receive sales from Threadflo?" : "Choose the existing Tally ledger to use for the selected company."}</p>
          <label className="bd-field bd-ledger-search">
            Search ledgers
            <input
              value={ledgerSearch}
              onChange={(e) => setLedgerSearch(e.target.value)}
            />
          </label>
          <div>
            {state?.ledgers
              .filter((row) =>
                row.name
                  .toLowerCase()
                  .includes(ledgerSearch.trim().toLowerCase()),
              )
              .map((row) => (
                <BridgeRow
                  key={row.name}
                  title={row.name}
                  detail={row.parent}
                  status={ledgerChoice === row.name ? "Selected" : "Select"}
                  onClick={() => setLedgerChoice(row.name)}
                />
              ))}
          </div>
          <div className="bd-actions">
            <BridgeAction
              role="primary"
              disabled={!ledgerChoice}
              onClick={() => {
                setValues((previous) => ({
                  ...previous,
                  [`${ledger.kind}:${ledger.key}`]: ledgerChoice,
                }));
                setLedger(null);
              }}
            >
              Confirm selection
            </BridgeAction>
            {!finishLater && <BridgeAction onClick={() => setLedger(null)}>Back to review</BridgeAction>}
          </div>
        </div>
      ) : section?.title === "Payment accounts" ? (
        <TallyPaymentAccounts
          id={id}
          adapter={adapter}
          back={() => setSection(null)}
          onSaved={() => void reload().catch(() => setError("Could not refresh saved mappings."))}
        />
      ) : section ? (
        <div className="bd-screen">
          <div>
            {section.fields.map(field => (
              <BridgeRow key={field.kind + field.key} title={field.label}
                detail={values[`${field.kind}:${field.key}`] || ("optional" in field ? "Optional" : "Needs attention")}
                status="Review" onClick={() => selectLedger(field)} />
            ))}
          </div>
          <BridgeAction role="contextual" onClick={() => setSection(null)}>Back to mappings</BridgeAction>
        </div>
      ) : !current && review === "summary" ? (
        <div className="bd-screen">
          {remainingDecisions > 0 ? (
            <>
              <p className="bd-muted">Review the suggested ledgers. {remainingDecisions === 1 ? "Only 1 decision needs" : `${remainingDecisions} decisions need`} your attention.</p>
              <h2>Needs attention · {remainingDecisions}</h2>
            </>
          ) : (
            <>
              <h2>All required matches found</h2>
              <p className="bd-muted">No decisions need your attention. Review the proposed matches before enabling sync.</p>
            </>
          )}
          {Boolean(state?.identity.pending) && (
            <BridgeRow
              title="Customers, suppliers and items"
              detail={`${state?.identity.pending} need review`}
              status="Review"
              onClick={() => {
                setStep(0);
                setIdentities(true);
              }}
            />
          )}
          {missing.length > 0 && <div>
            {missing.map((field) => {
              const matches = "group" in field ? state?.ledgers.filter(row => row.parent === field.group).length || 0 : 0;
              return <BridgeRow
                key={field.key}
                title={field.label}
                detail={matches > 1 ? `${matches} possible ledgers` : "Choose an existing Tally ledger"}
                status="Choose"
                onClick={() => selectLedger(field)}
              />;
            })}
          </div>}
          <div>
            <BridgeRow
              title="Suggested mappings"
              detail="Accounts, payments and GST ledgers"
              status="View all"
              onClick={() => setReview("mappings")}
            />
          </div>
          <div className="bd-actions">
            <BridgeAction
              role="primary"
              disabled={Boolean(missing.length || state?.identity.pending)}
              onClick={() => setReview("mappings")}
            >
              Review &amp; continue
            </BridgeAction>
            {finishLater && (
              <BridgeAction className="bd-wide" onClick={finishLater}>Finish later</BridgeAction>
            )}
          </div>
        </div>
      ) : current ? (
        <>
          <p className="bd-review-count">
            {count?.matched || 0} matched
            {count?.pending ? ` · ${count.pending} need review` : ""}
          </p>
          {record ? (
            <>
              <div className="bd-match">
                <div className="bd-source">
                  {current.kind === "product" ? (
                    <Box size={30} />
                  ) : (
                    <Users size={30} />
                  )}
                  <small>
                    Tally {current.kind === "product" ? "item" : current.noun}
                  </small>
                  <strong>{record.evidence.name}</strong>
                  {record.evidence.gstin && (
                    <small>{record.evidence.gstin}</small>
                  )}
                </div>
                <fieldset className="bd-match-options">
                  <legend>Which Threadflo {current.noun} is this?</legend>
                  {searching ? (
                    <p role="status">Finding matches…</p>
                  ) : (
                    choices.map((c) => (
                      <label key={c.id}>
                        <input
                          type="radio"
                          name="identity"
                          value={c.id}
                          checked={choice === c.id}
                          onChange={() => setChoice(c.id)}
                          disabled={busy || uncertain}
                        />
                        <span>
                          {c.name}
                          <small>Existing {current.noun}</small>
                        </span>
                      </label>
                    ))
                  )}
                  <label>
                    <input
                      type="radio"
                      name="identity"
                      checked={choice === "create"}
                      onChange={() => setChoice("create")}
                      disabled={busy || uncertain}
                    />
                    <span>Create new {current.noun}</span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="identity"
                      checked={choice === "exclude"}
                      onChange={() => setChoice("exclude")}
                      disabled={busy || uncertain}
                    />
                    <span>
                      Don’t sync this{" "}
                      {current.kind === "product" ? "item" : current.noun}
                    </span>
                  </label>
                </fieldset>
              </div>
              <details className="bd-find-record">
                <summary>Find another {current.noun}</summary>
                <div>
                  <input
                    aria-label={`Find ${current.noun}`}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <button
                    className="br-btn"
                    disabled={searching || busy}
                    onClick={() => void search()}
                  >
                    Search
                  </button>
                </div>
              </details>
              <label className="bd-field bd-reason">
                Review reason
                <input
                  aria-label="Verification or exclusion reason"
                  placeholder="How did you verify this record?"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={1000}
                  disabled={busy || uncertain}
                />
              </label>
            </>
          ) : (
            <div className="bd-all-matched">
              <Check size={28} />
              <p>All {current.title.toLowerCase()} reviewed</p>
            </div>
          )}
          <footer className="bd-setup-footer">
            <span>
              {record
                ? `${reviewed[step] + 1} of ${reviewed[step] + (count?.pending || 0)}`
                : ""}
            </span>
            <button
              className="br-btn primary"
              disabled={
                busy ||
                uncertain ||
                Boolean(
                  record && (!choice || note.trim().length < 3 || searching),
                )
              }
              onClick={() => void next()}
            >
              {busy ? "Saving…" : "Next"}
            </button>
          </footer>
        </>
      ) : (
        <>
          <form className="bd-screen"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy || uncertain) return;
              if (review !== "sync") {
                setReview("sync");
                return;
              }
              setBusy(true);
              setError("");
              void invoke("complete", {
                confirm: true,
                mappings: tallyMappingFields.map((f) => ({
                  kind: f.kind,
                  localKey: f.key,
                  remoteValue: values[`${f.kind}:${f.key}`] || "",
                })),
              })
                .then(() => {
                  if (live.current) done();
                })
                .catch((e) => {
                  if (live.current) {
                    setError(
                      "We couldn’t confirm the connection. Refresh to check its current state.",
                    );
                    setDiagnostic(String(e));
                    setUncertain(true);
                  }
                })
                .finally(() => {
                  if (live.current) setBusy(false);
                });
            }}
          >
            {review === "sync" ? (
              <>
                <div>
                  <BridgeRow title="Company" detail={companyName || "Selected TallyPrime company"} status="Selected" />
                  <BridgeRow title="Accounting setup" detail="All required mappings reviewed and approved"
                    status="Review" onClick={() => setReview("mappings")} />
                  <BridgeRow title="Historical records" detail="Read-only · optional"
                    status={historySkipped ? "Skipped" : history ? "View" : undefined} onClick={history} />
                </div>
                <p className="bd-muted">New supported transactions will be sent to this Tally company. Historical records stay read-only.</p>
              </>
            ) : (
              <>
                <p className="bd-muted">Confirm these destinations with your accountant before continuing.</p>
                <div>
                  {mappingSections.map(group => {
                    const destinations = group.title === "Payment accounts"
                      ? state?.mappings.filter(mapping => mapping.kind === "payment_ledger").map(mapping => mapping.remote_value) || []
                      : group.fields.map(field => values[`${field.kind}:${field.key}`] || field.label);
                    return <BridgeRow key={group.title} title={group.title}
                      detail={destinations.filter(Boolean).join(" · ") || "No payment accounts configured"}
                      status="Review" onClick={() => setSection(group)} />;
                  })}
                </div>
                <p className="bd-muted">Expand any group to inspect or change each exact ledger.</p>
              </>
            )}
            <footer className="bd-actions">
              <BridgeAction
                type="submit" role="primary"
                disabled={busy || uncertain || Boolean(state?.identity.pending) || missing.length > 0}
              >
                {busy ? "Connecting…" : review === "sync" ? "Enable sync" : "Approve mappings"}
              </BridgeAction>
              {review === "sync" ? (
                <BridgeAction className="bd-wide" onClick={() => setReview("mappings")}>Review mappings</BridgeAction>
              ) : (
                <BridgeAction className="bd-wide" onClick={finishLater}>Finish later</BridgeAction>
              )}
            </footer>
          </form>
        </>
      )}
      {ready && diagnostic && (
        <details className="bd-diagnostic-detail">
          <summary>View diagnostics</summary>
          <p>{diagnostic}</p>
        </details>
      )}
    </section>
  );
}
