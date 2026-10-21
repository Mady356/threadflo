"use client";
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
    if (["localhost", "127.0.0.1", "::1"].includes(host)) return "Local development";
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
  const [modal, setModal] = useState<
    "printer" | "pair" | "settings" | "erp" | null
  >(null);
  const [filter, setFilter] = useState<(typeof filters)[number]>("All"),
    [query, setQuery] = useState("");
  const [selected, setSelected] = useState(""),
    [purpose, setPurpose] = useState("labels");
  const [code, setCode] = useState(""),
    [computer, setComputer] = useState("Shop counter");
  const [stage, setStage] = useState<0 | 1 | 2 | 3>(0),
    [companies, setCompanies] = useState<{ name: string; guid: string }[]>([]),
    [company, setCompany] = useState("");
  const live = useRef(true),
    loading = useRef(false),
    first = useRef(true),
    discovery = useRef(0);
  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const next = await adapter.status();
      if (!live.current) return;
      setStatus(next);
      if (first.current && !next.initializing) {
        first.current = false;
        if (!next.paired && !adapter.preview) setModal("pair");
      }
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
      setStage(2);
    } catch (e) {
      if (live.current && generation === discovery.current)
        setError(e instanceof Error ? e.message : "Tally unavailable");
    }
  };
  const openPrinter = () => {
    if (!status?.paired) {
      setModal("pair");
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
              ERP Connection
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
          {error && (
            <div role="alert" className="bd-error">
              {error}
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
              <div className="bd-steps">
                <button
                  aria-label="Back to ERP connections"
                  onClick={() => {
                    discovery.current++;
                    setStage(0);
                  }}
                >
                  <ArrowLeft />
                </button>
                <BookOpenText />
                <strong>TallyPrime</strong>
                <ol>
                  {["Find Tally", "Select company", "Complete"].map(
                    (name, i) => (
                      <li
                        key={name}
                        aria-current={stage === i + 1 ? "step" : undefined}
                      >
                        <span>
                          {stage > i + 1 ? <Check size={15} /> : i + 1}
                        </span>
                        {name}
                      </li>
                    ),
                  )}
                </ol>
              </div>
              {stage === 1 ? (
                <>
                  <h1>Find TallyPrime</h1>
                  <p>
                    Threadflo Bridge will look for TallyPrime on this computer.
                  </p>
                  <div className="bd-discovery">
                    <RefreshCw className={!error ? "bd-spin" : ""} size={36} />
                    <h3>
                      {error
                        ? "TallyPrime not found"
                        : "Searching for TallyPrime…"}
                    </h3>
                    <p>Make sure TallyPrime is open on this computer.</p>
                  </div>
                  <details className="bd-help">
                    <summary>Can’t find TallyPrime?</summary>
                    <p>
                      Enable TallyPrime’s XML/HTTP integration on port 9000,
                      open your intended company, then retry. No administrator
                      password is needed.
                    </p>
                  </details>
                  <div className="bd-actions">
                    <button className="br-btn" onClick={() => void findTally()}>
                      Retry
                    </button>
                    <button
                      className="br-btn"
                      onClick={() => {
                        discovery.current++;
                        setStage(0);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              ) : stage === 2 ? (
                <>
                  <h1>Select company</h1>
                  <p>Choose the TallyPrime company to connect.</p>
                  <div className="bd-options">
                    {companies.map((c) => (
                      <label key={c.guid}>
                        <input
                          type="radio"
                          name="company"
                          checked={company === c.guid}
                          onChange={() => setCompany(c.guid)}
                        />
                        <span>
                          <strong>{c.name}</strong>
                          <small>{c.guid}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                  <div className="bd-actions">
                    <button
                      className="br-btn primary"
                      disabled={!company || busy || !status?.paired}
                      onClick={() => {
                        const c = companies.find((c) => c.guid === company)!;
                        void action(
                          () => adapter.tallyConnect(c.name, c.guid),
                          () => setStage(3),
                        );
                      }}
                    >
                      Continue
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h1>Connection saved</h1>
                  <p>
                    The background engine is verifying this company’s access.
                    Two-way synchronisation is not certified until its supported
                    read and write paths have been verified.
                  </p>
                  <div className="bd-actions">
                    <button
                      className="br-btn primary"
                      onClick={() => setStage(0)}
                    >
                      Done
                    </button>
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <header className="bd-heading">
                <div>
                  <h1>ERP &amp; Accounting</h1>
                  <p>Connect Threadflo to your accounting system.</p>
                </div>
              </header>
              <h2 className="bd-supported">Supported systems</h2>
              <div className="bd-erp-list">
                {[
                  {
                    name: "TallyPrime",
                    description:
                      "Connect a local company for supported voucher and receipt workflows.",
                    implemented: true,
                  },
                  {
                    name: "QuickBooks",
                    description: "Invoices, payments and inventory.",
                  },
                  {
                    name: "Zoho Books",
                    description: "Invoices, bills and payments.",
                  },
                  {
                    name: "Other system",
                    description:
                      "Additional adapters require integration and verification.",
                  },
                ].map((e) => (
                  <article className="bd-erp" key={e.name}>
                    <BookOpenText size={32} />
                    <div>
                      <strong>{e.name}</strong>
                      <p>{e.description}</p>
                      {e.implemented && tally && (
                        <p>
                          {tally.statusLabel} ·{" "}
                          {String(tally.config.company || "")}
                          {tally.error ? ` · ${tally.error.title}` : ""}
                        </p>
                      )}
                    </div>
                    {e.implemented ? (
                      <button
                        className="br-btn"
                        disabled={busy}
                        onClick={() => {
                          if (!status?.paired) setModal("pair");
                          else if (tally) setModal("erp");
                          else void findTally();
                        }}
                      >
                        {tally ? "Manage" : "Connect"}
                      </button>
                    ) : (
                      <span className="bd-caption">Coming soon</span>
                    )}
                  </article>
                ))}
              </div>
            </>
          )}
        </main>
        {modal === "erp" && tally && (
          <Dialog title="TallyPrime connection" close={() => setModal(null)}>
            <TallyReview adapter={adapter} id={tally.id} />
            <p>
              {String(tally.config.company || "Company not verified")} ·{" "}
              {tally.statusLabel}
            </p>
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
        {modal === "pair" && (
          <Dialog title="Register this computer" close={() => setModal(null)}>
            <p>
              Enter an owner-authorised device pairing code from Threadflo. No
              printing or ERP access is enabled before registration.
            </p>
            <label className="bd-field">
              Computer name
              <input
                value={computer}
                onChange={(e) => setComputer(e.target.value)}
                maxLength={60}
              />
            </label>
            <label className="bd-field">
              Pairing code
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                maxLength={30}
                autoComplete="off"
              />
            </label>
            <footer>
              <button className="br-btn" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button
                className="br-btn primary"
                disabled={
                  !code.trim() || !computer.trim() || busy || adapter.preview
                }
                onClick={() =>
                  void action(
                    () => adapter.pair(code, computer),
                    () => {
                      setCode("");
                      setModal(null);
                    },
                  )
                }
              >
                Register
              </button>
            </footer>
          </Dialog>
        )}
        {modal === "settings" && (
          <Dialog title="Bridge settings" close={() => setModal(null)}>
            <p>
              {status?.deviceName || "This computer"} ·{" "}
              {status?.businessName || (status?.paired ? "Paired · business name unavailable" : "Not paired")}
            </p>
            <p>
              Closing the window keeps the engine running. Use the system tray
              to quit or configure launch at Windows login. Printing cannot
              continue while the computer is shut down.
            </p>
            <dl className="bd-diagnostics" aria-label="Bridge diagnostics">
              <div><dt>Bridge desktop version</dt><dd>{status?.desktopVersion || "Unavailable"}</dd></div>
              <div><dt>Native engine version</dt><dd>{status?.version || "Unavailable"}</dd></div>
              <div><dt>Threadflo environment</dt><dd>{environmentLabel(status?.server)}</dd></div>
              <div><dt>Threadflo server</dt><dd>{serverLabel(status?.server)}</dd></div>
              <div><dt>Paired device ID</dt><dd>{status?.deviceId || "Not paired"}</dd></div>
              <div><dt>Windows version</dt><dd>{status?.osVersion || "Unavailable"}</dd></div>
              <div><dt>TallyPrime</dt><dd>{status?.tallyReachable === true ? status.tallyStatusCode === "tally_company_mismatch" ? "Reachable · company GUID mismatch" : "Reachable" : status?.tallyReachable === false ? "Unreachable" : tally ? "Awaiting native check" : "Not configured"}</dd></div>
              <div><dt>Selected Tally company</dt><dd>{status?.tallyCompany || String(tally?.config.company || "Not selected")}</dd></div>
              <div><dt>Selected company GUID</dt><dd>{status?.tallyCompanyGuid || String(tally?.config.companyGuid || tally?.config.expectedCompanyGuid || "Not verified")}</dd></div>
              <div><dt>Last successful heartbeat</dt><dd>{status?.lastContact ? new Date(status.lastContact * 1000).toLocaleString() : "None"}</dd></div>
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

