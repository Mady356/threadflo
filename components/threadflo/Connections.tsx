"use client";
import Link from "next/link";
import { MoreSurface } from "./MoreSurface";
import { ConnectionRows, useMoreConnections } from "./MoreConnections";
import { Button } from "./ui";
export function Connections() {
  const connections = useMoreConnections();
  const accounting = connections.rows.filter((row) =>
    ["tally", "zoho_books"].includes(row.provider),
  );
  const other = connections.rows.filter(
    (row) => !["tally", "zoho_books"].includes(row.provider),
  );
  return (
    <MoreSurface title="Connections" node="2910:9713">
      <div>
        {connections.loading ? (
          <p role="status">Checking connections…</p>
        ) : connections.error ? (
          <div role="alert">
            {connections.error}
            <Button onClick={connections.retry}>Retry</Button>
          </div>
        ) : connections.rows.length ? (
          <>
            {accounting.length > 0 && (
              <section aria-label="Accounting connections">
                <h2 className="more-section-label">
                  Accounting managed in Bridge
                </h2>
                <ConnectionRows rows={accounting} back="/more/integrations" />
              </section>
            )}
            {other.length > 0 && (
              <section aria-label="Other connections">
                <h2 className="more-section-label">Other connections</h2>
                <ConnectionRows rows={other} back="/more/integrations" />
              </section>
            )}
          </>
        ) : (
          <p>No connections configured.</p>
        )}
      </div>
      <Link className="more-connection-manage" href="/more/settings/bridge">
        Manage Threadflo Bridge
      </Link>
      <Button onClick={connections.retry}>Refresh status</Button>
    </MoreSurface>
  );
}
