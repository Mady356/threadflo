import type { Metadata } from "next";
import { LEGAL, LegalPage } from "../legal";

export const metadata: Metadata = { title: "Data deletion · Threadflo" };

export default function Page() {
  return (
    <LegalPage title="Data deletion">
      <h2>Disconnect Meta Ads</h2>
      <p>Either of these removes Threadflo&rsquo;s access to your Meta ad accounts:</p>
      <ul>
        <li>In Threadflo: <strong>More → Connections → Meta Ads → Disconnect Meta Ads</strong>. Threadflo revokes its access in Meta and immediately deletes the stored access token and ad account details.</li>
        <li>In Facebook: <strong>Settings &amp; privacy → Settings → Business integrations</strong>, select Threadflo and choose <strong>Remove</strong>. Threadflo can no longer read your ad data; the stored token stops working and is deleted when you next open Meta Ads in Threadflo, or on request.</li>
      </ul>
      <p>Threadflo does not store your campaign or performance figures; they are read from Meta only when you view them.</p>

      <h2>Delete other connected services</h2>
      <p>Open <strong>More → Connections</strong>, choose the service and disconnect it. Threadflo deletes the stored credentials for that service.</p>

      <h2>Delete your account and all data</h2>
      <p>
        Email <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> from your account&rsquo;s email address with the subject
        &ldquo;Delete my Threadflo data&rdquo;. We confirm the request, then delete your account, business records and every stored
        connection within 30 days, and email you when it is done.
      </p>

      <table>
        <thead><tr><th>Data</th><th>When it is deleted</th></tr></thead>
        <tbody>
          <tr><td>Meta access token and ad account details</td><td>Immediately on disconnect</td></tr>
          <tr><td>Other connected-service credentials</td><td>Immediately on disconnect</td></tr>
          <tr><td>Account and business records</td><td>Within 30 days of a confirmed deletion request</td></tr>
          <tr><td>Records the law requires us to keep (for example, tax records)</td><td>At the end of the legally required period</td></tr>
        </tbody>
      </table>
    </LegalPage>
  );
}
