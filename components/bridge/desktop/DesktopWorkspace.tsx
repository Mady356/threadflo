"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ShopImport } from "../ShopImport";
import { BridgeAction, BridgeBrand, BridgeNotice, BridgeRow, ScreenTitle } from "./Chrome";
import { PrintersWorkspace } from "./PrintersWorkspace";
import { TallyPaymentAccounts } from "./TallyPaymentAccounts";
import { TallyReview } from "./TallyReview";
import { TallySetup } from "./TallySetup";
import { ZohoWorkspace } from "./ZohoWorkspace";
import {
  tallyCompanies,
  type DesktopAdapter,
  type NativeStatus,
  type StartupState,
  type Workspace,
} from "./adapter";
import "../bridge.css";
import "./desktop.css";

const empty: Workspace = { printers: [], jobs: [], connections: [] };
type Tally = Workspace["connections"][number];
type Area = "printers" | "erp";
type Screen =
  | "home"
  | "settings"
  | "unpair"
  | "zoho"
  | "tally"
  | "tallyOptions"
  | "discover"
  | "company"
  | "setup"
  | "setupHistory"
  | "history"
  | "activity"
  | "disconnect"
  | "payments";
function needsAttention(tally: Tally) {
  return Boolean(
    tally.error ||
    tally.pendingReview ||
    tally.status === "needs_attention" ||
    tally.deviceOnline === false,
  );
}
function tallyStatus(tally?: Tally) {
  if (!tally) return "Not connected";
  if (needsAttention(tally)) return "Needs attention";
  if (!tally.setupComplete || tally.status === "pending_setup")
    return "Setup incomplete";
  if (tally.syncEnabled === false) return "Sync paused";
  if (tally.checkFirst) return "Checking first";
  return tally.statusLabel || "Status unavailable";
}

