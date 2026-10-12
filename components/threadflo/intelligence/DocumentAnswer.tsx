"use client";
import Link from "next/link";
import { money } from "../ui";

type Field = { label: string; value: string | number | null; page: number | null; note: string };
type Row = { field: string; document: string | number | null; record: string | number | null; status: "match" | "differs" | "missing" };
export type DocumentAnswerData = {
  document?: { id: string; label: string; href: string; state: string; stateLabel: string; extractionId?: string; reviewIssues?: number };
  fields?: Field[];
  comparison?: { rows: Row[]; purchase: { id: string; label: string; href: string; stage: string } };
};
const show = (v: string | number | null, field?: string) =>
  v === null || v === "" ? "—" : typeof v === "number" && field !== "Invoice number" ? money(v) : String(v);
/**
 * Extracted values are labelled as the document's reading, never as accepted
 * facts. Text from documents renders as plain text (React escapes it).
 */
export function DocumentAnswer({ answer }: { answer: DocumentAnswerData }) {
  const d = answer.document;
  return (
    <section className="in-doc">
      {d && (
        <p className="in-doc-head">
          <span className={`in-chip in-chip-${d.state}`}>{d.stateLabel}</span>
          <a href={d.href} target="_blank" rel="noreferrer">
            {d.label} ↗
          </a>
        </p>
      )}
      {!!answer.fields?.length && (
        <div className="in-table-scroll">
          <table>
            <thead>
              <tr>
                <th>Field</th>
                <th>Extracted</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {answer.fields.map((f, i) => (
                <tr key={f.label + i}>
                  <td>{f.label}</td>
                  <td>{show(f.value, f.label)}</td>
                  <td>
                    {f.page ? `Page ${f.page}` : "Page not recorded"}
                    <small>{f.note}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {answer.comparison && (
        <>
          <div className="in-table-scroll">
            <table className="in-compare">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Document (extracted)</th>
                  <th>Purchase (recorded)</th>
                </tr>
              </thead>
              <tbody>
                {answer.comparison.rows.map((r) => (
                  <tr key={r.field} data-status={r.status}>
                    <td>
                      {r.field}
                      <small>{r.status === "match" ? "Matches" : r.status === "differs" ? "Differs" : "Missing on one side"}</small>
                    </td>
                    <td>{show(r.document, r.field)}</td>
                    <td>{show(r.record, r.field)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="in-muted">
            Nothing was changed. To correct the purchase, open it and review the original document.
          </p>
          <Link href={answer.comparison.purchase.href}>Open {answer.comparison.purchase.label}</Link>
        </>
      )}
      {d?.extractionId && (
        <p className="in-muted">
          Extraction {d.extractionId.slice(0, 8)} · {d.reviewIssues ? `${d.reviewIssues} review flag${d.reviewIssues === 1 ? "" : "s"}` : "no review flags"} · values are unverified until reviewed
        </p>
      )}
    </section>
  );
}
