import Link from "next/link";
import type { ReactNode } from "react";
import "./legal.css";

/**
 * Every legal detail in one place. Replace each [bracketed] value before publishing; the policies must name the same
 * business and address as Meta Business Verification and the Udyam/GST registration.
 */
export const LEGAL = {
  businessName: "[Business name]",
  operator: "[Your full name], proprietor of [Business name]",
  address: "[Registered address, city, state, PIN]",
  email: "[support@your-domain]",
  grievanceOfficer: "[Grievance officer name]",
  grievanceEmail: "[grievance@your-domain]",
  jurisdiction: "[City], India",
  effectiveDate: "[Effective date]",
};

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="legal">
      <nav className="legal-nav">
        <Link href="/legal/privacy">Privacy</Link>
        <Link href="/legal/terms">Terms</Link>
        <Link href="/legal/data-deletion">Data deletion</Link>
      </nav>
      <h1>{title}</h1>
      <p className="legal-meta">Threadflo, operated by {LEGAL.operator}. Effective {LEGAL.effectiveDate}.</p>
      {children}
      <footer className="legal-footer">
        Questions: <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> · {LEGAL.address}
      </footer>
    </main>
  );
}
