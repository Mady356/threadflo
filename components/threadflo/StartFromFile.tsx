"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { FieldChoice, StartChoices, StartFromFileResult } from "@/lib/server/start-from-files";
import { isMasterKind, masterLists, maxCsvBytes, type MasterKind } from "@/lib/threadflo/master-csv";
import { Alert, Button, Screen } from "./ui";

/** The chosen file and every answer about it. It lives above this step, so coming back from the review finds it as it was. */
export type OwnFile = {
  kind: MasterKind;
  /** A copy of the bytes: the browser refuses to send a chosen file that was saved again in Excel in the meantime. */
  file: { name: string; bytes: ArrayBuffer } | null;
  choices: StartChoices;
  /** What the server last answered, and the choices and branch it answered for. */
  read: { choices: StartChoices; entity: string; result: StartFromFileResult } | null;
};

const unreachable = "Could not reach threadflo. Check your connection and try again.";
/** Answers that are about the file itself. Sending the same file again would get the same answer. */
const aboutTheFile = [400, 413, 415, 422];
/** Up to this many rows are ticked one by one, each with its name. Longer lists are ticked in one go. */
const tickEach = 6;
const spreadsheet = ".xlsx,.csv,text/csv,text/comma-separated-values,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const number = (value: number) => value.toLocaleString("en-IN");

