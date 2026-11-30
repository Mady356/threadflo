"use client";
import "./bridge.css";
import "./migration.css";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  OpeningCustodyReceive,
  CohortPricing,
  HistoricalCorrection,
} from "./MigrationContinuations";
import { accountingToday } from "@/lib/threadflo/accounting-date";
type Row = Record<string, any>;
type State = {
  companies: Row[];
  company: Row | null;
  sources: Row[];
  branches: Row[];
  documents: Row[];
  changes: Row[];
  openings: Row[];
  bills: Row[];
  events: Row[];
  applications: Row[];
  next: string | null;
  detail: Row | null;
  coverage: Row | null;
  advances?: Row[];
  captures?: Row[];
  billNext?: string | null;
};
type Command = (request: Row) => Promise<any>;
const money = (minor: unknown) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    Number(minor) / 100,
  );
const minor = (value: string) => {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim()))
    throw Error("Enter a valid amount with at most two decimals.");
  const n = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(n)) throw Error("Amount is too large.");
  return n;
};
function nativeText(value: any): string {
  return typeof value === "string"
    ? value
    : value && typeof value === "object" && !Array.isArray(value)
      ? nativeText(value["#text"])
      : "";
}
function billReferences(value: any): string[] {
  if (!value || typeof value !== "object") return [];
  const result: string[] = [];
  for (const [key, v] of Object.entries(value)) {
    if (key === "BILLALLOCATIONS.LIST")
      for (const bill of Array.isArray(v) ? v : [v])
        if (
          bill &&
          typeof bill === "object" &&
          ["New Ref", "Advance"].includes(nativeText((bill as Row).BILLTYPE))
        )
          result.push(nativeText((bill as Row).NAME));
    result.push(...billReferences(v));
  }
  return [...new Set(result.filter(Boolean))];
}
async function data(response: Response) {
  const body = await response.json();
  if (!response.ok)
    throw Error(body.error || "Review is temporarily unavailable.");
  return body;
}
export function MigrationReview() {
  const [state, setState] = useState<State | null>(null),
    [company, setCompany] = useState(""),
    [search, setSearch] = useState(""),
    [term, setTerm] = useState(""),
    [after, setAfter] = useState(""),
    [document, setDocument] = useState(""),
    [billSearch, setBillSearch] = useState(""),
    [billTerm, setBillTerm] = useState(""),
    [billAfter, setBillAfter] = useState(""),
    [tab, setTab] = useState("history"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const lock = useRef(false),
    scanId = useRef<string | null>(null);
  const url = `/api/bridge/migration?${new URLSearchParams({ company, search, after, document, bills: billSearch, billAfter })}`;
  const refresh = useCallback(async () => {
    const result = await data(await fetch(url, { cache: "no-store" }));
    setState(result);
    return result;
  }, [url]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(data)
      .then(setState)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [url]);
  const command: Command = async (request) => {
    if (lock.current) throw Error("A review action is already running.");
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await data(
        await fetch("/api/bridge/migration", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...request, confirm: true }),
        }),
      );
      await refresh();
      if (request.action === "read_zoho" && result.status !== "reading")
        scanId.current = null;
      return result;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Review failed.");
      throw e;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const pending =
    state?.captures?.some((c) => c.status === "reading") ||
    state?.events.some((e) =>
      ["pending", "queued", "uncertain"].includes(e.status),
    ) ||
    state?.applications.some((e) =>
      ["pending", "queued", "uncertain"].includes(e.status),
    );
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(
      () => void refresh().catch((e) => setError(e.message)),
      10000,
    );
    return () => clearTimeout(timer);
  }, [pending, refresh, state]);
  const perform = (request: Row) => void command(request).catch(() => {});
  return (
    <section
      className="br-root br-form br-migration"
      aria-label="Existing business migration"
      style={{ padding: 16, minWidth: 0 }}
    >
      <p>
        Preserve the past. Verify the present. Start new work from the approved
        cutover.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {!state ? (
        error ? null : <p role="status">Opening migration review…</p>
      ) : (
        <>
          <details>
            <summary>Read source history</summary>
            <p>
              Source capture preserves records for reference. Opening stock and
              balances need their own approval below.
            </p>
            {state.sources.map((source) => (
              <div key={source.id} className="br-card">
                <strong>{source.name}</strong>
                {source.provider === "tally" ? (
                  <>
                    <p>
                      {source.runId
                        ? "A complete source snapshot is available. Its operational conflicts remain reviewable."
                        : "Read a complete stable Tally snapshot first."}
                    </p>
                    <Link
                      href={`/more/settings/bridge/shop?connection=${source.id}`}
                    >
                      Tally source snapshot
                    </Link>
                    <button
                      className="br-btn"
                      disabled={busy || !source.runId}
                      onClick={() =>
                        perform({
                          action: "publish_tally",
                          connectionId: source.id,
                          runId: source.runId,
                        })
                      }
                    >
                      Publish historical reference
                    </button>
                  </>
                ) : (
                  <>
                    <p>
                      Read-only Books capture. A failed or changing read is not
                      published.
                    </p>
                    <button
                      className="br-btn"
                      disabled={busy}
                      onClick={() => {
                        scanId.current ||= crypto.randomUUID();
                        perform({
                          action: "read_zoho",
                          requestId: scanId.current,
                        });
                      }}
                    >
                      Read Zoho history
                    </button>
                  </>
                )}
              </div>
            ))}
            {!state.sources.length ? (
              <p>Connect Tally or Zoho Books first.</p>
            ) : null}
          </details>
          <label className="br-field">
            Source company
            <select
              className="br-select"
              aria-label="Migration source company"
              value={state.company?.id || ""}
              onChange={(e) => {
                setCompany(e.target.value);
                setAfter("");
                setDocument("");
              }}
            >
              <option value="">Choose company</option>
              {state.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.provider === "tally" ? "Tally" : "Zoho Books"} ·{" "}
                  {c.native_company_id}
                  {c.provider === "zoho_books" && c.native_namespace
                    ? ` · ${String(c.native_namespace).replace(/^https:\/\//, "")}`
                    : ""}
                </option>
              ))}
            </select>
          </label>
          {state.company ? (
            <>
              <ReadSchedule
                key={`schedule:${state.company.id}`}
                company={state.company}
                busy={busy}
                command={command}
              />
              {state.captures
                ?.filter((c) => c.status !== "published")
                .map((c) => (
                  <p key={c.id} role="status">
                    Source capture {c.status}. {c.issue || ""}{" "}
                    {c.status === "reading"
                      ? "Read checkpoints are retained; this view resumes the capture."
                      : "No partial snapshot published. Review source permissions or source changes, then start a new read."}
                  </p>
                ))}
              <div
                className="br-actions"
                role="group"
                aria-label="Migration layers"
              >
                {[
                  ["history", "Historical reference"],
                  ["opening", "Verified opening"],
                  ["money", "Balances and payments"],
                ].map(([key, label]) => (
                  <button
                    className={`br-btn ${tab === key ? "primary" : ""}`}
                    aria-pressed={tab === key}
                    key={key}
                    onClick={() => setTab(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {tab === "history" ? (
                <>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setSearch(term);
                      setAfter("");
                    }}
                  >
                    <label className="br-field">
                      Find original name, alias or source reference
                      <input
                        className="br-input"
                        aria-label="Search historical records"
                        value={term}
                        onChange={(e) => setTerm(e.target.value)}
                        maxLength={100}
                      />
                    </label>
                    <button className="br-btn" type="submit">
                      Search history
                    </button>
                  </form>
                  <p>
                    {state.coverage?.published_at
                      ? `Source captured ${new Date(state.coverage.published_at).toLocaleString()}`
                      : "No published source capture"}
                  </p>
                  {state.coverage?.manifest?.unavailable?.length ? (
                    <p>
                      Unavailable or requiring separate verification:{" "}
                      {state.coverage.manifest.unavailable
                        .join(", ")
                        .replaceAll("_", " ")}
                    </p>
                  ) : null}
                  <div className="br-list">
                    {state.documents.map((d) => (
                      <button
                        key={d.id}
                        className="br-btn"
                        style={{ whiteSpace: "normal", height: "auto" }}
                        onClick={() => setDocument(d.id)}
                      >
                        {d.name} · {d.native_type} ·{" "}
                        {d.review_state === "needs_review"
                          ? "Review needed"
                          : "Reference"}
                      </button>
                    ))}
                  </div>
                  {state.next ? (
                    <button
                      className="br-btn"
                      onClick={() => setAfter(state.next!)}
                    >
                      Next records
                    </button>
                  ) : null}
                  {after ? (
                    <button className="br-btn" onClick={() => setAfter("")}>
                      First records
                    </button>
                  ) : null}
                  {state.detail ? (
                    <details open>
                      <summary>{state.detail.name}</summary>
                      <p>
                        Original source ID: {state.detail.source_id}. Version:{" "}
                        {state.detail.source_version}. Names and numbers
                        identify this source record within its company.
                      </p>
                      <p>
                        {state.detail.aliases?.length
                          ? `Earlier names: ${state.detail.aliases.join(", ")}`
                          : "No earlier names captured."}
                      </p>
                      <pre
                        style={{
                          maxHeight: 400,
                          overflow: "auto",
                          whiteSpace: "pre-wrap",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {JSON.stringify(state.detail.record, null, 2)}
                      </pre>
                      <p>
                        {state.detail.bridge_history_versions?.length || 0}{" "}
                        captured versions/observations retained.
                      </p>
                    </details>
                  ) : null}
                  <h3>Source changes needing review</h3>
                  {!state.changes.length ? (
                    <p>No outstanding source changes.</p>
                  ) : (
                    state.changes.map((ch) => (
                      <ChangeReview
                        key={ch.id}
                        change={ch}
                        documents={
                          state.detail
                            ? [...state.documents, state.detail]
                            : state.documents
                        }
                        loadDocument={setDocument}
                        busy={busy}
                        command={command}
                      />
                    ))
                  )}
                </>
              ) : null}
              <div hidden={tab !== "opening"}>
                <OpeningEditor
                  key={state.company.id}
                  state={state}
                  busy={busy}
                  command={command}
                  loadDocument={setDocument}
                />
              </div>
              {tab === "money" ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setBillSearch(billTerm);
                    setBillAfter("");
                  }}
                >
                  <label className="br-field">
                    Search original bill or party
                    <input
                      className="br-input"
                      value={billTerm}
                      onChange={(e) => setBillTerm(e.target.value)}
                    />
                  </label>
                  <button className="br-btn">Find bills</button>
                  {state.billNext ? (
                    <button
                      type="button"
                      className="br-btn"
                      onClick={() => setBillAfter(state.billNext!)}
                    >
                      Next bills
                    </button>
                  ) : null}
                  {billAfter ? (
                    <button
                      type="button"
                      className="br-btn"
                      onClick={() => setBillAfter("")}
                    >
                      First bills
                    </button>
                  ) : null}
                </form>
              ) : null}
              {tab === "money" ? (
                <HistoricalPayments
                  key={state.company.id}
                  state={state}
                  busy={busy}
                  command={command}
                />
              ) : null}
            </>
          ) : (
            <p>
              Publish a reviewed source capture to begin. Existing operational
              records remain intact.
            </p>
          )}
        </>
      )}
    </section>
  );
}
function ChangeReview({
  change,
  documents,
  command,
  busy,
  loadDocument,
}: {
  change: Row;
  documents: Row[];
  command: Command;
  busy: boolean;
  loadDocument: (id: string) => void;
}) {
  const [note, setNote] = useState("");
  const doc = documents.find((d) => d.id === change.document_id);
  return (
    <div className="br-card">
      <button
        className="br-btn"
        onClick={() => loadDocument(change.document_id)}
      >
        View original source change
      </button>
      <strong>
        {doc?.name || "Source record"} ·{" "}
        {String(change.kind).replaceAll("_", " ")}
      </strong>
      <p>
        Review the source and any affected business operation. Acknowledging
        this change keeps it as source evidence; it does not replay goods or
        money.
      </p>
      <label className="br-field">
        Review outcome
        <input
          className="br-input"
          aria-label={`Review outcome ${change.id}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={1000}
        />
      </label>
      <button
        className="br-btn"
        disabled={busy || note.trim().length < 8 || !doc}
        onClick={() =>
          void command({
            action: "review_change",
            changeId: change.id,
            documentHash: doc?.content_hash,
            note,
          }).catch(() => {})
        }
      >
        Keep as reviewed reference
      </button>
    </div>
  );
}
function MasterChoice({
  kind,
  value,
  change,
  entity = "",
}: {
  kind: string;
  value: string;
  change: (id: string, name: string) => void;
  entity?: string;
}) {
  const [term, setTerm] = useState(""),
    [rows, setRows] = useState<Row[]>([]),
    [error, setError] = useState("");
  return (
    <div>
      <label className="br-field">
        Find existing {kind}
        <input
          className="br-input"
          aria-label={`Find ${kind} for opening`}
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
      </label>
      <button
        className="br-btn"
        type="button"
        onClick={() =>
          void fetch(
            `/api/bridge/identities/search?${new URLSearchParams({ kind, q: term, entity })}`,
            { cache: "no-store" },
          )
            .then(data)
            .then(setRows)
            .catch((e) => setError(e.message))
        }
      >
        Find existing master
      </button>
      {error ? <p role="alert">{error}</p> : null}
      <select
        className="br-select"
        aria-label={`Opening ${kind} master`}
        value={value}
        onChange={(e) =>
          change(
            e.target.value,
            rows.find((r) => r.id === e.target.value)?.name || "",
          )
        }
      >
        <option value="">Choose a verified master</option>
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
    </div>
  );
}
function OpeningEditor({
  state,
  command,
  busy,
  loadDocument,
}: {
  state: State;
  command: Command;
  busy: boolean;
  loadDocument: (id: string) => void;
}) {
  const initial = state.openings.find((r) => r.status === "draft"),
    active = state.openings.find((r) => r.status === "active");
  const [capture] = useState(
      initial?.capture_id || state.company!.head_capture,
    ),
    [savedSignature, setSavedSignature] = useState(
      initial
        ? JSON.stringify([
            initial.company_entity_id,
            initial.cutover_at,
            initial.bridge_opening_lines,
          ])
        : "",
    ),
    [existingStock, setExistingStock] = useState("");
  const [review] = useState(() => initial?.id || crypto.randomUUID()),
    [revision, setRevision] = useState(initial?.revision || 0),
    [entity, setEntity] = useState(initial?.company_entity_id || ""),
    [cutover, setCutover] = useState(
      initial?.cutover_at
        ? new Date(initial.cutover_at).toISOString().slice(0, 19)
        : new Date().toISOString().slice(0, 19),
    ),
    [lines, setLines] = useState<Row[]>(
      initial?.bridge_opening_lines?.map((l: Row) => ({
        id: l.id,
        kind: l.kind,
        state: l.state,
        note: l.note,
        facts: l.facts,
        documentId: l.document_id,
      })) || [],
    ),
    [kind, setKind] = useState("stock"),
    [lineState, setLineState] = useState("verified"),
    [product, setProduct] = useState(""),
    [productName, setProductName] = useState(""),
    [location, setLocation] = useState(""),
    [classification, setClassification] = useState(""),
    [tracking, setTracking] = useState("aggregate"),
    [quantity, setQuantity] = useState(""),
    [unit, setUnit] = useState("pcs"),
    [ownership, setOwnership] = useState("business"),
    [cost, setCost] = useState(""),
    [price, setPrice] = useState(""),
    [attached, setAttached] = useState(false),
    [note, setNote] = useState(""),
    [description, setDescription] = useState(""),
    [source, setSource] = useState(""),
    [partyId, setPartyId] = useState(""),
    [partyName, setPartyName] = useState(""),
    [canonicalParty, setCanonicalParty] = useState(""),
    [reference, setReference] = useState(""),
    [original, setOriginal] = useState(""),
    [settled, setSettled] = useState(""),
    [adjusted, setAdjusted] = useState("0"),
    [opening, setOpening] = useState(""),
    [side, setSide] = useState("customer"),
    [localError, setLocalError] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const stock = ["stock", "custody"].includes(kind),
    financial = ["receivable", "payable", "advance"].includes(kind),
    detail = state.detail?.id === source ? state.detail : null;
  function add() {
    try {
      if (note.trim().length < 3)
        throw Error("Record how the current facts were verified.");
      const id = crypto.randomUUID();
      let facts: Row;
      if (stock) {
        if (
          !product ||
          !location ||
          !classification ||
          !Number.isFinite(Number(quantity)) ||
          quantity === ""
        )
          throw Error(
            "Choose the actual item, classification, location and verified count.",
          );
        facts = {
          productId: product,
          productName,
          locationId: location,
          classification,
          tracking,
          quantity: Number(quantity),
          unit,
          ownership,
          basis: "verified_count",
          labelAttached: attached,
          existingStockId: existingStock || null,
          costPrice: cost === "" ? null : Number(cost),
          sellingPrice: price === "" ? null : Number(price),
        };
      } else if (financial) {
        const payload = detail?.record?.payload || {},
          party =
            partyId || nativeText(payload.customer_id ?? payload.vendor_id),
          name =
            partyName ||
            nativeText(
              payload.PARTYLEDGERNAME ??
                payload.customer_name ??
                payload.vendor_name,
            );
        if (!party || !name)
          throw Error("Choose the original party identity and name.");
        facts = {
          partySourceId: party,
          partyName: name,
          canonicalPartyId: canonicalParty || null,
          billReference: reference,
          side,
        };
        if (kind === "advance") facts.remainingMinor = minor(opening);
        else {
          if (!source) throw Error("Choose the original invoice or bill.");
          facts = {
            ...facts,
            originalMinor: minor(original),
            previouslySettledMinor: minor(settled),
            adjustedMinor: minor(adjusted),
            openingMinor: minor(opening),
          };
        }
      } else {
        if (!partyId || !description.trim())
          throw Error(
            "Record the actual party identity and current obligation.",
          );
        facts = {
          partySourceId: partyId,
          partyName,
          description,
          progress: "verified_remaining",
          remainingQuantity: quantity === "" ? null : Number(quantity),
          unit,
        };
      }
      setLines((old) => [
        ...old,
        {
          id,
          kind,
          state: lineState,
          note,
          facts,
          ...(source ? { documentId: source } : {}),
        },
      ]);
      setNote("");
      setConfirmed(false);
      setLocalError("");
    } catch (e) {
      setLocalError(
        e instanceof Error ? e.message : "Check the opening facts.",
      );
    }
  }
  const saved = state.openings.find((r) => r.id === review);
  const signature = JSON.stringify([entity, cutover, lines]);
  if (active)
    return (
      <>
        <h3>Approved opening position</h3>
        <p>
          Cutover {new Date(active.cutover_at).toLocaleString()}. New work
          follows the normal Purchase, Production and Sales workflows.
        </p>
        {active.bridge_opening_lines.map((l: Row) => (
          <OpeningLine
            key={l.id}
            line={l}
            state={state}
            busy={busy}
            command={command}
          />
        ))}
        <CohortPricing
          entity={active.company_entity_id}
          busy={busy}
          command={command}
          choose={(kind, value, change) => (
            <MasterChoice
              kind={kind}
              entity={active.company_entity_id}
              value={value}
              change={change}
            />
          )}
        />
        <p>
          History stays reference-only. A later source change must be reconciled
          before it affects an opening balance.
        </p>
      </>
    );
  return (
    <>
      <h3>Verify current opening position</h3>
      <p>
        Count what is actually present and verify outstanding bills, advances
        and work. Missing or conflicting facts must be resolved or explicitly
        excluded with a reason.
      </p>
      {localError ? <p role="alert">{localError}</p> : null}
      <label className="br-field">
        Branch
        <select
          className="br-select"
          aria-label="Opening branch"
          value={entity}
          onChange={(e) => setEntity(e.target.value)}
        >
          <option value="">Choose branch</option>
          {state.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className="br-field">
        Cutover time (UTC)
        <input
          className="br-input"
          aria-label="Opening cutover UTC"
          type="datetime-local"
          step={1}
          value={cutover}
          onChange={(e) => setCutover(e.target.value)}
        />
      </label>
      <label className="br-field">
        Current position
        <select
          className="br-select"
          value={kind}
          aria-label="Opening position kind"
          onChange={(e) => {
            setKind(e.target.value);
            setSource("");
          }}
        >
          {[
            "stock",
            "custody",
            "receivable",
            "payable",
            "advance",
            "customer_commitment",
            "wip",
            "discrepancy",
          ].map((k) => (
            <option key={k} value={k}>
              {k.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </label>
      {stock ? (
        <>
          <MasterChoice
            kind="product"
            value={product}
            change={(id, name) => {
              setProduct(id);
              setProductName(name);
            }}
          />
          <label className="br-field">
            Classification
            <select
              className="br-select"
              aria-label="Reviewed item classification"
              value={classification}
              onChange={(e) => setClassification(e.target.value)}
            >
              <option value="">Review the actual item type</option>
              {["garment", "fabric", "raw_material", "other"].map((k) => (
                <option key={k} value={k}>
                  {k.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <MasterChoice
            kind="location"
            entity={entity}
            value={location}
            change={(id) => setLocation(id)}
          />
          <label className="br-field">
            Ownership
            <select
              className="br-select"
              value={ownership}
              onChange={(e) => setOwnership(e.target.value)}
            >
              {["business", "customer", "supplier"].map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label className="br-field">
            Tracking
            <select
              className="br-select"
              value={tracking}
              onChange={(e) => setTracking(e.target.value)}
            >
              {["aggregate", "individual", "measured"].map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          {tracking === "individual" ? (
            <label className="br-field">
              Existing permanent stock ID
              <input
                className="br-input"
                value={existingStock}
                onChange={(e) => setExistingStock(e.target.value)}
                placeholder="Verified existing stock UUID"
              />
            </label>
          ) : null}
          {tracking === "individual" ? (
            <label className="br-field">
              <input
                className="br-input"
                type="checkbox"
                checked={attached}
                onChange={(e) => setAttached(e.target.checked)}
              />
              Identity established on the physical garment
            </label>
          ) : null}
          <label className="br-field">
            Verified acquisition cost, if known
            <input
              className="br-input"
              aria-label="Known opening acquisition cost"
              inputMode="decimal"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              placeholder="Unavailable"
            />
          </label>
          <label className="br-field">
            Verified selling price, if known
            <input
              className="br-input"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="Unavailable"
            />
          </label>
        </>
      ) : null}
      {!financial ? (
        <>
          <label className="br-field">
            Verified remaining quantity
            <input
              className="br-input"
              aria-label="Opening verified quantity"
              inputMode="decimal"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </label>
          <label className="br-field">
            Unit
            <input
              className="br-input"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              maxLength={20}
            />
          </label>
        </>
      ) : null}
      {!stock && !financial ? (
        <label className="br-field">
          Actual party identity
          <input
            className="br-input"
            aria-label="Opening obligation party identity"
            value={partyId}
            onChange={(e) => setPartyId(e.target.value)}
          />
        </label>
      ) : null}
      {!stock ? (
        <>
          <p>
            Use Historical reference search to find older originals; the opening
            draft stays open when switching layers.
          </p>
          <label className="br-field">
            Original source document, when recorded
            <select
              className="br-select"
              aria-label="Opening original document"
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                loadDocument(e.target.value);
              }}
            >
              <option value="">No original document available</option>
              {state.documents
                .filter((d) => d.dataset === "vouchers")
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} · {d.native_type}
                  </option>
                ))}
            </select>
          </label>
          <label className="br-field">
            Source party
            <select
              className="br-select"
              aria-label="Opening source party"
              value={partyId}
              onChange={(e) => {
                setPartyId(e.target.value);
                setPartyName(
                  state.documents.find((d) => d.source_id === e.target.value)
                    ?.name || "",
                );
              }}
            >
              <option value="">Choose source party, when recorded</option>
              {state.documents
                .filter((d) => d.dataset === "ledgers")
                .map((d) => (
                  <option key={d.id} value={d.source_id}>
                    {d.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="br-field">
            Actual party name
            <input
              className="br-input"
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
            />
          </label>
        </>
      ) : null}
      {financial ? (
        <>
          {kind === "advance" ? (
            <label className="br-field">
              Advance from
              <select
                className="br-select"
                value={side}
                onChange={(e) => setSide(e.target.value)}
              >
                <option value="customer">Customer</option>
                <option value="supplier">Supplier</option>
              </select>
            </label>
          ) : null}
          <MasterChoice
            kind={
              kind === "payable" || (kind === "advance" && side === "supplier")
                ? "supplier"
                : "customer"
            }
            value={canonicalParty}
            change={(id) => setCanonicalParty(id)}
          />
          <label className="br-field">
            Original bill or advance reference
            <input
              className="br-input"
              list="opening-bill-references"
              aria-label="Opening original bill reference"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
          <datalist id="opening-bill-references">
            {billReferences(detail?.record?.payload).map((ref) => (
              <option key={ref} value={ref} />
            ))}
          </datalist>
          {kind !== "advance" ? (
            <>
              <label className="br-field">
                Original invoice amount ₹
                <input
                  className="br-input"
                  inputMode="decimal"
                  value={original}
                  onChange={(e) => setOriginal(e.target.value)}
                />
              </label>
              <label className="br-field">
                Already settled before cutover ₹
                <input
                  className="br-input"
                  inputMode="decimal"
                  value={settled}
                  onChange={(e) => setSettled(e.target.value)}
                />
              </label>
            </>
          ) : null}
          {kind !== "advance" ? (
            <label className="br-field">
              Credits or adjustments already recorded before cutover ₹
              <input
                className="br-input"
                aria-label="Opening prior adjustments"
                inputMode="decimal"
                value={adjusted}
                onChange={(e) => setAdjusted(e.target.value)}
              />
            </label>
          ) : null}
          <label className="br-field">
            {kind === "advance"
              ? "Verified unapplied advance ₹"
              : "Verified opening due ₹"}
            <input
              className="br-input"
              aria-label="Verified opening amount"
              inputMode="decimal"
              value={opening}
              onChange={(e) => setOpening(e.target.value)}
            />
          </label>
        </>
      ) : null}
      {!stock && !financial ? (
        <label className="br-field">
          Actual unfinished obligation or discrepancy
          <textarea
            className="br-textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
      ) : null}
      <label className="br-field">
        Verification state
        <select
          className="br-select"
          value={lineState}
          onChange={(e) => setLineState(e.target.value)}
        >
          {[
            "verified",
            "unavailable",
            "conflict",
            "unsupported",
            "excluded",
          ].map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </label>
      <label className="br-field">
        Verification evidence or exclusion reason
        <textarea
          className="br-textarea"
          aria-label="Opening verification evidence"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
        />
      </label>
      <button className="br-btn" disabled={busy} onClick={add}>
        Add reviewed position
      </button>
      <ul>
        {lines.map((l) => (
          <li key={l.id}>
            {l.kind.replaceAll("_", " ")} ·{" "}
            {l.facts.productName || l.facts.partyName || l.facts.description} ·{" "}
            {l.facts.quantity ??
              (l.facts.openingMinor != null
                ? money(l.facts.openingMinor)
                : l.state)}{" "}
            · {l.state}
            <button
              className="br-btn"
              onClick={() => {
                setLines((old) => old.filter((x) => x.id !== l.id));
                setConfirmed(false);
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <button
        className="br-btn"
        disabled={busy || !entity || !lines.length}
        onClick={() =>
          void command({
            action: "save_opening",
            companyId: state.company!.id,
            reviewId: review,
            entityId: entity,
            captureId: capture,
            revision,
            cutoverAt: new Date(cutover + "Z").toISOString(),
            lines,
          })
            .then((r) => {
              setRevision(r.revision);
              setSavedSignature(signature);
              setConfirmed(false);
            })
            .catch(() => {})
        }
      >
        Save opening review
      </button>
      {capture !== state.company!.head_capture ? (
        <p role="alert">
          A newer source snapshot is available. Reload and reverify the opening
          position before approval.
        </p>
      ) : null}
      {saved ? (
        <>
          <label className="br-field">
            <input
              className="br-input"
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            I verified the saved opening position and cutover. Activate it once.
          </label>
          <button
            className="br-btn primary"
            disabled={
              busy ||
              !confirmed ||
              savedSignature !== signature ||
              capture !== state.company!.head_capture
            }
            onClick={() =>
              void command({
                action: "activate_opening",
                reviewId: review,
                revision: saved.revision,
                requestHash: saved.request_hash,
              }).catch(() => {})
            }
          >
            Approve opening and cut over
          </button>
        </>
      ) : null}
    </>
  );
}
function OpeningLine({
  line,
  state,
  busy,
  command,
}: {
  line: Row;
  state: State;
  busy: boolean;
  command: Command;
}) {
  const [quantity, setQuantity] = useState(""),
    [attached, setAttached] = useState(false),
    [plan, setPlan] = useState<Row | null>(null),
    [result, setResult] = useState(false),
    operation = useRef<string | null>(null);
  return (
    <div className="br-card">
      <strong>
        {line.kind.replaceAll("_", " ")} ·{" "}
        {line.facts.productName ||
          line.facts.partyName ||
          line.facts.description ||
          "Reviewed position"}
      </strong>
      <p>
        {line.state} · {line.note}
      </p>
      {line.facts.quantity != null ? (
        <p>
          {line.facts.quantity} {line.facts.unit} at cutover ·{" "}
          {line.facts.ownership}
        </p>
      ) : null}
      {line.kind === "stock" &&
      line.facts.tracking === "aggregate" &&
      line.facts.classification === "garment" ? (
        <>
          <label className="br-field">
            Pieces to identify
            <input
              className="br-input"
              aria-label="Pieces to identify"
              type="number"
              min={1}
              max={500}
              disabled={!!plan}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </label>
          <button
            className="br-btn"
            disabled={busy || !quantity || !!plan}
            onClick={() => {
              operation.current ||= crypto.randomUUID();
              void command({
                action: "prepare_identity",
                lineId: line.id,
                operationId: operation.current,
                quantity: Number(quantity),
              })
                .then(setPlan)
                .catch(() => {});
            }}
          >
            Prepare permanent labels
          </button>
          {plan ? (
            <>
              <p>
                Prepared codes; stock is unchanged until attached-label
                confirmation.
              </p>
              <ul>
                {plan.pieces.map((p: Row) => (
                  <li key={p.id}>
                    <code>{p.barcode}</code>
                  </li>
                ))}
              </ul>
              <button
                className="br-btn"
                disabled={busy}
                onClick={() =>
                  void command({
                    action: "print_identity",
                    operationId: plan.id,
                  }).catch(() => {})
                }
              >
                Print prepared labels
              </button>
              <p>
                Repeat clicks reuse the same print request. Review uncertain
                output in the Bridge queue before an explicitly authorized
                reprint.
              </p>
              <label className="br-field">
                <input
                  className="br-input"
                  type="checkbox"
                  checked={attached}
                  onChange={(e) => setAttached(e.target.checked)}
                />
                I attached each prepared label to its actual garment
              </label>
              <button
                className="br-btn"
                disabled={busy || !attached || result}
                onClick={() =>
                  void command({
                    action: "identify",
                    lineId: line.id,
                    operationId: plan.id,
                    quantity: Number(quantity),
                    labelsAttached: true,
                  })
                    .then(() => setResult(true))
                    .catch(() => {})
                }
              >
                Confirm attached pieces
              </button>
              {result ? (
                <>
                  <p role="status">
                    Identified the prepared pieces. Total stock is unchanged.
                  </p>
                  <button
                    className="br-btn"
                    onClick={() => {
                      setQuantity("");
                      setAttached(false);
                      setPlan(null);
                      setResult(false);
                      operation.current = null;
                    }}
                  >
                    Identify another group
                  </button>
                </>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {line.kind === "custody" ? (
        <OpeningCustodyReceive
          line={line}
          busy={busy}
          command={command}
          choose={(kind, value, change) => (
            <MasterChoice
              kind={kind}
              entity={
                state.openings.find((r) => r.status === "active")
                  ?.company_entity_id
              }
              value={value}
              change={change}
            />
          )}
        />
      ) : null}
    </div>
  );
}
function HistoricalPayments({
  state,
  busy,
  command,
}: {
  state: State;
  busy: boolean;
  command: Command;
}) {
  const [side, setSide] = useState("receivable"),
    [party, setParty] = useState(""),
    [allocations, setAllocations] = useState<Record<string, string>>({}),
    [date, setDate] = useState(accountingToday()),
    [mode, setMode] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState(""),
    event = useRef<string | null>(null);
  const bills = state.bills.filter((b) => b.side === side),
    parties = [
      ...new Map(bills.map((b) => [b.party_source_id, b.party_name])).entries(),
    ];
  async function submit() {
    try {
      const rows = bills
        .filter((b) => b.party_source_id === party && allocations[b.line_id])
        .map((b) => ({
          lineId: b.line_id,
          amountMinor: minor(allocations[b.line_id]),
          revision: b.revision,
        }));
      if (!rows.length || rows.some((r) => r.amountMinor <= 0))
        throw Error("Allocate this payment to at least one original bill.");
      event.current ||= crypto.randomUUID();
      await command({
        action: "payment",
        companyId: state.company!.id,
        eventId: event.current,
        kind: side === "receivable" ? "receipt" : "supplier_payment",
        date,
        mode,
        allocations: rows,
      });
      event.current = null;
      setAllocations({});
      setConfirmed(false);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check the payment.");
    }
  }
  return (
    <>
      <h3>Opening bill balances</h3>
      {error ? <p role="alert">{error}</p> : null}
      <label className="br-field">
        Transaction
        <select
          className="br-select"
          aria-label="Historical payment direction"
          value={side}
          onChange={(e) => {
            setSide(e.target.value);
            setParty("");
            setAllocations({});
          }}
        >
          <option value="receivable">Customer collection</option>
          <option value="payable">Supplier payment</option>
        </select>
      </label>
      <label className="br-field">
        Original party
        <select
          className="br-select"
          aria-label="Historical payment party"
          value={party}
          onChange={(e) => {
            setParty(e.target.value);
            setAllocations({});
          }}
        >
          <option value="">Choose party</option>
          {parties.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {bills
        .filter((b) => b.party_source_id === party)
        .map((b) => (
          <div className="br-card" key={b.line_id}>
            <strong>{b.bill_reference}</strong>
            <p>
              Verified due {money(b.verified_due_minor)} · pending allocations{" "}
              {money(
                Number(b.reserved_minor) + Number(b.credit_reserved_minor || 0),
              )}
            </p>
            <label className="br-field">
              Allocate from this payment ₹
              <input
                className="br-input"
                aria-label={`Allocate ${b.bill_reference}`}
                inputMode="decimal"
                value={allocations[b.line_id] || ""}
                onChange={(e) => {
                  setAllocations((old) => ({
                    ...old,
                    [b.line_id]: e.target.value,
                  }));
                  setConfirmed(false);
                }}
              />
            </label>
            <button
              className="br-btn"
              disabled={busy || Number(b.reserved_minor) > 0}
              onClick={() =>
                void command({
                  action: "reconcile_bill",
                  lineId: b.line_id,
                  captureId: state.company!.head_capture,
                  note: "Owner reviewed the current source bill outstanding",
                }).catch(() => {})
              }
            >
              Reconcile from latest source
            </button>
            <HistoricalCorrection
              bill={b}
              entity={
                state.openings.find((r) => r.status === "active")
                  ?.company_entity_id
              }
              busy={busy}
              command={command}
              choose={(kind, value, change) => (
                <MasterChoice
                  kind={kind}
                  entity={
                    state.openings.find((r) => r.status === "active")
                      ?.company_entity_id
                  }
                  value={value}
                  change={change}
                />
              )}
            />
          </div>
        ))}
      <label className="br-field">
        Accounting date
        <input
          className="br-input"
          type="date"
          value={date}
          max={accountingToday()}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <label className="br-field">
        Configured payment method
        <input
          className="br-input"
          aria-label="Historical payment method"
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          placeholder="Use the method mapped in Bridge"
          maxLength={80}
        />
      </label>
      <label className="br-field">
        <input
          className="br-input"
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        One actual new payment, allocated to the selected original bills
      </label>
      <button
        className="br-btn primary"
        disabled={busy || !confirmed || !mode || !party}
        onClick={() => void submit()}
      >
        Record payment against original bills
      </button>
      <p>
        The original invoices and old payments are retained. Due changes after
        the accounting allocation is verified.
      </p>
      <h3>Payment status</h3>
      {state.events.map((e) => (
        <div key={e.id} className="br-card">
          <strong>
            {e.kind === "receipt"
              ? "Customer collection"
              : e.kind === "supplier_payment"
                ? "Supplier payment"
                : e.kind.replaceAll("_", " ")}{" "}
            · {money(e.amount_minor)}
          </strong>
          <p>
            {e.status} · {e.accounting_date}
          </p>
          {e.error ? <p role="alert">{e.error}</p> : null}
          {["blocked", "uncertain"].includes(e.status) ? (
            <button
              className="br-btn"
              disabled={busy}
              onClick={() =>
                void command({
                  action: "recheck_payment",
                  eventId: e.id,
                }).catch(() => {})
              }
            >
              Recheck original posting
            </button>
          ) : null}
        </div>
      ))}
      <h3>Existing advances</h3>
      {state.openings
        .filter((r) => r.status === "active")
        .flatMap((r) =>
          r.bridge_opening_lines
            .filter((l: Row) => l.kind === "advance")
            .map((line: Row) => (
              <AdvanceUse
                key={line.id}
                line={line}
                balance={state.advances?.find((a) => a.line_id === line.id)}
                applications={state.applications}
                busy={busy}
                command={command}
              />
            )),
        )}
    </>
  );
}
function AdvanceUse({
  line,
  applications,
  busy,
  command,
  balance,
}: {
  line: Row;
  balance?: Row;
  applications: Row[];
  busy: boolean;
  command: Command;
}) {
  const [link, setLink] = useState(""),
    [amount, setAmount] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState(""),
    operation = useRef<string | null>(null);
  const used = applications
    .filter((a) => a.line_id === line.id)
    .reduce((n, a) => n + Number(a.amount_minor), 0);
  return (
    <div className="br-card">
      <strong>{line.facts.partyName || "Verified advance"}</strong>
      <p>
        Unallocated after recorded applications:{" "}
        {money(
          balance?.remaining_minor ?? Number(line.facts.remainingMinor) - used,
        )}
      </p>
      <label className="br-field">
        New issued invoice link
        <input
          className="br-input"
          aria-label="New invoice for opening advance"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
      </label>
      <label className="br-field">
        Apply existing advance ₹
        <input
          className="br-input"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <label className="br-field">
        <input
          className="br-input"
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        Apply the existing money; do not record another receipt
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <button
        className="br-btn"
        disabled={busy || !confirmed || !link || !amount}
        onClick={() => {
          try {
            const targetId = link.match(
              /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
            )?.[0];
            if (!targetId)
              throw Error("Paste the link to the new issued invoice.");
            operation.current ||= crypto.randomUUID();
            void command({
              action: "apply_advance",
              lineId: line.id,
              targetId,
              operationId: operation.current,
              amountMinor: minor(amount),
            })
              .then(() => {
                setAmount("");
                setConfirmed(false);
                operation.current = null;
              })
              .catch(() => {});
          } catch (e) {
            setError(e instanceof Error ? e.message : "Check the allocation.");
          }
        }}
      >
        Apply existing advance
      </button>
      {applications
        .filter((a) => a.line_id === line.id)
        .map((a) => (
          <p key={a.id}>
            {money(a.amount_minor)} · {a.status}
            {a.error ? ` · ${a.error}` : ""}
            {["blocked", "uncertain"].includes(a.status) ? (
              <button
                className="br-btn"
                disabled={busy}
                onClick={() =>
                  void command({
                    action: "recheck_advance",
                    operationId: a.id,
                  }).catch(() => {})
                }
              >
                Recheck original allocation
              </button>
            ) : null}
          </p>
        ))}
    </div>
  );
}

function ReadSchedule({
  company,
  busy,
  command,
}: {
  company: Row;
  busy: boolean;
  command: Command;
}) {
  const [enabled, setEnabled] = useState(!!company.read_enabled),
    [minutes, setMinutes] = useState(
      String(company.read_interval_minutes || 60),
    );
  return (
    <details>
      <summary>Repeated source read checks</summary>
      <p>
        Read-only changes are compared and retained. This never activates
        opening stock or replays money.
      </p>
      <label className="br-field">
        <input
          className="br-input"
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        Enable repeated source checks for this company
      </label>
      <label className="br-field">
        Interval in minutes
        <input
          className="br-input"
          type="number"
          min={30}
          max={1440}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
      </label>
      <button
        className="br-btn"
        disabled={busy}
        onClick={() =>
          void command({
            action: "read_schedule",
            companyId: company.id,
            enabled,
            minutes: Number(minutes),
          }).catch(() => {})
        }
      >
        Save source read schedule
      </button>
      {company.read_error ? <p role="alert">{company.read_error}</p> : null}
      <p>
        Tally needs the paired Bridge running; Zoho needs the protected cloud
        scheduler.
      </p>
    </details>
  );
}
