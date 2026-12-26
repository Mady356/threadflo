"use client";

import { shortRefs } from "@/lib/threadflo/short-reference";
import type { ReactNode } from "react";
import "./record-parts.css";

/** Shared record summary, the same arrangement as a recorded purchase (2931:22585). */
export function RecordSummary({ name, detail, left, right, total = false, href, onOpen }: {
  name: string;
  detail: string;
  left: string;
  right?: string;
  /** The left value is a counted total, not a description. */
  total?: boolean;
  href?: string;
  onOpen?: () => void;
}) {
  return (
    <section className="production-record-summary">
      <strong>{shortRefs(name)}</strong>
      <small>{shortRefs(detail)}</small>
      <div>
        <span data-total={total || undefined}>{left}</span>
        {href ? <a href={href} target="_blank" rel="noreferrer">Open PDF <span aria-hidden="true">›</span></a>
          : onOpen ? <button type="button" onClick={onOpen}>Open PDF <span aria-hidden="true">›</span></button>
          : right ? <span>{right}</span> : null}
      </div>
    </section>
  );
}
export const RecordLabel = ({ children }: { children: ReactNode }) => <h2 className="production-record-label">{children}</h2>;
export function RecordStatus({ children, attention = false }: { children: ReactNode; attention?: boolean }) {
  return <p className="production-record-status" data-attention={attention || undefined}>{children}</p>;
}
export function RecordValue({ label, value }: { label: string; value: string }) {
  return <div className="tf-review-value production-record-value"><span>{shortRefs(label)}</span><span>{shortRefs(value)}</span></div>;
}
/** A named line that opens nothing, so it carries no chevron. */
export function RecordLine({ name, detail, value }: { name: string; detail: string; value?: string }) {
  return (
    <div className="tf-directory-row production-record-line">
      <span className="tf-directory-identity"><strong>{shortRefs(name)}</strong><small>{shortRefs(detail)}</small></span>
      {value ? <span className="tf-directory-value">{value}</span> : null}
    </div>
  );
}
/** What the button below will record: Purchase step 2's footer line (2798:4330). */
export const FooterSummary = ({ children }: { children: ReactNode }) => <p className="production-footer-summary" role="status">{children}</p>;