function Pick({ label, name, note, value, options, onChange }: {
  label: string;
  /** Read aloud for the select; defaults to the label. */
  name?: string;
  /** Why this one needs a look. Shown on its own line under the answer. */
  note?: string | null;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const noteId = useId();
  return (
    <label className={"tf-field" + (note ? " tf-watch" : "")}>
      <span>{label}</span>
      <select aria-label={name || label} aria-describedby={note ? noteId : undefined} value={value} onChange={event => onChange(event.target.value)}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      {note ? <small id={noteId}>{note}</small> : null}
    </label>
  );
}

function Tick({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="tf-own-file-tick">
      <input type="checkbox" checked={checked} onChange={event => onChange(event.currentTarget.checked)} />
      <span>{label}</span>
    </label>
  );
}

function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The step before the review for a shop's own Excel or CSV: pick the file, check what was understood, then hand the
 * result to the existing review. Nothing is saved here; the server reads the file again for each change.
 */
export function StartFromFile({ entity, own, onChange, kinds, message, onReview, onClose }: {
  entity: string;
  own: OwnFile;
  onChange: Dispatch<SetStateAction<OwnFile | null>>;
  kinds: MasterKind[];
  /** Why the review sent the person back here, when it did. */
  message: string;
  onReview: (kind: MasterKind, files: File[]) => void;
  onClose: () => void;
}) {
  const { kind, file, choices } = own;
  const result = own.read?.result ?? null;
  // Only an answer to the choices on screen may go to the review.
  const current = own.read?.choices === choices && own.read.entity === entity;
  const input = useRef<HTMLInputElement>(null);
  const turn = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<{ text: string; again: boolean } | null>(null);
  const reading = Boolean(file) && !current && !error;

  useEffect(() => {
    if (!file || current) return;
    const control = new AbortController();
    let timedOut = false;
    // Longer than the other import calls: on a weak connection the whole file has to go up first.
    const timer = window.setTimeout(() => { timedOut = true; control.abort(); }, 60_000);
    async function read(bytes: ArrayBuffer) {
      let failed: { text: string; again: boolean } | null = null, body: (StartFromFileResult & { error?: string }) | null = null;
      try {
        const params = new URLSearchParams({ entity, kind, choices: JSON.stringify(choices) });
        const response = await fetch("/api/workspace/start-from-files?" + params, { method: "POST", body: bytes, cache: "no-store", signal: control.signal });
        body = await response.json().catch(() => null);
        if (!response.ok || !body) failed = { text: body?.error || "This file could not be read. Try again.", again: !aboutTheFile.includes(response.status) };
      } catch { failed = { text: unreachable, again: true }; }
      window.clearTimeout(timer);
      if (control.signal.aborted && !timedOut) return;
      if (failed || !body) { setError(failed); return; }
      const answer = body;
      onChange(value => value && { ...value, read: { choices, entity, result: answer } });
    }
    setError(null);
    void read(file.bytes);
    return () => { window.clearTimeout(timer); control.abort(); };
  }, [entity, file, kind, choices, attempt, current, onChange]);

  const setChoices = (change: (choices: StartChoices) => StartChoices) =>
    onChange(value => value && { ...value, choices: change(value.choices) });

  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    const mine = ++turn.current;
    const put = (next: OwnFile["file"]) => onChange(value => value && { ...value, file: next, choices: {}, read: null });
    put(null);
    setError(null);
    if (chosen.size > maxCsvBytes) { setError({ text: "Choose a file up to 2 MB.", again: false }); return; }
    const bytes = await chosen.arrayBuffer().catch(() => null);
    if (turn.current !== mine) return;
    if (bytes) put({ name: chosen.name, bytes });
    else setError({ text: "This file could not be opened. Choose it again.", again: false });
  }

  const sheet = choices.sheet ?? result?.sheet, headerRow = choices.headerRow ?? result?.headerRow;
  // Another sheet or another row of names was chosen: the columns on screen are still the old ones.
  const moved = Boolean(result && !current && (sheet !== result.sheet || headerRow !== result.headerRow));
  const shown = result && !moved ? result : null;
  const sheets = result?.sheets.filter(candidate => candidate.rows > 0) || [];
  const columnOf = (field: FieldChoice) => choices.columns && Object.hasOwn(choices.columns, field.field) ? choices.columns[field.field] : field.column;
  const found = shown?.fields.filter(field => field.required || field.guess !== null || field.alternatives.length > 0) || [];
  const missing = shown?.fields.filter(field => !found.includes(field)) || [];
  const parts = shown?.parts || [];

  const columnPick = (field: FieldChoice) => <Pick key={field.field} label={field.field} name={"Column for " + field.field}
    note={field.note || (field.required && columnOf(field) === null ? "Needed" : null)}
    value={String(columnOf(field) ?? "")}
    options={[{ value: "", label: "Leave empty" }, ...(shown?.columns || []).map(column => ({ value: String(column.index), label: column.label }))]}
    onChange={value => setChoices(before => ({
      ...before, sheet, headerRow, columns: { ...before.columns, [field.field]: value === "" ? null : Number(value) },
    }))} />;
  const tickRow = (row: number, on: boolean) => setChoices(before => {
    const include = (before.include || []).filter(value => value !== row);
    return { ...before, include: on ? [...include, row] : include };
  });
  const tickCase = (id: string, on: boolean) => setChoices(before => {
    const includeCases = (before.includeCases || []).filter(value => value !== id);
    return { ...before, includeCases: on ? [...includeCases, id] : includeCases };
  });
  const ticked = (id: string, row: number) => Boolean(choices.includeCases?.includes(id) || choices.include?.includes(row));

  const pick = () => input.current?.click();
  // No file yet, or one that cannot be used: choosing a file is the only thing to do.
  const footer = !file || (error && !error.again && !result) ? <Button variant="primary" onClick={pick}>{error ? "Choose another file" : "Choose file"}</Button>
    : <>
      <Button onClick={pick}>Choose another file</Button>
      {error?.again ? <Button variant="primary" onClick={() => setAttempt(value => value + 1)}>Try again</Button>
        : <Button variant="primary" loading={reading} disabled={!current || !parts.length} onClick={() => {
          // The review names the person's own file, not a made-up one.
          const name = file.name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 240) || "Your file";
          onReview(kind, parts.map(part => new File([part.csv], name, { type: "text/csv" })));
        }}>{reading ? "Reading your file…" : "Review import"}</Button>}
    </>;

  return (
    <Screen className="tf-import-task tf-own-file" detail title="Your own file" onBack={onClose} footer={footer}>
      <input ref={input} className="tf-file" aria-label="Choose your Excel or CSV file" type="file" accept={spreadsheet} onChange={event => {
        const chosen = event.currentTarget.files?.[0];
        // Cleared so the same file can be chosen again after it was corrected.
        event.currentTarget.value = "";
        void choose(chosen);
      }} />
      {file ? <div className="tf-import-file">
        <p>{file.name}</p>
        <p>{masterLists[kind].label}{shown ? " · " + number(shown.counts.read) + (shown.counts.read === 1 ? " row" : " rows") : ""}</p>
      </div> : <p className="tf-cap">Choose an Excel (.xlsx) or CSV file up to 2 MB. Nothing is saved until you review and confirm.</p>}
      {message ? <Alert title={message} tone="urgent" /> : null}

      <div className="tf-fields">
        <Pick label="What is in this file" value={kind} options={kinds.map(value => ({ value, label: masterLists[value].label }))}
          onChange={value => { if (isMasterKind(value)) onChange(before => before && { ...before, kind: value, choices: {}, read: null }); }} />
        {result && sheets.length > 1 ? <Pick label="Sheet" value={String(sheet)}
          options={sheets.map(candidate => ({ value: String(candidate.index), label: candidate.name }))}
          onChange={value => setChoices(() => ({ sheet: Number(value) }))} /> : null}
        {result ? <Pick label="Row with column names" value={String(headerRow)}
          options={result.headerRows.map(row => ({ value: String(row.row), label: "Row " + row.row + ": " + row.text }))}
          onChange={value => setChoices(() => ({ sheet, headerRow: Number(value) }))} /> : null}
      </div>

      {error ? <Alert title={error.text} tone="urgent" /> : null}
      {file && !shown && !error ? <Alert title="Reading your file">Nothing is saved yet.</Alert> : null}

      {shown ? <>
        {/* After an error the counts are those of the last answer, not of what is chosen now. */}
        {error ? null : <Alert title={shown.blocked || number(shown.counts.ready) + " of " + number(shown.counts.read) + " rows ready"}
          tone={shown.blocked || shown.counts.correct || shown.review.length ? "watch" : "neutral"}>
          {shown.counts.leftOut.length || shown.notes.length ? <ul>
            {shown.counts.leftOut.map(entry => <li key={entry.reason}>{number(entry.rows)} left out: {entry.reason.toLowerCase()}</li>)}
            {shown.notes.map(note => <li key={note}>{note}</li>)}
          </ul> : null}
        </Alert>}

        <section className="tf-stack">
          <h2 className="tf-eyebrow">Columns found</h2>
          <div className="tf-fields">{found.map(columnPick)}</div>
          {missing.length ? <details className="tf-disclosure">
            <summary>
              <span className="tf-grow">Not found in this file
                <small>{missing.filter(field => columnOf(field) === null).map(field => field.field).join(", ") || "All chosen"}</small>
              </span>
              <ChevronDown aria-hidden="true" />
            </summary>
            <div className="tf-disclosure-body"><div className="tf-fields">{missing.map(columnPick)}</div></div>
          </details> : null}
        </section>

        {shown.review.length ? <section className="tf-stack">
          <h2 className="tf-eyebrow">Needs a look</h2>
          <p className="tf-cap">These rows are left out unless you tick them. Nothing is merged.</p>
          <ul className="tf-own-file-list">
            {shown.review.map(item => <li key={item.id}>
              <span>{item.text}</span>
              {item.rows.length <= tickEach
                ? item.rows.map(row => <Tick key={row.row} label={row.row + ". " + row.text} checked={ticked(item.id, row.row)} onChange={on => tickRow(row.row, on)} />)
                : <Tick label={"Include these " + number(item.rows.length) + " rows"} checked={item.rows.every(row => ticked(item.id, row.row))} onChange={on => tickCase(item.id, on)} />}
            </li>)}
          </ul>
        </section> : null}

        {shown.preview.rows.length ? <section className="tf-stack">
          <h2 className="tf-eyebrow">First rows, as they will be imported</h2>
          <div className="tf-own-file-preview" tabIndex={0} role="group" aria-label="First rows, as they will be imported">
            <table>
              <thead><tr><th scope="col">Row</th>{shown.preview.headers.map(header => <th scope="col" key={header}>{header}</th>)}</tr></thead>
              <tbody>{shown.preview.rows.map(row => <tr key={row.row}>
                <td>{row.row}</td>{row.values.map((value, index) => <td key={index}>{value}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
        </section> : null}

        {shown.notImported.length ? <section className="tf-stack">
          <h2 className="tf-eyebrow">Not imported</h2>
          <ul className="tf-own-file-list">{shown.notImported.map(line => <li key={line}>{line}</li>)}</ul>
        </section> : null}

        {parts.length === 1 ? <Button onClick={() => save(parts[0].name, parts[0].csv)}>Download as threadflo CSV</Button> : null}
        {parts.length > 1 ? <details className="tf-disclosure">
          <summary>
            <span className="tf-grow">Download as threadflo CSV<small>{parts.length} files of up to 500 rows</small></span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <div className="tf-disclosure-body">{parts.map((part, index) => <Button key={part.name} onClick={() => save(part.name, part.csv)}>
            {"Part " + (index + 1) + " of " + parts.length + " · " + number(part.rows) + (part.rows === 1 ? " row" : " rows")}
          </Button>)}</div>
        </details> : null}
      </> : null}
    </Screen>
  );
}
