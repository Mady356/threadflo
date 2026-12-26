import Link from "next/link";
import type { ReactNode } from "react";
import "./legal.css";

/**
 * Every legal detail in one place, as Maadhavan gave them on 26 December 2026. Threadflo is not registered yet, so the two
 * founders are named. When it is registered, change these: Meta's Business Verification wants the same name and address here
 * as on the certificate. There is no postal address or city until then.
 */
export const LEGAL = {
  operator: "Maadhavan Gupta and Advik Harlalka",
  emails: ["guptamaadhavan@gmail.com", "aharlalka28@cmc.edu"],
  grievanceOfficer: "Maadhavan Gupta",
  grievanceEmail: "guptamaadhavan@gmail.com",
  effectiveDate: "26 December 2026",
};
export const Mail = ({ to }: { to: string }) => <a href={`mailto:${to}`}>{to}</a>;
/** Either founder can be written to. */
export const Emails = () => <>{LEGAL.emails.map((to, i) => <span key={to}>{i ? " or " : ""}<Mail to={to} /></span>)}</>;

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="legal">
      <nav className="legal-nav">
        <Link href="/legal/privacy">Privacy</Link>
        <Link href="/legal/terms">Terms</Link>
        <Link href="/legal/data-deletion">Data deletion</Link>
      </nav>
      <h1>{title}</h1>
      <p className="legal-meta">Threadflo is run by {LEGAL.operator}. Effective {LEGAL.effectiveDate}.</p>
      {children}
      <footer className="legal-footer">
        Questions: <Emails />
      </footer>
    </main>
  );
}
