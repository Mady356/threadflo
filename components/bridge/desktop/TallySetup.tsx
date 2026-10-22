import { useCallback, useEffect, useRef, useState } from "react";
import { Box, Check, RefreshCw, Users } from "lucide-react";
import type { SourceKind, SourceRecord } from "@/lib/bridge/identity-review";
import {
  suggestTallyMappings,
  tallyMappingFields,
  type TallyLedger,
} from "@/lib/bridge/tally-setup";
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

export function TallySetup({
  adapter,
  id,
  done,
}: {
  adapter: DesktopAdapter;
  id: string;
  done(): void;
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
  const current = steps[step];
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
        !nextState.identity.counts.find((c) => c.kind === current.kind)?.pending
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
  const count =
    current && state?.identity.counts.find((c) => c.kind === current.kind);
  return (
    <section className="bd-setup" aria-label="TallyPrime setup">
      {error && (
        <div className="bd-setup-error" role="alert">
          <p>{error}</p>
          <button
            className="br-btn"
            disabled={busy}
            onClick={() => void refreshReview()}
          >
            Refresh review
          </button>
        </div>
      )}
      {diagnostic && (
        <details className="bd-diagnostic-detail">
          <summary>View diagnostics</summary>
          <p>{diagnostic}</p>
        </details>
      )}
      {!ready ? (
        <>
          <h1>Connect TallyPrime</h1>
          <p>Preparing customers…</p>
          <div className="bd-discovery" role="status">
            <RefreshCw size={32} className={error ? "" : "bd-spin"} />
            <span>
              {error ? "Setup needs attention" : "Reading TallyPrime…"}
            </span>
          </div>
          {error && (
            <button
              className="br-btn primary"
              disabled={busy}
              onClick={() => {
                started.current = false;
                setError("");
                setDiagnostic("");
                setAttempt((a) => a + 1);
              }}
            >
              Retry
            </button>
          )}
        </>
      ) : current ? (
        <>
          <h1>{current.title}</h1>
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
          <h1>Accounting mappings</h1>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (busy || uncertain) return;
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
            <div className="bd-mapping-fields">
              {tallyMappingFields.map((f) => (
                <label key={`${f.kind}:${f.key}`}>
                  <span>
                    {f.label}
                    {"optional" in f && <small>Optional</small>}
                  </span>
                  <select
                    aria-label={f.label}
                    required={!("optional" in f)}
                    disabled={busy || uncertain}
                    value={values[`${f.kind}:${f.key}`] || ""}
                    onChange={(e) =>
                      setValues((v) => ({
                        ...v,
                        [`${f.kind}:${f.key}`]: e.target.value,
                      }))
                    }
                  >
                    <option value="">
                      {"optional" in f ? "None" : "Select account"}
                    </option>
                    {state?.ledgers.map((l) => (
                      <option key={l.name} value={l.name}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <p className="bd-caption">
              Connect enables automatic sync for future confirmed sales.
            </p>
            <footer className="bd-setup-footer">
              <span />
              <button
                type="submit"
                className="br-btn primary"
                disabled={
                  busy ||
                  uncertain ||
                  tallyMappingFields.some(
                    (f) => !("optional" in f) && !values[`${f.kind}:${f.key}`],
                  )
                }
              >
                {busy ? "Connecting…" : "Connect"}
              </button>
            </footer>
          </form>
        </>
      )}
    </section>
  );
}
