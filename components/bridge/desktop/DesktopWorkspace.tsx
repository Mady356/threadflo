"use client";
import { TallySetup } from "./TallySetup";
import { TallyReview } from "./TallyReview";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  BookOpenText,
  Check,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Settings,
  X,
} from "lucide-react";
import {
  tallyCompanies,
  type DesktopAdapter,
  type NativeStatus,
  type Workspace,
} from "./adapter";
import "../bridge.css";
import "./desktop.css";

const empty: Workspace = { printers: [], jobs: [], connections: [] };
const filters = ["All", "Printing", "Completed", "Failed"] as const;
const ActionError = createContext("");
function TallyMark() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
      <rect
        x="1"
        y="14"
        width="8"
        height="17"
        rx="2"
        fill="var(--br-brand-200)"
        stroke="var(--br-brand-700)"
      />
      <rect
        x="12"
        y="2"
        width="8"
        height="29"
        rx="2"
        fill="var(--br-brand)"
        stroke="var(--br-brand-700)"
      />
      <rect
        x="23"
        y="8"
        width="8"
        height="23"
        rx="2"
        fill="var(--br-brand-100)"
        stroke="var(--br-brand-700)"
      />
    </svg>
  );
}
function group(status: string) {
  return ["completed", "success"].includes(status)
    ? "Completed"
    : ["failed", "uncertain", "interrupted"].includes(status)
      ? "Failed"
      : "Printing";
}

function environmentLabel(server?: string) {
  if (!server) return "Not configured";
  try {
    const host = new URL(server).hostname.toLowerCase();
    if (["localhost", "127.0.0.1", "::1"].includes(host))
      return "Local development";
    if (host.includes("staging") || host.includes("preview")) return "Staging";
    return "Production";
  } catch {
    return "Custom";
  }
}

function serverLabel(server?: string) {
  if (!server) return "Unavailable";
  try {
    const url = new URL(server);
    return url.origin;
  } catch {
    return "Custom server";
  }
}

function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: React.ReactNode;
  close(): void;
}) {
  const error = useContext(ActionError);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="bd-dialog"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label="Close dialog" onClick={close}>
          <X size={19} />
        </button>
      </header>
      {error && (
        <p role="alert" className="bd-error-text">
          {error}
        </p>
      )}
      {children}
    </dialog>
  );
}