export function DesktopWorkspace({
  adapter,
  initialTab = "printers",
}: {
  adapter: DesktopAdapter;
  initialTab?: Area;
}) {
  const [area, setArea] = useState(initialTab);
  const [screen, setScreen] = useState<Screen>("home");
  const [status, setStatus] = useState<NativeStatus | null>(null);
  const [data, setData] = useState<Workspace>(empty);
  const [read, setRead] = useState(false);
  const [readError, setReadError] = useState("");
  const [stopped, setStopped] = useState(false);
  const [startup, setStartup] = useState<StartupState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pairScreen, setPairScreen] = useState<"welcome" | "code" | "done">(
    "welcome",
  );
  const [code, setCode] = useState("");
  const [connectionId, setConnectionId] = useState("");
  const [companies, setCompanies] = useState<ReturnType<typeof tallyCompanies>>(
    [],
  );
  const [company, setCompany] = useState("");
  const [skippedHistoryFor, setSkippedHistoryFor] = useState("");
  const [connectionNote, setConnectionNote] = useState("");
  const mounted = useRef(false);
  const working = useRef(false);
  const activeRead = useRef<Promise<void> | null>(null);
  const generation = useRef(0);

  const refresh = useCallback((): Promise<void> => {
    if (activeRead.current) return activeRead.current;
    const request = (async () => {
      try {
        const next = await adapter.status().catch((e) => {
          if (mounted.current) setStopped(true);
          throw e;
        });
        if (!mounted.current) return;
        setStopped(false);
        setStatus(next);
        if (next.paired) {
          const workspace = await adapter.workspace();
          if (!mounted.current) return;
          setData(workspace);
          setRead(true);
        } else {
          setData(empty);
          setRead(false);
        }
        setReadError("");
      } catch (e) {
        if (mounted.current)
          setReadError(e instanceof Error ? e.message : "Bridge unavailable.");
      } finally {
        activeRead.current = null;
      }
    })();
    activeRead.current = request;
    return request;
  }, [adapter]);

  const refreshAfterAction = useCallback(async () => {
    await activeRead.current;
    await refresh();
  }, [refresh]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!status?.initializing) return;
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => window.clearInterval(timer);
  }, [refresh, status?.initializing]);

  const action = async (work: () => Promise<void>) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Bridge operation failed.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const open = (target: Screen) => {
    if (target !== "setup" && target !== "setupHistory") setSkippedHistoryFor("");
    generation.current++;
    setError("");
    setScreen(target);
  };
  const goHome = () => open("home");
  const openSettings = () => {
    open("settings");
    void adapter.startup?.().then(setStartup).catch(() => setStartup(null));
  };
  const offline = !adapter.preview && Boolean(status && !status.online && status.lastError);
  const navigate = (target: Area) => {
    setArea(target);
    goHome();
  };
  const tally = data.connections.find((row) => row.provider === "tally");
  const activeId = connectionId || tally?.id || "";

  const findTally = async () => {
    open("discover");
    setConnectionNote("");
    const ticket = generation.current;
    try {
      const found = tallyCompanies((await adapter.tallyDiscover()).xml);
      if (generation.current !== ticket) return;
      if (!found.length)
        throw Error(
          "No identified companies are open. Open your company in TallyPrime and try again.",
        );
      if (tally) {
        const guid =
          tally.config.companyGuid || tally.config.expectedCompanyGuid;
        const selected = found.find(
          (row) => row.guid === guid && row.name === tally.config.company,
        );
        if (!selected)
          throw Error(
            "The saved company was not found. Open the same company in TallyPrime.",
          );
        setConnectionNote("The saved company responded.");
        setScreen("tally");
        await refreshAfterAction();
        return;
      }
      setCompanies(found);
      setCompany(found.length === 1 ? found[0].guid : "");
      setScreen("company");
    } catch (e) {
      if (generation.current === ticket)
        setError(e instanceof Error ? e.message : "TallyPrime is unavailable.");
    }
  };

  if (
    !status ||
    status.initializing ||
    !status.paired ||
    pairScreen === "done"
  ) {
    return (
      <div className="br-root bd-root bd-pair-root">
        <BridgeBrand />
        <main className="bd-pair-panel">
          {!status || status.initializing ? (
            <>
              <h1>
                {readError
                  ? "Bridge couldn’t open"
                  : "Opening Threadflo Bridge…"}
              </h1>
              {readError && (
                <>
                  <p role="alert">{readError}</p>
                  <BridgeAction onClick={() => void refresh()}>
                    Try again
                  </BridgeAction>
                </>
              )}
            </>
          ) : pairScreen === "done" ? (
            <>
              <h1>Bridge connected</h1>
              {status.businessName && <strong>{status.businessName}</strong>}
              <p>This computer is paired with your workspace.</p>
              <p>You can close this window. Bridge keeps printing in the background.</p>
              <BridgeAction
                role="primary"
                className="bd-wide"
                disabled={!status.paired}
                onClick={() => {
                  setPairScreen("welcome");
                  navigate("printers");
                }}
              >
                Done
              </BridgeAction>
            </>
          ) : pairScreen === "welcome" ? (
            <>
              <h1>Set up this computer</h1>
              <p>Connect this computer to your Threadflo workspace.</p>
              <BridgeAction
                role="primary"
                className="bd-wide"
                onClick={() => setPairScreen("code")}
              >
                Pair this computer
              </BridgeAction>
            </>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void action(async () => {
                  await adapter.pair(code, "Shop computer");
                  setCode("");
                  setPairScreen("done");
                  await refreshAfterAction();
                });
              }}
            >
              <h1>Pair this computer</h1>
              {!error && <p>Enter the pairing code generated by your Threadflo workspace.</p>}
              <label className="bd-field">
                Pairing code
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="Enter code"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={30}
                  autoFocus
                  required
                  disabled={busy}
                />
              </label>
              {error && (
                <>
                  <p role="alert" className="bd-warning">
                    {/code|expired/i.test(error)
                      ? "This code is invalid or expired."
                      : error}
                  </p>
                  <p>Generate a new code from your workspace and try again.</p>
                </>
              )}
              <div className="bd-actions">
                <BridgeAction
                  role="primary"
                  type="submit"
                  className="bd-wide"
                  disabled={!code.trim() || busy || adapter.preview}
                >
                  {busy ? "Connecting…" : error ? "Try again" : "Connect"}
                </BridgeAction>
                <BridgeAction
                  role="contextual"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setCode("");
                    setPairScreen("welcome");
                  }}
                >
                  Back
                </BridgeAction>
              </div>
              {!error && (
                <p className="bd-muted">
                  Ask a workspace administrator for a new code if needed.
                </p>
              )}
            </form>
          )}
        </main>
      </div>
    );
  }

  let content;
  switch (screen) {
    case "settings":
      content = (
        <>
          <ScreenTitle title="Bridge settings" back={goHome} />
          <BridgeRow
            title="Workspace"
            detail={status.businessName || "Workspace name unavailable"}
            status="Paired"
          />
          <BridgeRow
            title="Device"
            detail={status.deviceName || "This computer"}
            status={stopped ? "Not responding" : status.online ? "Connected" : "Offline"}
          />
          <BridgeRow
            title="Bridge version"
            detail={`v${status.desktopVersion || status.version}`}
            status="Installed"
          />
          {startup?.available && (
            <BridgeRow
              title="Start with Windows"
              detail={startup.enabled
                ? "Labels print after this computer restarts"
                : "Off. After a restart, nothing prints until someone opens Bridge"}
              status={startup.enabled ? "On · Turn off" : "Off · Turn on"}
              disabled={busy}
              onClick={() => void action(async () => {
                setStartup(await adapter.startup!(!startup.enabled));
              })}
            />
          )}
          <div className="bd-actions">
            <BridgeAction
              role="contextual"
              className="bd-wide"
              disabled={adapter.preview}
              onClick={() => open("unpair")}
            >
              Unpair this computer
            </BridgeAction>
          </div>
          <p className="bd-muted">
            Unpairing removes this device connection. Workspace records are
            retained.
          </p>
          <details className="bd-diagnostic-detail">
            <summary>Diagnostics</summary>
            <p>
              To quit Bridge, right-click its icon next to the Windows clock.
            </p>
            <BridgeDiagnostics status={status} tally={tally} />
          </details>
        </>
      );
      break;
    case "unpair":
      content = (
        <>
          <ScreenTitle
            title="Unpair this computer"
            back={openSettings}
          />
          <h2>Unpair this Windows computer?</h2>
          <p>Local printer and Tally work will stop on this device.</p>
          <p>Workspace records and Zoho Books cloud sync are retained.</p>
          <div className="bd-actions">
            <BridgeAction
              role="destructive"
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  await adapter.unpair();
                  setPairScreen("welcome");
                  setConnectionId("");
                  goHome();
                  await refreshAfterAction();
                })
              }
            >
              Unpair
            </BridgeAction>
            <BridgeAction onClick={openSettings}>Cancel</BridgeAction>
          </div>
        </>
      );
      break;
    case "zoho":
      content = <ZohoWorkspace adapter={adapter} back={goHome} status={data.zoho} refresh={refreshAfterAction} server={status?.server} />;
      break;
    case "discover":
      content = (
        <>
          <ScreenTitle
            title={error ? "TallyPrime not found" : "TallyPrime"}
            back={() => open("tally")}
          />
          {error ? (
            <>
              <p>Open TallyPrime and the company you want to connect.</p>
              <BridgeAction role="primary" onClick={() => void findTally()}>
                Try again
              </BridgeAction>
              <details className="bd-diagnostic-detail">
                <summary>View diagnostics</summary>
                <p>{error}</p>
              </details>
            </>
          ) : (
            <p role="status">Finding TallyPrime on this computer…</p>
          )}
        </>
      );
      break;
    case "company":
      content = (
        <>
          <ScreenTitle title="Select company" back={() => open("tally")} />
          <p className="bd-muted">
            Choose the Tally company for this workspace.
          </p>
          <div
            className="bd-radio-list bd-company-options"
            role="radiogroup"
            aria-label="Tally company"
          >
            {companies.map((row) => (
              <label className="bd-row" key={row.guid}>
                <span className="bd-row-copy">
                  <strong>{row.name}</strong>
                  <small>{row.year || "Company available in TallyPrime"}</small>
                </span>
                <span className="bd-row-status">
                  {company === row.guid ? "Selected" : <>Select <span aria-hidden="true">›</span></>}
                  <input
                    type="radio"
                    name="company"
                    checked={company === row.guid}
                    onChange={() => setCompany(row.guid)}
                    disabled={busy}
                  />
                </span>
              </label>
            ))}
          </div>
          <div className="bd-actions">
            <BridgeAction
              role="primary"
              className="bd-wide"
              disabled={!company || busy}
              onClick={() =>
                void action(async () => {
                  const chosen = companies.find((row) => row.guid === company);
                  if (!chosen) return;
                  const reply = (await adapter.tallyConnect(
                    chosen.name,
                    chosen.guid,
                  )) as { id?: string };
                  if (!reply?.id)
                    throw Error(
                      "The connection was not confirmed. Check ERP Connections before trying again.",
                    );
                  setConnectionId(reply.id);
                  open("setup");
                  await refreshAfterAction();
                })
              }
            >
              Continue
            </BridgeAction>
          </div>
        </>
      );
      break;
    case "tallyOptions":
    case "tally":
      content = (
        <>
          <ScreenTitle title={screen === "tallyOptions" ? "TallyPrime connection" : "TallyPrime"}
            back={screen === "tallyOptions" ? () => open("tally") : goHome} />
          {tally ? (
            <>
              {screen === "tally" && <BridgeRow
                title={needsAttention(tally) ? "Status" : "Connection"}
                detail={needsAttention(tally) ? "Local TallyPrime · port 9000" : String(tally.config.company || "Company awaiting verification")}
                status={tallyStatus({ ...tally, checkFirst: false })}
              />}
              {needsAttention(tally) && screen === "tally" && (
                <>
                  <BridgeRow
                    title="Company"
                    detail={String(
                      tally.config.company || "Company awaiting verification",
                    )}
                    status="Change"
                    onClick={() => open("tallyOptions")}
                  />
                  <h2>Check your connection</h2>
                  <p>
                    Open TallyPrime, select the company and enable its local server.
                  </p>
                  <BridgeAction
                    role="primary"
                    className="bd-wide"
                    onClick={() => void findTally()}
                  >
                    Test connection
                  </BridgeAction>
                </>
              )}
              {connectionNote && <p role="status">{connectionNote}</p>}
              {screen === "tallyOptions" && <><h2>{String(tally.config.company || "Saved company")}</h2>
                <p>To choose a different company, disconnect this connection and connect TallyPrime again.</p></>}
              {(!needsAttention(tally) || screen === "tallyOptions") && <><BridgeRow
                title="Accounting sync"
                detail={
                  tally.syncEnabled && tally.checkFirst
                    ? "Entries wait until they are sent from Threadflo"
                    : tally.lastSyncAt
                    ? `Last sync ${new Date(tally.lastSyncAt).toLocaleString()}`
                    : "New transactions"
                }
                status={
                  tally.syncEnabled
                    ? tally.checkFirst ? "Checking first" : "Active"
                    : tally.syncEnabled === false
                      ? "Paused"
                      : "Setup incomplete"
                }
              />
              <BridgeRow
                title="Accounting setup"
                detail={
                  tally.pendingReview
                    ? `${tally.pendingReview} records need review`
                    : tally.setupComplete ? "Approved ledger and tax mappings" : "Accounts and identity mappings"
                }
                status={tally.setupComplete ? "Manage" : "Continue setup"}
                onClick={() => {
                  setConnectionId(tally.id);
                  open("setup");
                }}
              />
              {(!tally.setupComplete || needsAttention(tally)) && <BridgeRow
                title="Payment accounts"
                detail="Exact ledgers for payment methods"
                status="Review"
                onClick={() => open("payments")}
              />}
              <BridgeRow
                title="Historical records"
                detail="Read-only import"
                status="View"
                onClick={() => open("history")}
              />
              <BridgeRow
                title="Sync activity"
                detail={tally.lastSyncAt ? `Last sync · ${new Date(tally.lastSyncAt).toLocaleString()}` : "Inspect exports, receipts and issues"}
                status="View"
                onClick={() => open("activity")}
              />
              <div className="bd-actions bd-tally-actions">
                {tally.setupComplete && adapter.tallyReview && (
                  <BridgeAction
                    className="bd-wide"
                    disabled={busy}
                    onClick={() => {
                      if (
                        !window.confirm(
                          tally.syncEnabled
                            ? "Pause automatic sync for this paired store?"
                            : "Enable automatic sync for this paired store?",
                        )
                      )
                        return;
                      void action(async () => {
                        await adapter.tallyReview!(
                          tally.id,
                          "automation",
                          JSON.stringify({
                            enabled: !tally.syncEnabled,
                            confirm: true,
                          }),
                        );
                        await refreshAfterAction();
                      });
                    }}
                  >
                    {tally.syncEnabled ? "Pause sync" : "Enable sync"}
                  </BridgeAction>
                )}
                <BridgeAction
                  role="contextual"
                  className="bd-wide"
                  disabled={adapter.preview}
                  onClick={() => open("disconnect")}
                >
                  Disconnect
                </BridgeAction>
              </div></>}
            </>
          ) : (
            <>
              <h2>Connect TallyPrime</h2>
              <p className="bd-muted">Open TallyPrime on this computer and enable its local server.</p>
              <dl className="bd-tally-endpoint" aria-label="Local TallyPrime connection">
                <div><dt>Host</dt><dd>127.0.0.1</dd></div>
                <div><dt>Port</dt><dd>9000</dd></div>
              </dl>
              <BridgeAction
                role="primary"
                className="bd-wide"
                disabled={adapter.preview}
                onClick={() => void findTally()}
              >
                Test connection
              </BridgeAction>
              <p className="bd-muted">
                The local Tally server should not be exposed to the internet.
              </p>
            </>
          )}
        </>
      );
      break;
    case "setup":
      break;
    case "payments":
      content = tally && (
        <>
          <ScreenTitle title="Payment accounts" back={() => open("tally")} />
          <TallyPaymentAccounts
            adapter={adapter}
            id={tally.id}
            back={() => open("tally")}
          />
        </>
      );
      break;
    case "setupHistory":
    case "history":
      content = activeId && (
        <>
          <ShopImport adapter={adapter} id={activeId} onBack={() => open(screen === "setupHistory" ? "setup" : "tally")} onSkip={screen === "setupHistory" ? () => {
            setSkippedHistoryFor(activeId);
            open("setup");
          } : undefined} />
        </>
      );
      break;
    case "activity":
      content = tally && (
        <>
          <ScreenTitle title="Sync activity" back={() => open("tally")} />
          <BridgeAction
            role="contextual"
            disabled={busy || !adapter.tallyReview}
            onClick={() =>
              void action(async () => {
                await adapter.tallyReview!(tally.id, "sync", "{}");
                setConnectionNote("Sync requested.");
              })
            }
          >
            Sync now
          </BridgeAction>
          {connectionNote && <p role="status">{connectionNote}</p>}
          <TallyReview adapter={adapter} id={tally.id} showShop={false} />
        </>
      );
      break;
    case "disconnect":
      content = tally && (
        <>
          <ScreenTitle
            title="Disconnect TallyPrime"
            back={() => open("tally")}
          />
          <h2>Disconnect {String(tally.config.company || "this company")}?</h2>
          <p>
            Automatic sync will stop. Existing records and mappings are
            retained.
          </p>
          <div className="bd-actions">
            <BridgeAction
              role="destructive"
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  await adapter.disconnectErp(tally.id);
                  setConnectionId("");
                  goHome();
                  await refreshAfterAction();
                })
              }
            >
              Disconnect
            </BridgeAction>
            <BridgeAction onClick={() => open("tally")}>Cancel</BridgeAction>
          </div>
        </>
      );
      break;
    case "home":
      content =
        area === "erp" ? (
          <div className="bd-screen bd-erp-home">
            <ScreenTitle title="ERP Connections" />
            <p className="bd-muted">
              Connect the accounting system for this workspace.
            </p>
            <BridgeRow
              title="TallyPrime"
              detail={
                tally
                  ? String(tally.config.company || "")
                  : read
                    ? "Not connected"
                    : "Checking status"
              }
              status={tally ? tallyStatus(tally) : "Connect"}
              onClick={() => {
                setConnectionNote("");
                open("tally");
              }}
            />
            <BridgeRow
              title="Zoho Books"
              detail={data.zoho?.company || data.zoho?.label || "Cloud accounting"}
              status={data.zoho?.label === "Not connected" ? "Connect" : data.zoho?.sync || (data.zoho?.company ? data.zoho.label : "Open")}
              onClick={() => open("zoho")}
            />
          </div>
        ) : (
          <PrintersWorkspace
            adapter={adapter}
            data={data}
            status={status}
            offline={offline || stopped}
            refresh={refreshAfterAction}
          />
        );
      break;
  }

  return (
    <div className="br-root bd-root">
      <aside className="bd-side">
        <BridgeBrand />
        <nav aria-label="Bridge navigation">
          <button
            aria-current={area === "printers" ? "page" : undefined}
            onClick={() => navigate("printers")}
          >
            Printers &amp; Queue
          </button>
          <button
            aria-current={area === "erp" ? "page" : undefined}
            onClick={() => navigate("erp")}
          >
            ERP Connections
          </button>
        </nav>
        <footer>
          <span>
            <i className={status.online && !stopped ? "online" : ""} />
            {adapter.preview
              ? "Internal preview"
              : stopped
                ? "Bridge not responding"
                : status.online
                  ? "Bridge connected"
                  : offline ? "Bridge offline" : "Connecting…"}
          </span>
          <div>
            <small>v{status.desktopVersion || status.version}</small>
            <button
              aria-label="Bridge settings"
              onClick={openSettings}
            >
              Settings
            </button>
          </div>
        </footer>
      </aside>
      <main className="bd-content">
        {adapter.preview && (
          <p className="bd-muted">
            {adapter.previewLabel || "Development preview"}
          </p>
        )}
        {stopped ? (
          <BridgeNotice title="Bridge stopped and is starting again">
            Nothing prints until it is back. If this message stays for more than two minutes, restart this computer.
          </BridgeNotice>
        ) : offline ? (
          status.lastError === "Bridge needs to be paired again" ? (
            <BridgeNotice title="This computer needs to be paired again">
              Open Settings, unpair this computer, then pair it with a new code from Threadflo.
            </BridgeNotice>
          ) : (
            <BridgeNotice title="Bridge can’t reach Threadflo">
              Check this computer’s internet. Prints sent from phones wait in Threadflo and start when the connection is back.
            </BridgeNotice>
          )
        ) : readError && (
          <p role="alert" className="bd-error-text">
            Could not refresh workspace data.{" "}
            <button onClick={() => void refresh()}>Retry</button>
          </p>
        )}
        {error && screen !== "discover" && (
          <p role="alert" className="bd-error-text">
            {error}
          </p>
        )}
        <div className="bd-screen">
          {activeId && (screen === "setup" || screen === "setupHistory") && (
            <div hidden={screen === "setupHistory"}>
              <TallySetup
                key={activeId}
                adapter={adapter}
                id={activeId}
                companyName={String(tally?.config.company || companies.find(row => row.guid === company)?.name || "")}
                finishLater={() => open("tally")}
                historySkipped={skippedHistoryFor === activeId}
                history={() => { setSkippedHistoryFor(""); open("setupHistory"); }}
                done={() => {
                  open("tally");
                  void refreshAfterAction();
                }}
              />
            </div>
          )}
          {content}
        </div>
      </main>
    </div>
  );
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

function BridgeDiagnostics({
  status,
  tally,
}: {
  status: NativeStatus;
  tally?: Tally;
}) {
  return (
    <>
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
    </>
  );
}
