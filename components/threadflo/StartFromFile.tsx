"use client";

import { useEffect, useState } from "react";
import type { StartChoices, StartFromFileResult } from "@/lib/server/start-from-files";
import { isMasterKind, masterLists, maxCsvBytes, type MasterKind } from "@/lib/threadflo/master-csv";
import { Alert, Button } from "./ui";

const unreachable = "Could not reach threadflo. Check your connection and try again.";

function Pick({ label, name, hint, watch, value, options, onChange }: {
  label: string;
  /** Read aloud for the select; defaults to the label. */
  name?: string;
  hint?: string;
  watch?: boolean;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className={"tf-field" + (watch ? " tf-watch" : "")}>
      <span>{label}{hint ? <small>{hint}</small> : null}</span>
      <select aria-label={name || label} value={value} onChange={event => onChange(event.target.value)}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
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
 * One panel on Import / export: pick the shop's own Excel or CSV, check what was understood, then hand the result
 * to the existing review. Nothing is saved here; the file is read again by the server for each change.
 */
export function StartFromFile({ entity, kind, kinds, onReview }: {
  entity: string;
  kind: MasterKind;
  kinds: MasterKind[];
  onReview: (kind: MasterKind, files: File[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileKind, setFileKind] = useState<MasterKind>(kinds.includes(kind) ? kind : kinds[0]);
  const [choices, setChoices] = useState<StartChoices>({});
  const [result, setResult] = useState<StartFromFileResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!file) return;
    const control = new AbortController();
    let timedOut = false;
    const timer = window.setTimeout(() => { timedOut = true; control.abort(); }, 30_000);
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ entity, kind: fileKind, choices: JSON.stringify(choices) });
    fetch("/api/workspace/start-from-files?" + params, { method: "POST", body: file, cache: "no-store", signal: control.signal })
      .then(async response => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error || "This file could not be read. Try again.");
        setResult(body);
      })
      .catch((failure: Error) => {
        if (control.signal.aborted && !timedOut) return;
        setError(timedOut || failure instanceof TypeError ? unreachable : failure.message);
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (!control.signal.aborted || timedOut) setLoading(false);
      });
    return () => { window.clearTimeout(timer); control.abort(); };
  }, [entity, file, fileKind, choices]);

  function reset() {
    setFile(null);
    setResult(null);
    setChoices({});
    setError("");
    setLoading(false);
  }

  if (!open) return <Button onClick={() => setOpen(true)}>Use your own Excel or CSV</Button>;

  const sheets = result?.sheets.filter(sheet => sheet.rows > 0) || [];
  const toggle = (rows: number[], on: boolean) => setChoices(current => {
    const include = new Set(current.include || []);
    for (const row of rows) { if (on) include.add(row); else include.delete(row); }
    return { ...current, include: [...include] };
  });
  const parts = result?.parts || [];
  const leftOut = result?.counts.leftOut || [];

  return (
    <section className="tf-stack tf-own-file" aria-label="Use your own Excel or CSV" aria-busy={loading || undefined}>
      <h3 className="tf-eyebrow">Your own file</h3>
      <p className="tf-cap">Choose an Excel (.xlsx) or CSV file up to 2 MB. Nothing is saved until you review and confirm.</p>
      <div className="tf-fields">
        <Pick label="What is in this file" value={fileKind} options={kinds.map(value => ({ value, label: masterLists[value].label }))}
          onChange={value => { if (isMasterKind(value)) { setFileKind(value); setResult(null); setChoices({}); } }} />
      </div>
      <input aria-label="Choose your Excel or CSV file" type="file"
        accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={event => {
          const chosen = event.currentTarget.files?.[0];
          if (!chosen) return;
          reset();
          if (chosen.size > maxCsvBytes) { event.currentTarget.value = ""; setError("Choose a file up to 2 MB."); return; }
          setFile(chosen);
        }} />
      {loading && !result ? <Alert title="Reading your file">Nothing is saved yet.</Alert> : null}
      {error ? <Alert title={error} tone="urgent" /> : null}

      {result ? <>
        {sheets.length > 1 || result.headerRow !== 1 || result.blocked ? <div className="tf-fields">
          {sheets.length > 1 ? <Pick label="Sheet" value={String(result.sheet)}
            options={sheets.map(sheet => ({ value: String(sheet.index), label: sheet.name }))}
            onChange={value => setChoices({ sheet: Number(value) })} /> : null}
          <Pick label="Row with column names" value={String(result.headerRow)}
            options={result.headerRows.map(row => ({ value: String(row.row), label: "Row " + row.row + ": " + row.text }))}
            onChange={value => setChoices({ sheet: result.sheet, headerRow: Number(value) })} />
        </div> : null}

        <h3 className="tf-eyebrow">What threadflo found</h3>
        <div className="tf-fields">
          {result.fields.map(field => <Pick key={field.field} label={field.field} name={"Column for " + field.field}
            hint={[field.required ? "Needed" : "", field.note || ""].filter(Boolean).join(" · ")}
            watch={Boolean(field.note) || (field.required && field.column === null)}
            value={field.column === null ? "" : String(field.column)}
            options={[{ value: "", label: "Leave empty" }, ...result.columns.map(column => ({ value: String(column.index), label: column.label }))]}
            onChange={value => setChoices(current => ({
              ...current, sheet: result.sheet, headerRow: result.headerRow,
              columns: { ...current.columns, [field.field]: value === "" ? null : Number(value) },
            }))} />)}
        </div>

        {result.blocked ? <Alert title={result.blocked} tone="watch" />
          : <p className="tf-own-file-count" role="status">{result.counts.ready} of {result.counts.read} rows ready to review</p>}
        {leftOut.length || result.notes.length ? <ul className="tf-own-file-list">
          {leftOut.map(entry => <li key={entry.reason}>{entry.rows} left out: {entry.reason.toLowerCase()}</li>)}
          {result.notes.map(note => <li key={note}>{note}</li>)}
        </ul> : null}

        {result.preview.rows.length ? <>
          <h3 className="tf-eyebrow">First rows, as they will be imported</h3>
          <div className="tf-own-file-preview" tabIndex={0} role="group" aria-label="First rows, as they will be imported">
            <table>
              <thead><tr><th scope="col">Row</th>{result.preview.headers.map(header => <th scope="col" key={header}>{header}</th>)}</tr></thead>
              <tbody>{result.preview.rows.map(row => <tr key={row.row}>
                <td>{row.row}</td>{row.values.map((value, index) => <td key={index}>{value}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
        </> : null}

        {result.review.length ? <>
          <h3 className="tf-eyebrow">Needs a look</h3>
          <p className="tf-cap">These rows are left out unless you tick them. Nothing is merged.</p>
          <ul className="tf-own-file-list">
            {result.review.map(item => <li key={item.id}>
              <span>{item.text}</span>
              <label className="tf-own-file-tick">
                <input type="checkbox" checked={item.included} disabled={loading} onChange={event => toggle(item.rows, event.currentTarget.checked)} />
                <span>{item.rows.length === 1 ? "Include this row" : "Include these rows"}</span>
              </label>
            </li>)}
          </ul>
        </> : null}

        {result.notImported.length ? <>
          <h3 className="tf-eyebrow">Not imported</h3>
          <ul className="tf-own-file-list">{result.notImported.map(line => <li key={line}>{line}</li>)}</ul>
        </> : null}

        {parts.length ? <>
          <Button variant="primary" disabled={loading}
            onClick={() => onReview(result.kind, parts.map(part => new File([part.csv], part.name, { type: "text/csv" })))}>
            Review import
          </Button>
          <Button disabled={loading} onClick={() => parts.forEach(part => save(part.name, part.csv))}>Download as threadflo CSV</Button>
        </> : null}
      </> : null}
      <Button onClick={() => { reset(); setOpen(false); }}>Cancel</Button>
    </section>
  );
}