/** Shared renderer: packaged locally by Electron and used unchanged by the internal preview. */
export function DesktopWorkspace({
  adapter,
  initialTab = "printers",
}: {
  adapter: DesktopAdapter;
  initialTab?: "printers" | "erp";
}) {
  const [tab, setTab] = useState<"printers" | "erp">(initialTab);
  const [status, setStatus] = useState<NativeStatus | null>(null),
    [data, setData] = useState<Workspace>(empty);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<"printer" | "settings" | "erp" | null>(
    null,
  );
  const [filter, setFilter] = useState<(typeof filters)[number]>("All"),
    [query, setQuery] = useState("");
  const [selected, setSelected] = useState(""),
    [purpose, setPurpose] = useState("labels");
  const [code, setCode] = useState(""),
    [pairSuccess, setPairSuccess] = useState(false);
  const [connectionId, setConnectionId] = useState("");
  const [stage, setStage] = useState<0 | 1 | 2 | 3>(0),
    [companies, setCompanies] = useState<
      { name: string; guid: string; year?: string }[]
    >([]),
    [company, setCompany] = useState("");
  const live = useRef(true),
    loading = useRef(false),
    discovery = useRef(0);
  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const next = await adapter.status();
      if (!live.current) return;
      setStatus(next);
      if (next.paired) {
        const w = await adapter.workspace();
        if (live.current) setData(w);
      } else setData(empty);
    } catch (e) {
      if (live.current)
        setError(e instanceof Error ? e.message : "Bridge unavailable");
    } finally {
      loading.current = false;
    }
  }, [adapter]);
  useEffect(() => {
    live.current = true;
    void refresh();
    const timer = setInterval(() => void refresh(), 10_000);
    return () => {
      live.current = false;
      clearInterval(timer);
    };
  }, [refresh]);
  useEffect(() => {
    if (!status?.initializing) return;
    const timer = setInterval(() => void refresh(), 1000);
    return () => clearInterval(timer);
  }, [status?.initializing, refresh]);
  const action = async (work: () => Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setError("");
    try {
      await work();
      if (live.current) {
        done?.();
        void refresh();
      }
    } catch (e) {
      if (live.current)
        setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const findTally = async () => {
    const generation = ++discovery.current;
    setStage(1);
    setError("");
    setCompanies([]);
    setCompany("");
    try {
      const reply = await adapter.tallyDiscover();
      if (!live.current || generation !== discovery.current) return;
      const found = tallyCompanies(reply.xml);
      if (!found.length)
        throw Error(
          "No identified companies are open. Open a company in TallyPrime and retry.",
        );
      setCompanies(found);
      if (found.length === 1) setCompany(found[0].guid);
      setStage(2);
    } catch (e) {
      if (live.current && generation === discovery.current)
        setError(e instanceof Error ? e.message : "Tally unavailable");
    }
  };
  const openPrinter = () => {
    if (!status?.paired) {
      return;
    }
    setModal("printer");
    setSelected("");
    void action(() => adapter.discover());
  };
  const navigate = (next: "printers" | "erp") => {
    const start = performance.now();
    setTab(next);
    requestAnimationFrame(() =>
      console.info(
        "bridge_navigation_ms",
        Math.round(performance.now() - start),
      ),
    );
  };
  const jobs = data.jobs.filter(
    (j) =>
      (filter === "All" || group(j.rawStatus) === filter) &&
      `${j.title} ${j.subtitle}`.toLowerCase().includes(query.toLowerCase()),
  );
  const tally = data.connections.find((c) => c.provider === "tally");
  if (!status || status.initializing || !status.paired || pairSuccess)
    return (
      <div className="br-root bd-pair-root">
        <div className="bd-pair-brand">
          <span className="br-wordmark">
            thread<span>flo</span>
          </span>
          <span className="br-wordmark-sub">BRIDGE</span>
        </div>
        <main className="bd-pair-panel">
          {!status || status.initializing ? (
            <>
              <RefreshCw className="bd-spin" size={28} />
              <h1>Opening Threadflo Bridge…</h1>
              {error && <p role="alert">Bridge couldn’t open. Try again.</p>}
            </>
          ) : pairSuccess ? (
            <>
              <span className="bd-pair-check">
                <Check size={34} />
              </span>
              <h1>Computer connected</h1>
              <p>This computer is now linked to Threadflo.</p>
              <button
                className="br-btn primary"
                onClick={() => {
                  setPairSuccess(false);
                  setTab("erp");
                }}
              >
                Continue
              </button>
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void action(
                  () => adapter.pair(code, "Shop computer"),
                  () => {
                    setCode("");
                    setPairSuccess(true);
                  },
                );
              }}
            >
              <h1>Connect this computer</h1>
              <p>Enter the pairing code from Threadflo.</p>
              <label className="bd-field">
                Pairing code
                <input
                  autoFocus
                  placeholder="TF - ___ - ___"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  maxLength={30}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                  required
                />
              </label>
              {error && (
                <div className="bd-pair-error" role="alert">
                  <p>
                    We couldn’t connect this computer. Check the code and try
                    again.
                  </p>
                  <details>
                    <summary>View diagnostics</summary>
                    <p>{error}</p>
                  </details>
                </div>
              )}
              <button
                className="br-btn primary"
                type="submit"
                disabled={!code.trim() || busy || adapter.preview}
              >
                {busy ? "Connecting…" : "Connect"}
              </button>
            </form>
          )}
        </main>
      </div>
    );
  return (
    <ActionError.Provider value={error}>
      <div className="br-root bd-root">
        <aside className="bd-side">
          <div>
            <span className="br-wordmark">
              thread<span>flo</span>
            </span>
            <span className="br-wordmark-sub">BRIDGE</span>
          </div>
          <nav aria-label="Bridge navigation">
            <button
              aria-current={tab === "printers" ? "page" : undefined}
              onClick={() => navigate("printers")}
            >
              <Printer />
              Printers &amp; Queue
            </button>
            <button
              aria-current={tab === "erp" ? "page" : undefined}
              onClick={() => navigate("erp")}
            >
              <BookOpenText />
              ERP Connections
            </button>
          </nav>
          <footer>
            <span>
              <i className={status?.online ? "online" : ""} />
              {adapter.preview
                ? "Internal preview"
                : status?.online
                  ? "Bridge connected"
                  : status?.paired
                    ? "Bridge offline"
                    : "Not registered"}
            </span>
            <div>
              <small>v{status?.desktopVersion || "0.2.0"}</small>
              <button
                aria-label="Bridge settings"
                onClick={() => setModal("settings")}
              >
                <Settings size={15} />
              </button>
            </div>
          </footer>
        </aside>
        <main className="bd-content">
          {adapter.preview && (
            <p className="bd-preview">
              {adapter.previewLabel ||
                "Internal development preview · native hardware unavailable · no simulated connections"}
            </p>
          )}
          {error && !stage && (
            <div role="alert" className="bd-error">
              {tab === "erp" ? (
                <div>
                  <p>
                    We couldn’t update the TallyPrime connection. Try again.
                  </p>
                  <details className="bd-diagnostic-detail">
                    <summary>View diagnostics</summary>
                    <p>{error}</p>
                  </details>
                </div>
              ) : (
                error
              )}
              <button aria-label="Dismiss error" onClick={() => setError("")}>
                <X size={16} />
              </button>
            </div>
          )}
          {status?.initializing && (
            <p role="status" className="bd-preview">
              {status.lastError}
            </p>
          )}
          {tab === "printers" ? (
            <>
              <header className="bd-heading">
                <div>
                  <h1>Printers &amp; Queue</h1>
                  <p>Choose a printer and view print jobs from Threadflo.</p>
                </div>
                <button className="br-btn" onClick={openPrinter}>
                  <Plus />
                  Add printer
                </button>
              </header>
              {data.printers.length ? (
                <div className="bd-printers">
                  {data.printers.map((p) => (
                    <article className="bd-printer" key={p.id}>
                      <Printer size={36} />
                      <div>
                        <strong>{p.name}</strong>
                        <p>
                          {p.systemName} · {p.purposeLabel}
                        </p>
                        {p.statusDetail && <p>{p.statusDetail}</p>}
                      </div>
                      <span className={`bd-status ${p.online ? "good" : ""}`}>
                        {p.online ? "Connected" : p.statusLabel}
                      </span>
                      <details className="bd-context">
                        <summary aria-label={`Actions for ${p.name}`}>
                          ⋮
                        </summary>
                        <div>
                          <button
                            disabled={busy}
                            onClick={() => {
                              if (
                                window.confirm(
                                  "Send one physical test print to this printer?",
                                )
                              )
                                void action(() =>
                                  adapter.printerAction(p.id, "test"),
                                );
                            }}
                          >
                            Test print
                          </button>
                          <button onClick={openPrinter}>Add replacement</button>
                          <button
                            disabled={busy}
                            onClick={() => {
                              if (
                                window.confirm(
                                  "Remove this printer? Waiting jobs for it will be cancelled.",
                                )
                              )
                                void action(() =>
                                  adapter.printerAction(p.id, "remove"),
                                );
                            }}
                          >
                            Remove printer
                          </button>
                        </div>
                      </details>
                    </article>
                  ))}
                </div>
              ) : (
                <section className="bd-empty-printer">
                  <Printer size={44} />
                  <h2>No printer connected</h2>
                  <p>
                    Select a printer installed on this computer to start
                    <br /> printing labels, job slips and invoices.
                  </p>
                  <button className="br-btn primary" onClick={openPrinter}>
                    <Plus />
                    Add printer
                  </button>
                </section>
              )}
              <section className="bd-queue">
                <header>
                  <h2>Print queue</h2>
                  <label className="bd-search">
                    <Search size={18} />
                    <input
                      aria-label="Search print queue"
                      placeholder="Search queue"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                </header>
                <div
                  className="bd-tabs"
                  role="tablist"
                  aria-label="Queue status"
                >
                  {filters.map((f) => (
                    <button
                      key={f}
                      role="tab"
                      aria-selected={f === filter}
                      onClick={() => setFilter(f)}
                    >
                      {f}{" "}
                      <span>
                        {
                          data.jobs.filter(
                            (j) => f === "All" || group(j.rawStatus) === f,
                          ).length
                        }
                      </span>
                    </button>
                  ))}
                </div>
                {jobs.length ? (
                  jobs.map((j) => (
                    <article className="bd-job" key={j.id}>
                      <FileText />
                      <div>
                        <strong>{j.title}</strong>
                        <p>
                          {j.subtitle} ·{" "}
                          {new Date(j.startedAt).toLocaleString()}
                        </p>
                        {j.error && (
                          <p className="bd-error-text">
                            {j.error.title}: {j.error.body}
                          </p>
                        )}
                      </div>
                      <span
                        className={`bd-status ${group(j.rawStatus) === "Completed" ? "good" : ""}`}
                      >
                        {j.rawStatus === "completed"
                          ? "OS queue accepted"
                          : j.status}
                      </span>
                    </article>
                  ))
                ) : (
                  <div className="bd-empty-queue">
                    <FileText size={42} />
                    <h3>
                      {query || filter !== "All"
                        ? "No matching jobs"
                        : "No jobs in queue"}
                    </h3>
                    <p>
                      Jobs from Threadflo will appear here automatically
                      <br /> once a printer is connected.
                    </p>
                  </div>
                )}
                <p className="bd-caption">
                  OS queue acceptance does not confirm physical output.
                  Uncertain batches require review before reprinting.
                </p>
              </section>
            </>
          ) : stage ? (
            <>
              <button
                className="bd-back"
                aria-label="Back to ERP connections"
                onClick={() => {
                  discovery.current++;
                  setStage(0);
                  setError("");
                }}
              >
                <ArrowLeft size={18} /> ERP Connections
              </button>
              {stage === 1 ? (
                <section className="bd-setup">
                  <h1>
                    {error ? "TallyPrime not found" : "Connect TallyPrime"}
                  </h1>
                  <p>
                    {error
                      ? "Open TallyPrime and try again."
                      : "Finding TallyPrime on this computer…"}
                  </p>
                  {!error && (
                    <div className="bd-discovery" role="status">
                      <RefreshCw className="bd-spin" size={32} />
                      <span>Searching…</span>
                    </div>
                  )}
                  {error && (
                    <>
                      <button
                        className="br-btn primary"
                        onClick={() => void findTally()}
                      >
                        Retry
                      </button>
                      <details className="bd-diagnostic-detail">
                        <summary>View diagnostics</summary>
                        <p>{error}</p>
                      </details>
                    </>
                  )}
                </section>
              ) : stage === 2 ? (
                <section className="bd-setup">
                  <h1>Select Tally company</h1>
                  <div className="bd-options bd-companies">
                    {companies.map((c) => (
                      <label key={c.guid}>
                        <input
                          type="radio"
                          name="company"
                          checked={company === c.guid}
                          onChange={() => setCompany(c.guid)}
                          disabled={busy}
                        />
                        <span>
                          <strong>{c.name}</strong>
                          {c.year && <small>{c.year}</small>}
                        </span>
                      </label>
                    ))}
                  </div>
                  {error && (
                    <div role="alert">
                      <p>TallyPrime setup isn’t complete. Try again.</p>
                      <details className="bd-diagnostic-detail">
                        <summary>View diagnostics</summary>
                        <p>{error}</p>
                      </details>
                    </div>
                  )}
                  <div className="bd-actions">
                    <button
                      className="br-btn primary"
                      disabled={!company || busy || !status?.paired}
                      onClick={() => {
                        const c = companies.find((c) => c.guid === company)!;
                        void action(async () => {
                          const reply = (await adapter.tallyConnect(
                            c.name,
                            c.guid,
                          )) as { id?: string };
                          if (!reply?.id)
                            throw Error(
                              "Tally connection was not confirmed. Refresh ERP Connections before trying again.",
                            );
                          setConnectionId(reply.id);
                          setStage(3);
                        });
                      }}
                    >
                      {busy ? "Connecting…" : "Continue"}
                    </button>
                  </div>
                </section>
              ) : (
                <TallySetup
                  key={connectionId}
                  adapter={adapter}
                  id={connectionId}
                  done={() => {
                    setStage(0);
                    void refresh();
                  }}
                />
              )}
            </>
          ) : (
            <>
              <header className="bd-heading">
                <h1>ERP Connections</h1>
              </header>
              <div className="bd-erp-list">
                <article className="bd-erp">
                  <TallyMark />
                  <div>
                    <strong>TallyPrime</strong>
                    <p
                      className={`bd-connection-status ${tally?.setupComplete && !tally.error && !tally.pendingReview ? "good" : tally ? "attention" : ""}`}
                    >
                      {tally ? (
                        <>
                          <i />
                          {tally.pendingReview || tally.error
                            ? "Needs attention"
                            : tally.setupComplete
                              ? "Connected"
                              : "Setup incomplete"}
                        </>
                      ) : (
                        "Not connected"
                      )}
                    </p>
                    {tally && <p>{String(tally.config.company || "")}</p>}
                    {Boolean(tally?.pendingReview) && (
                      <p>{tally!.pendingReview} records need review</p>
                    )}
                  </div>
                  {tally ? (
                    <>
                      {(!tally.setupComplete ||
                        Boolean(tally.pendingReview)) && (
                        <button
                          className="br-btn primary"
                          disabled={busy}
                          onClick={() => {
                            setConnectionId(tally.id);
                            setStage(3);
                          }}
                        >
                          {tally.pendingReview ? "Review" : "Continue setup"}
                        </button>
                      )}
                      <details className="bd-context">
                        <summary aria-label="TallyPrime actions">⋮</summary>
                        <div>
                          <button
                            disabled={busy}
                            onClick={() =>
                              void action(() =>
                                adapter.tallyReview!(tally.id, "sync", "{}"),
                              )
                            }
                          >
                            Sync now
                          </button>
                          <button
                            onClick={() => {
                              setConnectionId(tally.id);
                              setStage(3);
                            }}
                          >
                            Review issues
                          </button>
                          <button onClick={() => setModal("erp")}>
                            Connection details
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => {
                              if (
                                window.confirm(
                                  "Disconnect this Tally company? Historical mappings are retained.",
                                )
                              )
                                void action(() =>
                                  adapter.disconnectErp(tally.id),
                                );
                            }}
                          >
                            Disconnect
                          </button>
                        </div>
                      </details>
                    </>
                  ) : (
                    <button
                      className="br-btn primary"
                      disabled={busy}
                      onClick={() => void findTally()}
                    >
                      Connect
                    </button>
                  )}
                </article>
              </div>
              <article className="br-card pad" style={{ marginTop: 16 }}>
                <h2 className="br-h2">Zoho Books</h2>
                <p>Cloud accounting · managed in Threadflo Bridge settings.</p>
                <a
                  className="br-btn"
                  href="https://app.threadflo.in/more/settings/bridge/zoho"
                  target="_blank"
                  rel="noreferrer"
                >
                  Connect or manage Zoho Books
                </a>
              </article>
            </>
          )}
        </main>
        {modal === "erp" && tally && (
          <Dialog title="TallyPrime connection" close={() => setModal(null)}>
            <p>
              {String(tally.config.company || "Company not verified")} ·{" "}
              {tally.statusLabel}
            </p>
            <details className="bd-diagnostic-detail">
              <summary>Diagnostics &amp; reconciliation</summary>
              <TallyReview adapter={adapter} id={tally.id} />
              <p>
                Company identity:{" "}
                {String(
                  tally.config.companyGuid ||
                    tally.config.expectedCompanyGuid ||
                    "Pending",
                )}
              </p>
              <p>
                {tally.error?.body ||
                  "Background processing is automatic. Connection health alone does not verify accounting writes. Incoming receipts require verified allocations before application."}
              </p>
            </details>
            <footer>
              <button
                className="br-btn"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "Disconnect this Tally company? Historical mappings are retained.",
                    )
                  )
                    void action(
                      () => adapter.disconnectErp(tally.id),
                      () => setModal(null),
                    );
                }}
              >
                Disconnect
              </button>
              <button className="br-btn" onClick={() => setModal(null)}>
                Close
              </button>
            </footer>
          </Dialog>
        )}
        {modal === "printer" && (
          <Dialog title="Add printer" close={() => setModal(null)}>
            <div className="bd-modal-sub">
              <p>Select a printer installed on this computer.</p>
              <button
                aria-label="Refresh installed printers"
                disabled={busy}
                onClick={() => void action(() => adapter.discover())}
              >
                <RefreshCw size={18} />
              </button>
            </div>
            <div className="bd-options">
              {status?.printers.map((p) => (
                <label key={p.systemName}>
                  <input
                    type="radio"
                    name="printer"
                    checked={selected === p.systemName}
                    onChange={() => setSelected(p.systemName)}
                  />
                  <span>
                    <strong>{p.systemName}</strong>
                    <small>{p.driver || p.status}</small>
                  </span>
                </label>
              ))}
              {!status?.printers.length && (
                <p>
                  No installed printers reported yet. Refresh or check your
                  operating system’s printer settings.
                </p>
              )}
            </div>
            <label className="bd-purpose">
              Used for
              <select
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
              >
                <option value="labels">Product labels</option>
                <option value="documents">Documents (A4/A5)</option>
              </select>
            </label>
            <footer>
              <button className="br-btn" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                className="br-btn primary"
                disabled={!selected || busy}
                onClick={() =>
                  void action(
                    () => adapter.addPrinter(selected, purpose),
                    () => setModal(null),
                  )
                }
              >
                Add printer
              </button>
            </footer>
          </Dialog>
        )}
        {modal === "settings" && (
          <Dialog title="Bridge settings" close={() => setModal(null)}>
            <p>
              {status?.deviceName || "This computer"} ·{" "}
              {status?.businessName ||
                (status?.paired
                  ? "Paired · business name unavailable"
                  : "Not paired")}
            </p>
            <p>
              Closing the window keeps the engine running. Use the system tray
              to quit or configure launch at Windows login. Printing cannot
              continue while the computer is shut down.
            </p>
            <dl className="bd-diagnostics" aria-label="Bridge diagnostics">
              <div>
                <dt>Bridge desktop version</dt>
                <dd>{status?.desktopVersion || "Unavailable"}</dd>
              </div>
              <div>
                <dt>Native engine version</dt>
                <dd>{status?.version || "Unavailable"}</dd>
              </div>
              <div>
                <dt>Threadflo environment</dt>
                <dd>{environmentLabel(status?.server)}</dd>
              </div>
              <div>
                <dt>Threadflo server</dt>
                <dd>{serverLabel(status?.server)}</dd>
              </div>
              <div>
                <dt>Paired device ID</dt>
                <dd>{status?.deviceId || "Not paired"}</dd>
              </div>
              <div>
                <dt>Windows version</dt>
                <dd>{status?.osVersion || "Unavailable"}</dd>
              </div>
              <div>
                <dt>TallyPrime</dt>
                <dd>
                  {status?.tallyReachable === true
                    ? status.tallyStatusCode === "tally_company_mismatch"
                      ? "Reachable · company GUID mismatch"
                      : "Reachable"
                    : status?.tallyReachable === false
                      ? "Unreachable"
                      : tally
                        ? "Awaiting native check"
                        : "Not configured"}
                </dd>
              </div>
              <div>
                <dt>Selected Tally company</dt>
                <dd>
                  {status?.tallyCompany ||
                    String(tally?.config.company || "Not selected")}
                </dd>
              </div>
              <div>
                <dt>Selected company GUID</dt>
                <dd>
                  {status?.tallyCompanyGuid ||
                    String(
                      tally?.config.companyGuid ||
                        tally?.config.expectedCompanyGuid ||
                        "Not verified",
                    )}
                </dd>
              </div>
              <div>
                <dt>Last successful heartbeat</dt>
                <dd>
                  {status?.lastContact
                    ? new Date(status.lastContact * 1000).toLocaleString()
                    : "None"}
                </dd>
              </div>
            </dl>
            {status?.lastError && <p>{status.lastError}</p>}
            <footer>
              <button
                className="br-btn"
                disabled={!status?.paired || busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "Disconnect this computer? Pending work will remain in Threadflo.",
                    )
                  )
                    void action(
                      () => adapter.unpair(),
                      () => setModal(null),
                    );
                }}
              >
                Disconnect device
              </button>
            </footer>
          </Dialog>
        )}
      </div>
    </ActionError.Provider>
  );
}
