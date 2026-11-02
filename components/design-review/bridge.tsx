"use client";
import { useState } from "react";
import {
  ArrowLeft,
  BookOpenText,
  Check,
  ChevronRight,
  EllipsisVertical,
  Plus,
  Printer,
  RefreshCw,
  Usb,
} from "lucide-react";
import { uid, useDraft, useReview } from "./store";
import { ShareFiles } from "./record-sheets";
import {
  Button,
  Card,
  Field,
  LinkButton,
  Notice,
  Row,
  SearchBox,
  Select,
  Sheet,
  Tag,
} from "./ui";
type Job = {
  id: string;
  name: string;
  printer: string;
  status: string;
  note: string;
};
export function BridgeReview() {
  const { state, view, go, commit, toast } = useReview(),
    [code, setCode] = useState(""),
    [pairError, setPairError] = useState(""),
    [tab, setTab] = useState(
      view.screen === "erp" ? "ERP & Accounting" : "Printers & Queue",
    ),
    [setup, setSetup] = useState(
      !state.bridge.connected && view.screen === "setup",
    ),
    [stage, setStage] = useState("Company"),
    [company, setCompany] = useState("Palki Textiles · Demo company"),
    [reviewed, setReviewed] = useDraft<Record<string, boolean>>(
      "bridge-matches",
      {},
    ),
    [sheet, setSheet] = useState(""),
    [menu, setMenu] = useState(false),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("Queue"),
    [printers, setPrinters] = useDraft("printers", [
      { name: "Zebra ZD421", purpose: "Barcode labels · 50 × 30 mm" },
      { name: "HP LaserJet Pro", purpose: "A4 invoices and job slips" },
    ]),
    [printerName, setPrinterName] = useState(""),
    [purpose, setPurpose] = useState("A4 documents"),
    [jobs, setJobs] = useDraft<Job[]>("print-queue", [
      {
        id: "PRINT-101",
        name: "Barcode labels · PUR-1042",
        printer: "Zebra ZD421",
        status: "Completed",
        note: "Demo completion · 5 labels",
      },
      {
        id: "PRINT-102",
        name: "Sales invoice · SI-1046",
        printer: "HP LaserJet Pro",
        status: "Pending",
        note: "2 pages · demonstration only",
      },
      {
        id: "PRINT-103",
        name: "Job issue slip · JI-1041",
        printer: "HP LaserJet Pro",
        status: "Failed",
        note: "Printer unavailable · safe to retry before spooling",
      },
      {
        id: "PRINT-104",
        name: "Sales invoice · SI-1046",
        printer: "HP LaserJet Pro",
        status: "Uncertain",
        note: "Spool result unknown. Verify the printer before resubmitting.",
      },
    ]),
    [job, setJob] = useState<Job | null>(null);
  const isPair = !state.bridge.paired || view.screen === "pair";
  function pair() {
    if (
      !state.bridge.pairingCode ||
      Date.now() > Date.parse(state.bridge.pairingExpires)
    ) {
      setPairError(
        "The pairing code is missing or expired. Generate a new code in More → Connections.",
      );
      return;
    }
    if (code !== state.bridge.pairingCode) {
      setPairError("Code does not match the code generated in the app.");
      return;
    }
    if (
      commit(uid("bridge-pair"), {
        type: "bridge",
        record: {
          ...state.bridge,
          paired: true,
          pairingCode: "",
          pairingExpires: "",
        },
      })
    ) {
      setPairError("");
      go({ module: "Bridge", screen: "printers" });
    }
  }
  if (isPair)
    return (
      <div className="rv-bridge-pair">
        <div className="rv-pair-panel">
          <span className="rv-brand">
            thread<span>flo</span>
          </span>
          <p className="rv-caption">BRIDGE · DESKTOP</p>
          <h1>Connect this Bridge</h1>
          <p className="rv-muted rv-mb">
            Enter the pairing code from the normal Threadflo app.
          </p>
          <Field
            label="Six-digit pairing code"
            autoComplete="one-time-code"
            inputMode="numeric"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
          {pairError && <Notice danger>{pairError}</Notice>}
          <Button
            primary
            className="block"
            disabled={code.length !== 6}
            onClick={pair}
          >
            Pair Bridge
          </Button>
          <LinkButton
            onClick={() => go({ module: "More", screen: "connections" })}
          >
            <ArrowLeft size={14} />
            Open app connections
          </LinkButton>
          <p className="rv-caption rv-mt">
            Local design review · pairing is simulated. No credentials or
            devices are changed.
          </p>
        </div>
      </div>
    );
  const stages = [
      "Company",
      "Customers",
      "Suppliers",
      "Items",
      "Accounting mappings",
    ],
    records =
      stage === "Customers"
        ? state.parties.filter((p) => p.kind === "Customers")
        : stage === "Suppliers"
          ? state.parties.filter((p) => p.kind === "Suppliers")
          : state.items.slice(0, 4).map((i) => ({
              id: i.id,
              name: i.name,
              phone: i.code,
              code: i.barcode,
            }));
  const complete =
    stage === "Company" || stage === "Accounting mappings"
      ? true
      : records.every((r) => reviewed[`${stage}-${r.id}`]);
  function next() {
    const index = stages.indexOf(stage);
    if (index < stages.length - 1) setStage(stages[index + 1]);
    else if (
      commit(uid("connect-demo-company"), {
        type: "bridge",
        record: { ...state.bridge, connected: true, company },
      })
    ) {
      setSetup(false);
      toast("Demo company configuration reviewed. No Tally posting was made.");
    }
  }
  return (
    <div className="rv-bridge">
      <aside className="rv-bridge-side">
        <div>
          <span className="rv-brand">
            thread<span>flo</span>
          </span>
          <p className="rv-caption">BRIDGE · DESKTOP</p>
        </div>
        <nav>
          {["Printers & Queue", "ERP & Accounting"].map((name, i) => (
            <button
              key={name}
              aria-current={tab === name ? "page" : undefined}
              onClick={() => {
                setTab(name);
                setSetup(false);
              }}
            >
              {i === 0 ? <Printer size={17} /> : <BookOpenText size={17} />}
              <span>{name}</span>
            </button>
          ))}
        </nav>
        <footer>
          <span className="rv-caption">● Paired · Palki Main store</span>
          <LinkButton
            onClick={() => go({ module: "More", screen: "connections" })}
          >
            <ArrowLeft size={14} />
            Threadflo app
          </LinkButton>
        </footer>
      </aside>
      <main className="rv-bridge-main">
        <div className="rv-review-banner">
          Local design review · all printer and ERP states below are fictional
        </div>
        <div className="rv-bridge-content">
          <div className="rv-bridge-heading">
            <div>
              <h1>{tab}</h1>
              <p>
                {tab === "Printers & Queue"
                  ? "Paired printers and job queue"
                  : setup
                    ? "TallyPrime · reviewed company setup"
                    : "Connections for the paired store"}
              </p>
            </div>
            {tab === "Printers & Queue" ? (
              <Button primary onClick={() => setSheet("printer")}>
                <Plus size={15} />
                Add printer
              </Button>
            ) : setup ? (
              <Button onClick={() => setSheet("details")}>
                Connection details
              </Button>
            ) : null}
          </div>
          {tab === "Printers & Queue" ? (
            <>
              <Card>
                <div className="rv-spread rv-mb">
                  <strong>Paired printers</strong>
                  <span className="rv-muted">{printers.length} configured</span>
                </div>
                {printers.map((p) => (
                  <Row
                    key={p.name}
                    label={
                      <div>
                        <strong>{p.name}</strong>
                        <p className="rv-muted">{p.purpose}</p>
                      </div>
                    }
                    value={
                      <LinkButton
                        onClick={() => {
                          setPrinterName(p.name);
                          setPurpose(p.purpose);
                          setSheet("printer-detail");
                        }}
                      >
                        <Tag>● Demo ready</Tag>
                      </LinkButton>
                    }
                  />
                ))}
              </Card>
              <div className="rv-bridge-tabs">
                {["Queue", "Pending", "Completed", "Failed"].map((f) => (
                  <button
                    key={f}
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                  >
                    {f}
                  </button>
                ))}
              </div>
              <Card>
                {jobs
                  .filter(
                    (j) =>
                      filter === "Queue" ||
                      (filter === "Failed" &&
                        ["Failed", "Uncertain"].includes(j.status)) ||
                      j.status === filter,
                  )
                  .map((j) => (
                    <button
                      className="rv-list-button"
                      key={j.id}
                      onClick={() => {
                        setJob(j);
                        setSheet("job");
                      }}
                    >
                      <div className="rv-grow">
                        <strong>{j.name}</strong>
                        <small>
                          {j.printer} · {j.note}
                        </small>
                      </div>
                      <Tag
                        tone={
                          j.status === "Failed" || j.status === "Uncertain"
                            ? "warn"
                            : "good"
                        }
                      >
                        {j.status}
                      </Tag>
                    </button>
                  ))}
              </Card>
            </>
          ) : setup ? (
            <>
              <Card>
                <Row
                  label={
                    <div>
                      <strong>{company}</strong>
                      <p className="rv-muted">
                        Review exact identities before connecting.
                      </p>
                    </div>
                  }
                  value={<Tag>● Company selected</Tag>}
                />
              </Card>
              <div className="rv-bridge-tabs">
                {stages.map((s) => (
                  <button
                    key={s}
                    aria-pressed={stage === s}
                    onClick={() => setStage(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
              {stage === "Company" ? (
                <Card>
                  <Select
                    label="Fictional open company · name + GUID"
                    value={company}
                    onChange={setCompany}
                    options={[
                      "Palki Textiles · Demo company",
                      "Threadflo Test Textiles · Demo company",
                    ]}
                  />
                  <p className="rv-caption">
                    Company GUID: DEMO-PALKI-0001 · Tally is disconnected.
                  </p>
                  <Notice>
                    In the installed Bridge, discovery reads the actual open
                    companies and pins the reviewed company GUID.
                  </Notice>
                </Card>
              ) : stage === "Accounting mappings" ? (
                <Card>
                  {[
                    "Purchase ledger",
                    "Sales ledger",
                    "CGST ledger",
                    "SGST ledger",
                    "IGST ledger",
                    "Discounts",
                    "Freight / charges",
                  ].map((name) => (
                    <Select
                      key={name}
                      label={name}
                      value={`${name} · demonstration mapping`}
                      onChange={() => {}}
                      options={[`${name} · demonstration mapping`]}
                    />
                  ))}
                  <Notice>
                    These example mappings make the prototype reviewable. Real
                    mappings must be validated against the selected test
                    company.
                  </Notice>
                </Card>
              ) : (
                <>
                  <SearchBox
                    value={query}
                    onChange={setQuery}
                    placeholder="Search source or matched record"
                  />
                  <div className="rv-bridge-match">
                    <Card>
                      <h2>Tally {stage.toLowerCase()}</h2>
                      {records
                        .filter((r) =>
                          `${r.name} ${r.phone}`
                            .toLowerCase()
                            .includes(query.toLowerCase()),
                        )
                        .map((r) => (
                          <div className="rv-row" key={r.id}>
                            <div>
                              <strong>{r.name}</strong>
                              <p className="rv-muted">
                                {r.phone} · source {r.id}
                              </p>
                            </div>
                          </div>
                        ))}
                    </Card>
                    <Card>
                      <h2>Threadflo match</h2>
                      {records
                        .filter((r) =>
                          `${r.name} ${r.phone}`
                            .toLowerCase()
                            .includes(query.toLowerCase()),
                        )
                        .map((r) => (
                          <div className="rv-row" key={r.id}>
                            <div className="rv-grow">
                              <strong>{r.name}</strong>
                              <p className="rv-muted">
                                {r.phone} · {r.code}
                              </p>
                            </div>
                            <Button
                              small
                              soft
                              onClick={() =>
                                setReviewed({
                                  ...reviewed,
                                  [`${stage}-${r.id}`]:
                                    !reviewed[`${stage}-${r.id}`],
                                })
                              }
                            >
                              {reviewed[`${stage}-${r.id}`] ? (
                                <>
                                  <Check size={14} />
                                  Reviewed
                                </>
                              ) : (
                                "Verify match"
                              )}
                            </Button>
                          </div>
                        ))}
                    </Card>
                  </div>
                  <p className="rv-caption">
                    Match using actual identity fields, not display names alone.
                    No automatic name-only merge.
                  </p>
                </>
              )}
              <div className="rv-bridge-continue">
                <Button primary disabled={!complete} onClick={next}>
                  {stage === "Accounting mappings"
                    ? "Connect demo company"
                    : `Continue to ${stages[stages.indexOf(stage) + 1]}`}
                  <ChevronRight size={15} />
                </Button>
              </div>
            </>
          ) : (
            <>
              <Card>
                <div className="rv-spread">
                  <div>
                    <h2>TallyPrime</h2>
                    <p className="rv-muted rv-mt">
                      {state.bridge.connected
                        ? state.bridge.company
                        : "No company connected"}
                    </p>
                  </div>
                  <div className="rv-bridge-menu">
                    <button
                      className="rv-icon"
                      aria-label="TallyPrime actions"
                      onClick={() => setMenu(!menu)}
                    >
                      <EllipsisVertical size={18} />
                    </button>
                    {menu && (
                      <div role="menu">
                        {[
                          "Sync now",
                          "Review issues",
                          "Connection details",
                          "Disconnect",
                        ].map((a) => (
                          <button
                            key={a}
                            role="menuitem"
                            onClick={() => {
                              setMenu(false);
                              if (a === "Sync now") {
                                toast(
                                  "No live sync is available in this review. Pending events remain queued.",
                                );
                              } else if (a === "Review issues")
                                setSheet("issues");
                              else if (a === "Connection details")
                                setSheet("details");
                              else setSheet("disconnect");
                            }}
                          >
                            {a}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <Row
                  label="Status"
                  value={
                    <Tag tone={state.bridge.connected ? "good" : "warn"}>
                      {state.bridge.connected
                        ? "Demo configured"
                        : "Not connected"}
                    </Tag>
                  }
                />
                <Button
                  className="rv-mt"
                  primary={!state.bridge.connected}
                  onClick={() => {
                    setSetup(true);
                    setStage("Company");
                  }}
                >
                  {state.bridge.connected
                    ? "Review setup"
                    : "Connect TallyPrime"}
                </Button>
              </Card>
              <Card>
                <h2>Zoho Books</h2>
                <p className="rv-muted rv-mt">
                  Cloud accounting · existing connector
                </p>
                <Button className="rv-mt" onClick={() => setSheet("zoho")}>
                  Connection details
                </Button>
              </Card>
            </>
          )}
        </div>
      </main>
      {sheet === "printer" && (
        <Sheet
          title="Add printer"
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              disabled={!printerName.trim()}
              onClick={() => {
                setPrinters([...printers, { name: printerName, purpose }]);
                setPrinterName("");
                setSheet("");
              }}
            >
              Save demo printer
            </Button>
          }
        >
          <Field
            label="Printer name"
            value={printerName}
            onChange={(e) => setPrinterName(e.target.value)}
          />
          <Select
            label="Purpose"
            value={purpose}
            onChange={setPurpose}
            options={["A4 documents", "Barcode labels · 50 × 30 mm"]}
          />
          <Notice>
            Installed printers and drivers are queried only by the secure native
            Bridge. This review saves a local configuration.
          </Notice>
        </Sheet>
      )}
      {sheet === "printer-detail" && (
        <Sheet title={printerName} onClose={() => setSheet("")}>
          <Row label="Purpose" value={purpose} />
          <Row label="Status" value="Demo ready" />
          <Button
            className="block rv-mt"
            onClick={() =>
              toast("Demo test requested. No physical print job was sent.")
            }
          >
            Preview test request
          </Button>
        </Sheet>
      )}
      {sheet === "job" && job && (
        <Sheet title="Print job" subtitle={job.id} onClose={() => setSheet("")}>
          <Card>
            <strong>{job.name}</strong>
            <Row label="Printer" value={job.printer} />
            <Row
              label="Status"
              value={
                <Tag
                  tone={
                    ["Failed", "Uncertain"].includes(job.status)
                      ? "warn"
                      : "good"
                  }
                >
                  {job.status}
                </Tag>
              }
            />
            <p className="rv-muted">{job.note}</p>
          </Card>
          <Button className="block" onClick={() => setSheet("preview")}>
            Preview document
          </Button>
          {job.status === "Failed" && (
            <Button
              primary
              className="block rv-mt"
              onClick={() => {
                setJobs(
                  jobs.map((j) =>
                    j.id === job.id
                      ? {
                          ...j,
                          status: "Pending",
                          note: "Simulated retry · no physical job sent",
                        }
                      : j,
                  ),
                );
                setSheet("");
              }}
            >
              Simulate safe retry
            </Button>
          )}
          {job.status === "Uncertain" && (
            <Notice>
              Verify spooler and physical output first. Retrying is blocked
              while the result is uncertain.
            </Notice>
          )}
        </Sheet>
      )}
      {sheet === "preview" && (
        <ShareFiles
          sale={state.sales.find((s) => s.kind === "SI")}
          onClose={() => setSheet("")}
        />
      )}{" "}
      {sheet === "details" && (
        <Sheet title="Connection details" onClose={() => setSheet("")}>
          <Card>
            <Row label="Paired scope" value="Palki Main store" />
            <Row
              label="Company"
              value={state.bridge.company || "Not selected"}
            />
            <Row label="Company GUID" value="DEMO-PALKI-0001" />
            <Row label="Adapter" value="Local demonstration" />
          </Card>
          <Button className="block" onClick={() => setSheet("diagnostics")}>
            Diagnostics & reconciliation
            <ChevronRight size={14} />
          </Button>
        </Sheet>
      )}
      {(sheet === "issues" || sheet === "diagnostics") && (
        <Sheet
          title={
            sheet === "issues"
              ? "Review issues"
              : "Diagnostics & reconciliation"
          }
          onClose={() => setSheet("")}
        >
          <Notice>
            Ambiguous writes require an identity read-back under the exact
            company GUID before an operator-authorized retry. Connectivity does
            not prove a successful posting.
          </Notice>
          {state.outbox.map((o) => (
            <Card key={o.id}>
              <Row
                label={o.sourceId}
                value={<Tag tone="warn">{o.status}</Tag>}
              />
              <p className="rv-caption">
                {o.kind} · {o.reason}
              </p>
              <p className="rv-caption">Stable identity {o.id}</p>
            </Card>
          ))}
          {!state.outbox.length && (
            <p className="rv-muted">
              No accounting events recorded in this local review.
            </p>
          )}
        </Sheet>
      )}
      {sheet === "disconnect" && (
        <Sheet
          title="Disconnect demo company"
          onClose={() => setSheet("")}
          footer={
            <Button
              primary
              onClick={() => {
                if (
                  commit(uid("disconnect"), {
                    type: "bridge",
                    record: { ...state.bridge, connected: false, company: "" },
                  })
                )
                  setSheet("");
              }}
            >
              Disconnect local demo
            </Button>
          }
        >
          <Notice>
            Pending events stay attached to their source records. This affects
            only the local demonstration.
          </Notice>
        </Sheet>
      )}
      {sheet === "zoho" && (
        <Sheet title="Zoho Books" onClose={() => setSheet("")}>
          <Notice>
            Real OAuth and cloud accounting stay in the existing Bridge
            connector. This local review does not access credentials.
          </Notice>
        </Sheet>
      )}
    </div>
  );
}
