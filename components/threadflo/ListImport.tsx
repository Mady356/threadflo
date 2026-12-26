"use client";

import { useEffect, useState, type ReactNode } from "react";
import { writeCsv } from "@/lib/threadflo/csv";
import { isMasterKind, masterLists, maxCsvBytes, type MasterImport, type MasterKind } from "@/lib/threadflo/master-csv";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { StartFromFile, type OwnFile } from "./StartFromFile";
import { ActionLink, Alert, Button, Field, NavigationRow, Screen } from "./ui";
import "./list-import.css";

type ImportIdentity = Pick<MasterImport, "id" | "kind">;
type Task = "review" | "confirm" | "check";

class ImportRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function importUrl(entity: string, ref: ImportIdentity, params: Record<string, string> = {}) {
  return "/api/workspace/master-imports?" + new URLSearchParams({ entity, ...ref, ...params });
}

async function getImport(url: string, options?: RequestInit): Promise<MasterImport> {
  const response = await fetch(url, { ...options, cache: "no-store", signal: AbortSignal.timeout(30_000) });
  const result = await response.json();
  if (!response.ok) throw new ImportRequestError(result.error || "Could not verify the import.", response.status);
  return result;
}

function saveCsv(name: string, rows: readonly (readonly string[])[]) {
  const url = URL.createObjectURL(new Blob([writeCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function remembered(key: string): ImportIdentity | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    return value && typeof value.id === "string" && isMasterKind(value.kind) ? value : null;
  } catch { return null; }
}

const count = (amount: number, name: string) => amount + " " + name + (amount === 1 ? "" : "s");

export function ListImport({ entity, actor, canImport, vyapar = false, children }: {
  entity: string;
  actor: string;
  canImport: { items: boolean; supplier: boolean; customer: boolean };
  vyapar?: boolean;
  children: ReactNode;
}) {
  const key = "threadflo:merchant-import:" + actor + ":" + entity;
  const [kind, setKind] = useState<MasterKind>("items");
  const [ref, setRef] = useState<ImportIdentity | null>(null);
  const [report, setReport] = useState<MasterImport | null>(null);
  const [task, setTask] = useState<Task | null>(null);
  const [interrupted, setInterrupted] = useState(false);
  const [message, setMessage] = useState("");
  const [filename, setFilename] = useState("");
  // The shop's own file with the answers about it, and the parts made from it, waiting their turn. Kept in this tab only.
  const [own, setOwn] = useState<OwnFile | null>(null);
  const [queue, setQueue] = useState<{ files: File[]; at: number } | null>(null);
  const ownFiles = useWorkspaceBootstrap().data?.flags?.startFromFiles === true;
  useEffect(() => { setRef(remembered(key)); }, [key]);

  function remember(value: ImportIdentity | null) {
    setRef(value);
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch { /* The in-memory identity still supports recovery in this tab. */ }
  }

  function leave(clear: boolean) {
    if (clear) { remember(null); setQueue(null); }
    setReport(null);
    setInterrupted(false);
    setMessage("");
  }

  async function review(file: File, as: MasterKind = kind, fromOwnFile = false) {
    setMessage("");
    if (file.size > maxCsvBytes) { setMessage("Choose a CSV up to 2 MB."); return; }
    const next = { id: crypto.randomUUID(), kind: as };
    remember(next);
    setFilename(file.name);
    setTask("review");
    try {
      // Rows made from the shop's own file keep the row numbers they have there.
      const params = { action: "review", file: file.name, ...(fromOwnFile ? { rows: "original" } : {}) };
      setReport(await getImport(importUrl(entity, next, params), { method: "POST", body: file }));
    } catch (error) {
      if (error instanceof ImportRequestError && error.status < 500 && error.status !== 409) {
        remember(null);
        setQueue(null);
        setMessage(error.message);
      } else setInterrupted(true);
    } finally { setTask(null); }
  }

  /** A CSV made from the shop's own file goes through the same review as an uploaded one, a part at a time. */
  function reviewParts(as: MasterKind, files: File[], at = 0) {
    if (!files[at] || task) return;
    setKind(as);
    setReport(null);
    setInterrupted(false);
    setQueue(files.length > 1 ? { files, at } : null);
    void review(files[at], as, true);
  }

  async function check() {
    if (!ref || task) return;
    setMessage("");
    setTask("check");
    try {
      const saved = await getImport(importUrl(entity, ref));
      setReport(saved);
      setInterrupted(false);
    } catch (error) {
      if (error instanceof ImportRequestError && error.status === 404) {
        leave(true);
        setMessage("This import was not found. Choose the file to start a new review.");
      } else {
        setInterrupted(true);
        if (error instanceof ImportRequestError && error.status < 500) setMessage(error.message);
      }
    } finally { setTask(null); }
  }

  async function confirm() {
    if (!report || task) return;
    setTask("confirm");
    setMessage("");
    try {
      let saved = report;
      do {
        saved = await getImport(importUrl(entity, { id: saved.id, kind: saved.kind }, { action: "confirm" }), { method: "POST" });
        setReport(saved);
      } while (saved.rows.some(row => row.state === "pending"));
    } catch (error) {
      setInterrupted(true);
      if (error instanceof ImportRequestError && error.status < 500) setMessage(error.message);
    } finally { setTask(null); }
  }

  const list = masterLists[report?.kind ?? ref?.kind ?? kind];
  const created = report?.rows.filter(row => row.state === "created").length || 0;
  const exists = report?.rows.filter(row => row.state === "exists").length || 0;
  const corrections = report?.rows.filter(row => row.state === "correction").length || 0;
  const pending = report?.rows.filter(row => row.state === "pending").length || 0;
  const issue = message && <Alert title={message} tone="urgent" />;
  const taskScreen = !!report || interrupted || task === "review";
  const ownKinds = (Object.keys(masterLists) as MasterKind[]).filter(value => canImport[value]);
  const part = queue ? "Part " + (queue.at + 1) + " of " + queue.files.length : "";
  const nextPart = queue && queue.at + 1 < queue.files.length ? queue.at + 1 : 0;
  const canUseOwn = ownFiles && !ref && Boolean(entity) && ownKinds.length > 0;

  if (own && canUseOwn && !taskScreen) return (
    <StartFromFile entity={entity} own={own} onChange={setOwn} kinds={ownKinds} message={message} onReview={reviewParts}
      onClose={() => { setOwn(null); setMessage(""); }} />
  );
  if (!taskScreen) return (
    <Screen title="Import / export" back="/more/settings" detail>
      <section className="tf-stack">
        <h2 className="tf-eyebrow">Import</h2>
        {vyapar ? <NavigationRow title="From Vyapar" detail="Items, customers and suppliers from a backup" href="/more/import-export/vyapar" /> : null}
        <div className="tf-fields">
          <Field label="Import list" value={kind} options={Object.entries(masterLists).map(([value, list]) => ({ value, label: list.label }))}
            onChange={value => { if (isMasterKind(String(value))) { setKind(String(value) as MasterKind); setMessage(""); } }} />
        </div>
        {canUseOwn ? <Button onClick={() => {
          setOwn({ kind: canImport[kind] ? kind : ownKinds[0], file: null, choices: {}, read: null });
          setMessage("");
        }}>Use your own Excel or CSV</Button> : null}
        <p className="tf-cap">Choose a UTF-8 CSV up to 2 MB and 500 rows. Only Name is required.</p>
        <Button onClick={() => saveCsv("threadflo-" + kind + "-template.csv", [masterLists[kind].headers])}>Download CSV template</Button>
        {ref ? <Button onClick={check} loading={task === "check"}>{task === "check" ? "Checking import…" : "Check previous import"}</Button>
          : canImport[kind] && entity ? (
            <input aria-label="Choose CSV file" type="file" accept=".csv,text/csv" onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) { setQueue(null); void review(file); }
            }} />
          ) : <Alert title={entity ? "Your role cannot import this list" : "Choose a branch to import"} tone="watch" />}
        {issue}
      </section>
      {children}
    </Screen>
  );

  // Nothing is saved until confirmation starts, so leaving an unconfirmed review frees the file picker, or goes back to the
  // shop's own file. Once something may be saved, the original import has to be checked first.
  const unsaved = Boolean(report && !report.confirmed && !interrupted);
  const abandon = () => { if (!unsaved) setOwn(null); leave(unsaved); };
  const finish = () => { setOwn(null); leave(true); };
  const back = <Button disabled={!!task} onClick={abandon}>{own && unsaved ? "Back to your file" : "Back to settings"}</Button>;
  const done = <Button onClick={finish}>Done</Button>;
  const file = <div className="tf-import-file">
    <p>{report?.file || filename || "CSV import"}</p>
    <p>{list.label}{report ? " · " + count(report.rows.length, "row") : ""}{part ? " · " + part : ""}</p>
  </div>;
  if (interrupted) return (
    <Screen className="tf-import-task" detail title="Import list" onBack={abandon}
      footer={<>{back}<Button variant="primary" onClick={check} loading={task === "check"}>{task === "check" ? "Checking import…" : "Check import"}</Button></>}>
      {file}
      <Alert title="Import not yet confirmed" tone="watch"><p>{message || "Connection interrupted."}</p></Alert>
      <p className="tf-cap">Some rows may already be saved. Check the original import before trying again.</p>
    </Screen>
  );
  if (!report) return (
    <Screen className="tf-import-task" detail title="Import list">
      {file}
      <Alert title="Checking CSV">Reading your file and checking for matching records.</Alert>
    </Screen>
  );
  if (!report.confirmed || pending || task === "confirm") {
    const status = { created: "Created", exists: "Already exists", correction: "Needs correction", pending: report.confirmed ? "Not yet confirmed" : "Ready to import" };
    const confirmLabel = report.confirmed ? "Resume import" : pending ? "Confirm " + count(pending, "row") : "Confirm review";
    return (
      <Screen className="tf-import-task" detail title="Import list" onBack={task ? undefined : abandon}
        footer={<>{back}<Button variant="primary" loading={task === "confirm"} onClick={confirm}>
          {task === "confirm" ? "Confirming import…" : confirmLabel}
        </Button></>}>
        {file}
        <Alert title={report.confirmed ? "Import in progress" : "Review before confirming"}>
          {report.confirmed ? count(pending, "row") + " still to confirm." : "We’ll check each row again before saving it."}
        </Alert>
        {issue}
        <dl className="tf-import-rows">
          {report.rows.map(row => <div key={row.number}>
            <dt>{row.number}. {row.name || "Unnamed row"}</dt>
            <dd>{status[row.state]}{row.reason ? <small>{row.reason}</small> : null}</dd>
          </div>)}
        </dl>
      </Screen>
    );
  }

  const partial = exists + corrections > 0;
  const noun = report.kind === "items" ? "items" : list.label.toLowerCase();
  return (
    <Screen className="tf-import-task" detail title="Import list" onBack={finish}
      footer={<>{done}{queue && nextPart
        ? <Button variant="primary" onClick={() => reviewParts(report.kind, queue.files, nextPart)}>
          {"Review part " + (nextPart + 1) + " of " + queue.files.length}
        </Button>
        : <ActionLink variant="primary" href={list.href} onClick={() => remember(null)}>
          {partial && created ? "View imported " + noun : "View " + noun}
        </ActionLink>}</>}>
      {file}
      <Alert title={count(created, list.noun) + " imported"} tone={partial ? "watch" : "neutral"}>
        <p>{partial ? count(exists + corrections, "row") + (exists + corrections === 1 ? " was" : " were") + " not created." : "Saved to " + list.destination + "."}</p>
      </Alert>
      {partial ? <dl className="tf-import-counts">
        <div><dt>Created</dt><dd>{created}</dd></div>
        <div><dt>Already exist</dt><dd>{exists}</dd></div>
        <div><dt>Need correction</dt><dd>{corrections}</dd></div>
      </dl> : null}
      {report.kind === "items" || partial ? <p className="tf-cap">
        {partial ? "Existing " + noun + " were left unchanged." : "Catalogue entries only."}
        {report.kind === "items" ? " No stock was added." : ""}
      </p> : null}
      {queue && nextPart ? <p className="tf-cap">{count(queue.files.length - nextPart, "part")} of this file still to import.</p> : null}
      {corrections ? <NavigationRow title={"Download " + count(corrections, "row") + " to correct"}
        href={importUrl(entity, { id: report.id, kind: report.kind }, { download: "corrections" })} download /> : null}
      {partial ? <details className="tf-import-details"><summary>Row outcomes</summary>
        <dl className="tf-import-rows">
          {report.rows.map(row => <div key={row.number}>
            <dt>{row.number}. {row.name || "Unnamed row"}</dt>
            <dd>{row.state === "created" ? "Created" : row.state === "exists" ? "Already exists" : "Needs correction"}
              {row.reason ? <small>{row.reason}</small> : null}</dd>
          </div>)}
        </dl>
      </details> : null}
    </Screen>
  );
}
